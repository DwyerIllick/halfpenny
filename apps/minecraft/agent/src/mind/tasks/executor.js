// Runs a TASK: plan -> skills (synthesizing or rewriting when needed) -> report, with progress in chat,
// one re-plan on failure, retries after preemption, lessons on failure, and a JSONL record.
import { TaskRecord } from '../logging/task_log.js';
import * as world from '../../body/library/world.js';
import { inventoryKey } from '../planner.js';
import { classify, recoveryFor } from './failures.js';
import * as mc from '../../utils/mcdata.js';

const MAX_RECOVERIES_PER_TASK = 12;
import { TooTiredError, whyTired } from '../model_router.js';
import { clock } from '../util/time.js';

export const SLOW_NOTICE_MS = 12_000;

const MAX_PREEMPT_RETRIES = 3;
const SUCCESS_LESSON_SYSTEM = 'A Minecraft bot finished a task, but only after something failed first. Write one short lesson (max 25 words) about what worked, so next time it does that first, e.g. "to get iron quickly, staircase down to y 16 rather than searching caves". If nothing general was learned, reply NONE.';
const LESSON_SYSTEM = 'You write one short lesson (max 25 words) a Minecraft bot should remember for next time, from a failed attempt. Concrete and general, e.g. "stone needs a wooden_pickaxe or better; craft one first". Reply with the lesson only.';

export class TaskExecutor {
    constructor(mind) {
        this.d = mind;
    }

    get agent() { return this.d.agent; }
    get bot() { return this.d.agent.bot; }
    say(t) { return this.d.say(t); }

    /** Entry point used by the queue. task = {requester, request, cancelled} */
    async run(task) {
        const record = new TaskRecord({ requester: task.requester, request: task.request, intent: 'TASK' });
        try {
            await record.run(() => this._run(task, record));
        } catch (err) {
            console.error('[task] crashed:', err);
            this.say(`something broke on my end: ${String(err.message).slice(0, 120)}`);
            record.finish(false, err.message);
        } finally {
            this.d.currentTask = null;
        }
    }

    /** After a plan and a second plan failed, it goes on step by step. */
    get escalate() { return !!this.d.agentLoop; }

    async _runAgent(task, record) {
        const { request } = task;
        record.mode = 'agent';
        this.d.currentTask = { label: request.slice(0, 40), step: 'thinking' };
        this.d.note?.(`started "${request.split('\n')[0]}" for ${task.requester}, step by step`);
        const r = await this.d.agentLoop.run(task, record);
        this.d.note?.(`${r.ok ? 'finished' : r.cancelled ? 'stopped' : 'gave up on'} "${request.split('\n')[0]}"${r.ok || r.cancelled ? '' : `: ${shortReason(r.error)}`}`);
        if (r.cancelled) return record.finish(false, 'stopped');
        if (r.tired) { this.say(`had to stop that: ${whyTired(r.error)} for now. ask me again later`); return record.finish(false, 'tired'); }
        if (r.ok) this.say(r.summary ? `done! ${r.summary.replace(/^done!?\s*/i, '')}`.slice(0, 200) : doneText(request));
        else this.say(`couldn't finish: ${shortReason(r.error)}`);
        return record.finish(r.ok, r.ok ? null : r.error);
    }

