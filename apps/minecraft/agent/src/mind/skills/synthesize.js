import { SKILL_CODE, CRITIQUE } from '../schemas.js';
// Voyager-style skill synthesis: Claude writes a new skill against Mindcraft's skills/world API, it runs in the
// SES sandbox, is verified by (a) its programmatic check and (b) a Claude critic, retried with feedback, then
// generalized and saved. Also rewrites flagged skills and merges near-duplicates.
import { normalizeMeta, validateMeta } from './schema.js';
import { lintCheck } from './checks.js';
import { indexLine } from './retrieval.js';
import { stripFences } from './runner.js';
import { extractJSON } from '../util/json.js';
import { CHECK_DOCS } from '../planner.js';

export const MAX_ATTEMPTS = 5;

const CODER_SYSTEM = `You write skills for Companion, a Minecraft bot built on mineflayer and Mindcraft. A skill is the BODY of:
    async function run(bot, params, lib, progress) { <your code> }
It runs in a sandbox. Available:
- skills.* and world.* (documented below; skills functions are async and take bot first; most return true/false and log what went wrong instead of throwing)
- bot (the mineflayer bot), Vec3, mcData, goals (pathfinder goals), log(bot, message), await sleep(ms) (max 30000; setTimeout works too)
- lib.call(name, params) runs another library skill (synthesized or companion builtin) and resolves to {ok, error}
- progress(text) posts a short progress line to chat (use sparingly, e.g. every 25%)
- fighting players may be switched off; then attacks on players are refused, whatever the code does
- params: this skill's parameters (validated against your param schema)
Rules:
- await every async call. Check results; when the goal is not reached, throw new Error('<clear reason>').
- Use params for every value a future caller may change (counts, block types, sizes, players). No hard-coded coordinates: work relative to bot.entity.position or a player's position.
- Bounded loops only; give up with an error instead of looping forever. Prefer existing skills.* over raw bot calls.
- No require of fs/net/child_process (not available). No infinite waits.

Make it general from the start: another player should be able to use it with other values.
Return two fields:
- meta: the skill metadata
  {"name": "snake_case", "description": "general reusable description", "params": {"type":"object","properties":{"<p>":{"type":"integer|number|string|boolean|object|array","description":"...","default":...}},"required":[...]},
   "examples": ["3+ example phrasings"], "effects": "what changes in the world", "success_check": <check or null>,
   "preconditions": [{"note":"..."}], "stationary": false, "timeout_s": 300, "calls": ["skills.collectBlock", ...]}
- code: the JavaScript function body only (no fences).

${CHECK_DOCS}`;

const CRITIC_SYSTEM = `You verify whether a Minecraft bot actually accomplished a task, from the task, the code it ran, its output log and the state change. Be strict but fair: partial results count as failure unless the task allows them.
Return success (true/false) and critique: one or two sentences on what went wrong and how to fix it, or why it succeeded.`;

/** Splits a coder reply into {meta, code}. */
export function parseSkillReply(text) {
    const meta = extractJSON(text);
    let code = null;
    const blocks = [...String(text || '').matchAll(/```([a-zA-Z]*)\s*\n([\s\S]*?)```/g)];
    const js = blocks.find(b => /^(javascript|js)$/i.test(b[1])) || blocks.find(b => !/^json$/i.test(b[1]) && b[2].trim() && !b[2].trim().startsWith('{'));
    if (js) code = stripFences(js[2]);
    return { meta, code };
}

export class Synthesizer {
    constructor({ router, library, runner, memory, agent, say = () => {}, progress = null }) {
        Object.assign(this, { router, library, runner, memory, agent, say, progress });
    }

    async skillDocs(description) {
        try { return await this.agent.skillDocs.getRelevantSkillDocs(description, 12); }
        catch { return ''; }
    }

    _context(task) {
        const synthIndex = this.library.live().filter(m => m.kind === 'synth' || m.impl).map(indexLine).join('\n') || '(none yet)';
        return `Library skills callable with lib.call:\n${synthIndex}`;
    }