    async _run(task, record) {
        const { requester, request } = task;
        this.d.currentTask = { label: request.slice(0, 40), step: 'planning' };
        const invKey = inventoryKey(world.getInventoryCounts(this.bot));
        let plan;
        try {
            const cached = this.d.planner.cached(request, invKey);
            const simple = this.d.simplePlan(request, requester);
            if (simple && simple.steps.every(s => this.d.library.usable(s.skill))) plan = { ...simple, fromCache: true };
            else if (cached && cached.steps.every(s => this.d.library.usable(s.skill)?.meta.status === 'active')) plan = { ...cached, fromCache: true };
            else {
                const r = await this.slowNotice(this.d.planner.plan({ request, requester, bot: this.bot }), request);
                if (r.errors.length) {
                    this.say(`couldn't work out a plan for that (${r.errors[0].slice(0, 100)})`);
                    record.plan = r.plan;
                    return record.finish(false, `plan invalid: ${r.errors.join('; ')}`);
                }
                plan = r.plan;
            }
        } catch (err) {
            if (err instanceof TooTiredError) {
                this.say(`${whyTired(err.message)} that until about ${clock(err.until)}. ask me again then`);
                return record.finish(false, 'tired');
            }
            throw err;
        }
        record.plan = plan;
        if (plan.impossible) { this.say(plan.impossible.slice(0, 200)); return record.finish(false, `impossible: ${plan.impossible}`); }
        if (!plan.steps.length) { await this.d.reply(requester, request, { noPromote: true }); return record.finish(true); }
        if (plan.say) this.say(plan.say);
        this.d.thought?.(plan.steps.length > 1 ? `Plan: ${plan.steps.map(plainStep).join(', then ')}` : plainStep(plan.steps[0] ?? {}));
        this.d.note?.(`started "${request}"${requester.startsWith('You, ') ? '' : ` for ${requester}`}`);

        let steps = plan.steps;
        let changed = false;
        let announced = false;
        let replanned = false;
        for (let i = 0; i < steps.length; i++) {
            if (task.cancelled) return record.finish(false, 'stopped');
            const step = steps[i];
            const label = step.skill || step.new_skill?.name || 'new skill';
            this.d.currentTask = { label: request.slice(0, 40), request, step: `${i + 1}/${steps.length} ${label}`, plan: steps, index: i, startedAt: Date.now() };
            const result = await this.runStep(task, step);
            this.d.note?.(`${plainStep(step)}: ${result.ok ? 'done' : result.cancelled || task.cancelled ? 'stopped' : `failed (${shortReason(result.error)})`}`);
            record.step({ skill: label, version: result.version ?? null, params: step.params ?? step.new_skill?.params ?? {},
                ok: result.ok, duration_ms: result.durationMs ?? null, error: result.error ?? null, output: result.ok ? undefined : String(result.output || '').slice(-500), synthesized: !!step.new_skill, events: result.events || [],
                ...(result.code ? { code: result.code } : {}), ...(result.recoveredFrom ? { recovered_from: result.recoveredFrom } : {}) });
            if (task.recoveries?.length) record.recoveries = task.recoveries;
            if (task.cancelled || result.cancelled) return record.finish(false, 'stopped');
            if (result.ok) {
                // "already done" only makes sense for learned skills; builtins (memory, equip, go_to...) may change nothing visible
                const kind = this.d.library.get(step.skill)?.meta.kind;
                if (kind !== 'synth' || !result.diff || stateChanged(result.diff)) changed = true;
                announced = !!result.announced;
                continue;
            }

            await this.writeLesson(request, label, result);
            if (!replanned && !result.tired && !result.noReplan) {
                replanned = true;
                const done = steps.slice(0, i).map(s => s.skill || s.new_skill?.name).join(', ') || 'nothing';
                try {
                    const r = await this.d.planner.plan({ request, requester, bot: this.bot,
                        extraContext: `A previous plan failed at step "${label}": ${result.error}. Steps already done: ${done}. Make a new plan from the CURRENT state that avoids this failure.` });
                    if (!r.errors.length && r.plan.steps?.length && !r.plan.impossible) {
                        this.say(`${label.replace(/_/g, ' ')} didn't work (${shortReason(result.error)}), trying another way`);
                        record.replan = r.plan;
                        this.d.note?.(`new plan for "${request}": ${r.plan.steps.map(plainStep).join(', then ')}`);
                        steps = r.plan.steps;
                        i = -1;
                        continue;
                    }
                } catch { /* fall through to the report */ }
            }
            // plan and re-plan both failed: hand over to step-by-step mode, which adapts after every action
            if (this.escalate && replanned && !result.tired && !result.noReplan && !task.cancelled && !task._escalated) {
                task._escalated = true;
                this.say(`${label.replace(/_/g, ' ')} still not working, figuring it out step by step...`);
                record.escalated = { from: label, error: result.error };
                task.request = `${request}\n(Earlier attempts failed at "${label}": ${shortReason(result.error)}. Work from the current state.)`;
                try { return await this._runAgent(task, record); } finally { task.request = request; }
            }
            this.d.note?.(`gave up on "${request}": ${label} failed (${shortReason(result.error)})`);
            this.say(`couldn't finish: ${label.replace(/_/g, ' ')} failed (${shortReason(result.error)})${result.diff ? '. ' + gainedText(result) : ''}`);
            return record.finish(false, result.error);
        }
        this.d.note?.(`finished "${request}"`);
        // a task that only worked after a re-plan or a recovery taught something: keep what worked
        if (replanned) this.writeSuccessLesson(request, record).catch(() => {});
        if (!announced) this.say(changed ? doneText(request) : `looks like that's already done, nothing needed changing`);
        if (!plan.fromCache && !replanned) this.d.planner.remember(request, { steps, say: plan.say }, invKey);
        record.finish(true);
    }

    /**
     * Waits for slow thinking (planning) and, if it takes a while, tells chat once so players know the bot
     * hasn't frozen. Returns the promise's result.
     */
    async slowNotice(promise, request, ms = SLOW_NOTICE_MS) {
        let timer;
        const lines = ['hmm, figuring out how to do that', 'gimme a sec, planning this out', 'thinking about the best way to do this...'];
        timer = setTimeout(() => {
            const line = lines[Math.floor(Math.random() * lines.length)];
            if (this.d.progress) this.d.progress(line); else this.say(line);
        }, ms);
        try { return await promise; } finally { clearTimeout(timer); }
    }

    /** Runs one plan step, retrying after preemption (come here, self-defense). */
    async runStep(task, step) {
        const { requester } = task;
        if (step.new_skill) {
            try {
                const r = await this.d.synth.synthesize({ ...step.new_skill, requester, request: task.request });
                if (r.ok) {
                    this.say(`learned a new skill: ${r.meta.name.replace(/_/g, ' ')}`);
                    return { ok: true, version: r.meta.version, durationMs: r.lastResult?.durationMs };
                }
                return { ok: false, error: r.refused ? r.error : `couldn't learn ${step.new_skill.name || 'the new skill'}: ${r.error}`, cancelled: r.error === 'interrupted' && task.cancelled, noReplan: !!r.refused };
            } catch (err) {
                return { ok: false, error: err.message, tired: err instanceof TooTiredError };
            }
        }
        if (step.skill === 'build_blueprint' && this.d.builder) {
            try {
                const r = await this.d.builder.pipeline(task, step, this);
                if (!r.cancelled) this.d.library.recordRun('build_blueprint', { ok: r.ok, durationMs: r.durationMs, reason: r.error });
                return { ...r, cancelled: task.cancelled || r.cancelled };
            } catch (err) {
                return { ok: false, error: err.message, tired: err instanceof TooTiredError };
            }
        }
        const entry = this.d.library.get(step.skill);
        if (entry?.meta.status === 'flagged' && entry.meta.kind === 'synth') {
            this.say(`my ${step.skill.replace(/_/g, ' ')} skill keeps failing, rewriting it...`);
            try {
                const r = await this.d.synth.rewrite(step.skill, { requester, params: step.params });
                if (r.ok) return { ok: true, version: r.meta.version, events: ['rewritten'] };
            } catch { /* run the old one */ }
        }
        if (step.skill === 'discard' || step.skill === 'give_player') this.pausePickup(step.skill === 'discard' ? 60_000 : 20_000); // or the item-pickup mode grabs it all back
        let result;
        for (let attempt = 0; attempt <= MAX_PREEMPT_RETRIES; attempt++) {
            result = await this.d.watchdog.guard(task, step, () => this.d.runner.run(step.skill, step.params || {}, { requester }));
            // a builtin whose only problem is its check (server desync: "crafted ... you now have undefined") gets one retry
            if (!result.ok && !result.interrupted && !result.error?.startsWith?.('output reports') && /^check failed/.test(result.error || '')
                && entry?.meta.kind === 'builtin' && !step._retried && !task.cancelled) {
                step._retried = true;
                console.log(`[task] retrying ${step.skill} once after: ${result.error}`);
                attempt--;
                continue;
            }
            if (!result.interrupted || task.cancelled) break;
            // preempted by come here / follow / a mode (self-defense, eating...): wait, then do the step again
            await this.d.queue.waitUntilResumed(task);
            await this.waitForIdle(task);
            if (task.cancelled) break;
        }
        if (result.events?.includes('flagged')) console.log(`[skills] ${step.skill} flagged`);
        if (result.events?.includes('rolled_back')) console.log(`[skills] ${step.skill} rolled back`);
        if (!result.ok && !result.interrupted && !task.cancelled) {
            const recovered = await this.recover(task, step, result);
            if (recovered) return recovered;
        }
        return { ...result, code: result.ok ? undefined : classify(result), version: entry?.meta.version, cancelled: task.cancelled };
    }

    /** Fixed recovery for a typed failure (see failures.js), then the step again. Null when there is none. */
    async recover(task, step, result) {
        task._recoveryBudget ??= MAX_RECOVERIES_PER_TASK;
        if (task._recoveryBudget <= 0) return null;
        const rec = recoveryFor(step, result, { inventory: world.getInventoryCounts(this.bot), blockTool: (b) => (b ? mc.getBlockTool(b) : null) });
        if (!rec.steps && !rec.replace) return null;
        task._recoveryBudget--;
        const what = rec.replace ? [rec.replace] : rec.steps;
        console.log(`[task] ${step.skill} failed with ${rec.code}: recovering with ${what.map(s => s.skill).join(', ')}`);
        (task.recoveries ||= []).push({ skill: step.skill, code: rec.code, with: what.map(s => s.skill) });
        if (rec.replace) {
            const r = await this.runStep(task, rec.replace);
            return { ...r, recoveredFrom: rec.code };
        }
        for (const s of rec.steps) {
            const r = await this.runStep(task, s);
            if (task.cancelled) return { ...r, cancelled: true };
            if (!r.ok) return null; // the recovery itself failed: fall back to re-planning the original failure
        }
        const again = await this.runStep(task, step);
        return { ...again, recoveredFrom: rec.code };
    }