    /**
     * Writes, tests and saves a new skill.
     * @param {object} task - {description, name?, params (values for this run), param_schema?, success_check?, requester, request, seed? {code, failures}}
     * @returns {Promise<{ok, meta?, attempts, error?, lastResult?}>}
     */
    async synthesize(task) {
        const docs = await this.skillDocs(task.description);
        const state = this.agent.mind?.planner?.stateText(this.agent.bot, task.requester) || '';
        const lessons = this.memory?.relevantLessons(task.description, 5) || [];
        let prompt = [
            docs,
            this._context(task),
            `Current state:\n${state}`,
            lessons.length ? `Lessons from earlier failures:\n- ${lessons.join('\n- ')}` : '',
            this.agent.mind?.knowledge?.size ? `Minecraft knowledge (researched):\n${this.agent.mind.knowledge.promptFor(task.description, 4)}` : '',
            task.seed ? `An earlier version of this skill keeps failing. Old code:\n\`\`\`javascript\n${task.seed.code}\n\`\`\`\nRecent failures:\n- ${task.seed.failures.join('\n- ')}\nWrite an improved version (same name and params where possible).` : '',
            `Task: ${task.description}`,
            task.name ? `Name it: ${task.name}` : '',
            task.param_schema ? `Suggested param schema: ${JSON.stringify(task.param_schema)}` : '',
            `Param values for this first run: ${JSON.stringify(task.params || {})}`,
            task.success_check ? `Suggested success check: ${JSON.stringify(task.success_check)}` : '',
            `Requester: ${task.requester || 'unknown'} (use params.requester or the given values; \${requester} works in checks).`,
        ].filter(Boolean).join('\n\n');
        const turns = [{ role: 'user', content: prompt }];

        let lastResult = null;
        const startedAt = Date.now();
        // only a player's stop ends skill writing; a reflex (unstuck, self-defense, eating) interrupting a test run is just a failed attempt
        const stopped = () => (this.agent.mind?.lastStopAt || 0) > startedAt;
        for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
            if (stopped()) return { ok: false, attempts: attempt - 1, error: 'interrupted' };
            const res = await this.router.complete('coder', { system: CODER_SYSTEM, turns, schema: SKILL_CODE });
            const { meta: rawMeta, code } = res.json?.code ? { meta: res.json.meta, code: stripFences(res.json.code) } : parseSkillReply(res.text);
            turns.push({ role: 'assistant', content: res.json ? JSON.stringify(res.json) : res.text });
            const problems = [];
            if (!rawMeta) problems.push('missing the JSON metadata block');
            if (!code) problems.push('missing the ```javascript code block');
            let meta = null;
            if (rawMeta) {
                meta = normalizeMeta({ ...rawMeta, name: task.name || rawMeta.name, kind: 'synth', version: 1, status: 'provisional', created_by: task.seed ? 'rewrite' : 'synth' });
                problems.push(...validateMeta(meta));
                if (meta.success_check) problems.push(...lintCheck(meta.success_check).map(p => `success_check: ${p}`));
                if (!meta.success_check && task.success_check) meta.success_check = task.success_check;
            }
            if (problems.length) { turns.push({ role: 'user', content: `Problems:\n- ${problems.join('\n- ')}\nReturn both fields again.` }); continue; }

            const runParams = fitParams(meta, task.params || {}, task.requester);
            const compiled = await this.runner.compile(code);
            if (compiled.error) { turns.push({ role: 'user', content: `${compiled.error}\nFix it and return both fields.` }); continue; }

            (this.progress || this.say)(attempt === 1 ? `trying out a new trick: ${meta.name.replace(/_/g, ' ')}` : `attempt ${attempt} at ${meta.name.replace(/_/g, ' ')}...`);
            // a reflex can cut a try short without anything being wrong with the code: that costs a new try, not a new question to Claude
            let result;
            for (let again = 0; again < 3; again++) {
                await this.settle();
                result = await this.runner.run(meta.name, runParams, { meta, code, requester: task.requester, noStats: true });
                if (!result.interrupted || stopped() || this.agent.refusedAt > startedAt) break;
            }
            lastResult = result;
            if (result.interrupted && stopped()) return { ok: false, attempts: attempt, error: 'interrupted', lastResult };
            if (this.agent.refusedAt > startedAt) return { ok: false, attempts: attempt, error: "fighting players is switched off", refused: true, lastResult };
            if (result.interrupted) {
                await this.settle();
                turns.push({ role: 'user', content: `The run was interrupted by a reflex (usually "unstuck": the bot stopped making progress for several seconds, e.g. walking into leaves, a tree trunk or a ledge, or waiting too long). Output so far:\n${String(result.output || '').slice(-1500)}\nMake the code keep moving: use skills.goToPosition / goals with a range, break leaves in the way, and avoid long waits. Return both fields.` });
                continue;
            }

            // a check that passed is proof enough. Without one, a second look at what happened decides
            const critic = result.ok && meta.success_check ? { success: true, critique: 'the check passed' } : !result.ok ? { success: false, critique: 'see the error and the check' } : await this.critique(task, code, result);
            if (result.ok && critic.success) {
                const saved = this.saveSkill(meta, code, task);
                return { ok: true, meta: saved, attempts: attempt, lastResult };
            }
            const feedback = [
                `Attempt ${attempt} did not succeed.`,
                result.error ? `Error: ${result.error}` : '',
                `Programmatic check: ${result.check?.pass ? 'passed' : 'FAILED'} (${(result.check?.details || []).join('; ')})`,
                `Critic: ${critic.success ? 'ok' : 'FAILED'}: ${critic.critique}`,
                `State change:\n${result.diff}`,
                `Output log (end):\n${String(result.output || '').slice(-1500)}`,
                'Fix the code (and check if it was wrong) and return both fields.',
            ].filter(Boolean).join('\n');
            turns.push({ role: 'user', content: feedback });
        }
        return { ok: false, attempts: MAX_ATTEMPTS, error: lastResult?.error || 'could not write a working skill', lastResult };
    }

    /** Lets whatever the body is doing finish first. */
    async settle() {
        for (let i = 0; i < 40 && this.agent.actions?.executing; i++) await new Promise(r => setTimeout(r, 500));
        this.agent.bot.interrupt_code = false;
    }

    async critique(task, code, result) {
        try {
            const res = await this.router.complete('critic', { system: CRITIC_SYSTEM, schema: CRITIQUE, turns: [{ role: 'user', content: [
                `Task: ${task.description}`, `Params: ${JSON.stringify(result.params || task.params || {})}`,
                `Code:\n${code}`, `Error: ${result.error || 'none'}`,
                `Programmatic check: ${result.check?.pass ? 'passed' : 'failed'} — ${(result.check?.details || []).join('; ')}`,
                `State change:\n${result.diff}`, `Output log (end):\n${String(result.output || '').slice(-1500)}`,
            ].join('\n\n') }] });
            const v = res.json ?? extractJSON(res.text);
            if (v && typeof v.success === 'boolean') return { success: v.success, critique: String(v.critique || '') };
        } catch (err) {
            // no critic (tired, timeout): fall back to the programmatic check alone
            return { success: !!result.ok, critique: `critic unavailable (${err.message})` };
        }
        return { success: !!result.ok, critique: 'critic reply unreadable' };
    }

    saveSkill(meta, code, task) {
        if (task.seed && this.library.has(meta.name)) return this.library.replaceWithRewrite(meta.name, meta, code);
        if (this.library.has(meta.name)) meta.name = uniqueName(this.library, meta.name);
        return this.library.save(meta, code);
    }

    /** Rewrites a flagged skill using its recent failures; the old version is kept for rollback. */
    async rewrite(name, { requester, params }) {
        const entry = this.library.get(name);
        if (!entry || entry.meta.kind !== 'synth') return { ok: false, error: 'only synthesized skills can be rewritten' };
        const failures = [entry.meta.stats.last_failure?.reason].filter(Boolean);
        return this.synthesize({ name, description: entry.meta.description, params, param_schema: entry.meta.params,
            success_check: entry.meta.success_check, requester, seed: { code: entry.code, failures } });
    }
}

/** Keeps only params the schema knows, fills requester-like params with the requester. */
export function fitParams(meta, values, requester) {
    const props = meta.params?.properties || {};
    const out = {};
    for (const [k, v] of Object.entries(values || {})) if (k in props) out[k] = v;
    for (const k of Object.keys(props)) if (out[k] === undefined && /^(requester|player|player_name|username)$/.test(k) && requester) out[k] = requester;
    return out;
}

function uniqueName(library, name) {
    for (let i = 2; i < 100; i++) if (!library.has(`${name}_${i}`)) return `${name}_${i}`;
    return `${name}_${Date.now()}`;
}