    /** Pauses Mindcraft's auto item pickup for a while (after dropping things on purpose). */
    pausePickup(ms) {
        const modes = this.bot?.modes;
        if (!modes?.pause) return;
        modes.pause('item_collecting');
        clearTimeout(this._pickupResume);
        this._pickupResume = setTimeout(() => modes.unpause('item_collecting'), ms);
    }

    async waitForIdle(task, maxMs = 120000) {
        const end = Date.now() + maxMs;
        await new Promise(r => setTimeout(r, 500));
        while (!this.agent.isIdle() && Date.now() < end && !task.cancelled) await new Promise(r => setTimeout(r, 500));
    }

    /** One lesson from a task that succeeded the hard way: what finally worked. */
    async writeSuccessLesson(request, record) {
        const memory = this.d.extensions.memory;
        if (!memory) return;
        const steps = record.steps.map(st => `${st.skill}${st.ok ? ' ok' : ` FAILED (${String(st.error || '').slice(0, 80)})`}${st.recovered_from ? ` [recovered from ${st.recovered_from}]` : ''}`).join('\n');
        const res = await this.d.router.complete('lesson', { system: SUCCESS_LESSON_SYSTEM, turns: [{ role: 'user', content: `Request: ${request}\nSteps in order:\n${steps}` }], maxTokens: 80 });
        const lesson = res.text.replace(/\s+/g, ' ').trim();
        if (lesson && !/^none\b/i.test(lesson)) memory.addLesson(lesson, { request, kind: 'success' });
    }

    async writeLesson(request, skill, result) {
        const memory = this.d.extensions.memory;
        if (!memory || result.interrupted) return;
        try {
            const res = await this.d.router.complete('lesson', { system: LESSON_SYSTEM, turns: [{ role: 'user', content:
                `Request: ${request}\nFailed step: ${skill}\nError: ${result.error}\nState change: ${result.diff || 'n/a'}\nOutput: ${String(result.output || '').slice(-600)}` }], maxTokens: 80 });
            const lesson = res.text.replace(/\s+/g, ' ').trim();
            if (lesson) memory.addLesson(lesson, { skill, request });
        } catch { /* lessons are best effort */ }
    }
}

function shortReason(err) {
    return String(err || 'unknown').replace(/^check failed: /, '').replace(/\s+/g, ' ').slice(0, 110);
}

function gainedText(result) {
    const m = result.diff?.match(/inventory change: (.*)/);
    return m && m[1] !== 'none' ? `got ${m[1]}` : '';
}

/** True when a step's state diff shows the inventory changed or the bot moved at least a block. */
export function stateChanged(diff) {
    if (!/inventory change: none/.test(diff)) return true;
    const m = diff.match(/moved (\d+(?:\.\d+)?)/);
    return !!m && Number(m[1]) >= 1;
}

function doneText(request) {
    const r = request.length > 60 ? request.slice(0, 57) + '...' : request;
    return `done! (${r})`;
}


/** "obtain_item raw_iron x8" style text for one plan step. */
export function describeStep(step) {
    const name = step.skill || step.new_skill?.name || 'new skill';
    const p = step.params || step.new_skill?.params || {};
    const bits = Object.entries(p).slice(0, 3).map(([k, v]) => typeof v === 'object' ? JSON.stringify(v).slice(0, 40) : `${k}=${String(v).slice(0, 30)}`);
    return bits.length ? `${name} (${bits.join(', ')})` : name;
}

/** A step in words, for people. */
export function plainStep(step) {
    if (step?.new_skill) return `work out how to ${String(step.new_skill.name || 'do this').replace(/_/g, ' ')}`.slice(0, 140);
    const why = String(step?.why ?? '').trim();
    if (why) return why.slice(0, 140);
    const values = Object.values(step?.params ?? step?.new_skill?.params ?? {}).filter((v) => ['string', 'number'].includes(typeof v)).join(' ');
    return `${step?.skill || step?.new_skill?.name || 'work'} ${values}`.replace(/_/g, ' ').trim().slice(0, 140);
}

export function describeSteps(steps = []) {
    return steps.map((st, i) => `${i + 1}. ${describeStep(st)}`).join('; ') || 'nothing to do';
}
