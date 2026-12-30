// Runs one skill: snapshot, execute (builtin command, companion builtin, or synthesized code in the SES sandbox),
// snapshot again, evaluate the success check, record stats.
import { executeCommand } from '../../body/commands/index.js';
import { makeCompartment, lockdown } from '../../body/library/lockdown.js';
import { makeSandbox } from '../../body/library/sandbox.js';
import { addInterruptChecks, lintCode, makeTick } from '../../body/code_tools.js';
import * as world from '../../body/library/world.js';
import { Vec3 } from 'vec3';
import { checkParams, substitute } from './schema.js';
import { snapshot, evaluateCheck, describeDiff } from './checks.js';
import { BUILTIN_IMPLS } from './builtins.js';

// Mindcraft skills report trouble in their output instead of throwing
const FAILURE_RE = /\b(could not|couldn't|can't|cannot|failed|failure|unable|don't have|do not have|not enough|no path|not found|no .* nearby|too far|error|interrupted|timed out|invalid)\b/i;

export function stripFences(code) {
    let c = String(code || '').trim();
    const m = c.match(/```(?:javascript|js)?\s*\n?([\s\S]*?)```/);
    if (m) c = m[1];
    return c.trim();
}

export function execSource(code) {
    return `(async function run(bot, params, lib, progress) {\n${code}\n})`;
}

export function blockDropsFor(bot) {
    return (blockName) => {
        const reg = bot.registry;
        const block = reg?.blocksByName?.[blockName];
        if (!block) return [blockName];
        const ids = (block.drops || []).map(d => typeof d === 'number' ? d : (typeof d.drop === 'number' ? d.drop : d.drop?.id)).filter(x => x != null);
        const names = ids.map(id => reg.items[id]?.name).filter(Boolean);
        return names.length ? names : [blockName];
    };
}

const SETTLE_MS = 2000;

export class SkillRunner {
    constructor(agent, library, { onProgress = null } = {}) {
        this.agent = agent;
        this.library = library;
        this.onProgress = onProgress;
        this.compiled = new Map(); // `${name}@${version}` -> fn
    }

    get bot() { return this.agent.bot; }

    _sandbox() {
        if (this.sandboxBot !== this.bot) {
            lockdown();
            this.sandboxBot = this.bot;
            this.sandbox = makeSandbox(this.bot);
        }
        return this.sandbox;
    }

    /** Lints and compiles code. Returns {fn} or {error}. */
    async compile(code, cacheKey = null) {
        if (cacheKey && this.compiled.has(cacheKey)) return { fn: this.compiled.get(cacheKey) };
        const lintErr = lintCode(execSource(code));
        if (lintErr) return { error: lintErr };
        try {
            const sb = this._sandbox();
            const compartment = makeCompartment({ ...sb.endowments,
                // text can not be turned into code in there, so all of it has been checked and can be stopped
                eval: undefined, Function: undefined, Compartment: undefined });
            // an argument and not a global, so that code can not put something else in its place
            const fn = compartment.evaluate(`(__tick) => ${addInterruptChecks(execSource(code))}`)(sb.wrap(makeTick(() => !!this.bot.interrupt_code)));
            if (cacheKey) this.compiled.set(cacheKey, fn);
            return { fn };
        } catch (err) {
            return { error: `compile error: ${err.message}` };
        }
    }

    timeoutMinutes(meta) {
        const s = meta.timeout_s ?? Math.min(600, Math.max(60, 3 * (meta.stats?.avg_duration_ms || 0) / 1000));
        return Math.max(1, s) / 60;
    }

    takeSnapshot() { return snapshot(this.bot, { inventoryCounts: world.getInventoryCounts }); }

    checkContext(before, after, params, extra = {}) {
        return {
            before, after, params,
            blockAt: (x, y, z) => { try { return this.bot.blockAt(new Vec3(x, y, z))?.name ?? null; } catch { return null; } },
            blockDrops: blockDropsFor(this.bot),
            ...extra,
        };
    }

    /**
     * Runs a library skill by name.
     * @param {object} ctx - {requester, depth, extra (blueprintMatch, ...), code (to run instead of the saved code), meta}
     * @returns {Promise<{ok, interrupted, output, check, durationMs, error, events, before, after}>}
     */
    async run(name, rawParams = {}, ctx = {}) {
        const entry = ctx.meta ? { meta: ctx.meta, code: ctx.code } : this.library.usable(name);
        if (!entry) return { ok: false, error: `no skill named ${name}`, output: '', interrupted: false, events: [] };
        const meta = entry.meta;
        const pc = checkParams(meta.params, rawParams);
        if (!pc.ok) return { ok: false, error: `bad params for ${name}: ${pc.errors.join('; ')}`, output: '', interrupted: false, events: [] };
        const params = pc.params;
        const depth = ctx.depth || 0;
        const before = this.takeSnapshot();
        const started = Date.now();
        let output = '';
        let error = null;
        let interrupted = false;

        const stopProgress = this._watchProgress(meta, params, ctx, before);
        try {
            if (meta.kind === 'builtin' && meta.command) {
                if (depth > 0) throw new Error(`${name} is a builtin command; inside a skill call the skills.* function directly`);
                const res = await executeCommand(this.agent, { name: meta.command, params });
                if (res === undefined && this.bot.interrupt_code) interrupted = true;
                output = res || '';
            } else {
                const body = await this._body(meta, entry.code ?? ctx.code, params, ctx, depth);
                if (depth > 0) {
                    await body();
                } else {
                    const res = await this.agent.actions.runAction(`action:skill:${name}`, body, { timeout: this.timeoutMinutes(meta) });
                    output = res.message || '';
                    interrupted = !!res.interrupted;
                    if (res.timedout) error = `timed out after ${Math.round(this.timeoutMinutes(meta))} min`;
                    else if (!res.success) error = (output.match(/Error: (.*)/) || [])[1] || 'skill code threw an exception';
                }
            }
        } catch (err) {
            error = err.message || String(err);
            if (depth > 0) throw err; // nested: let the outer skill see it
        } finally {
            stopProgress();
        }

        const durationMs = Date.now() - started;
        const checkParamsWithCtx = { ...params, requester: ctx.requester };
        let after = this.takeSnapshot();
        let check = evaluateCheck(meta.success_check, this.checkContext(before, after, checkParamsWithCtx, ctx.extra));
        // the server's inventory/position updates can lag the action by a few ticks: let them settle before failing
        for (let waited = 0; !check.pass && !error && !interrupted && waited < SETTLE_MS; waited += 250) {
            await new Promise(r => setTimeout(r, 250));
            after = this.takeSnapshot();
            check = evaluateCheck(meta.success_check, this.checkContext(before, after, checkParamsWithCtx, ctx.extra));
        }
        let ok = !error && !interrupted && check.pass;
        if (ok && meta.success_check == null && FAILURE_RE.test(output.split('\n').slice(-6).join('\n'))) {
            ok = false;
            error = 'output reports a failure: ' + output.split('\n').filter(l => FAILURE_RE.test(l)).slice(-2).join(' | ').slice(0, 200);
        }
        const reason = error || (interrupted ? 'interrupted' : (!check.pass ? `check failed: ${check.details.join('; ')}` : null));
        // an interrupted run says nothing about the skill
        const events = (interrupted || ctx.noStats) ? [] : this.library.recordRun(name, { ok, durationMs, reason });
        return { ok, interrupted, output, check, durationMs, error: ok ? null : reason, events, before, after, diff: describeDiff(before, after), params };
    }

    async _body(meta, code, params, ctx, depth) {
        if (meta.kind === 'builtin') {
            const impl = BUILTIN_IMPLS[meta.impl || meta.name];
            if (!impl) throw new Error(`builtin ${meta.name} has no implementation`);
            return () => impl({ agent: this.agent, bot: this.bot, requester: ctx.requester, mind: this.agent.mind, runner: this }, params);
        }
        if (!code) throw new Error(`skill ${meta.name} has no code`);
        const compiled = await this.compile(code, ctx.code ? null : `${meta.name}@${meta.version}`);
        if (compiled.error) throw new Error(compiled.error);
        const sb = this._sandbox();
        const lib = {
            // other synthesized (or companion builtin) skills, run inline in this action
            call: async (skillName, p = {}) => {
                const r = await this.run(String(skillName), p, { ...ctx, code: undefined, meta: undefined, depth: depth + 1 });
                return { ok: r.ok, error: r.error, details: r.check?.details };
            },
            list: () => this.library.live().filter(m => m.kind === 'synth' || m.impl).map(m => m.name),
        };
        const progress = (text) => { try { this.onProgress?.(String(text).slice(0, 200)); } catch { /* ignore */ } };
        return () => compiled.fn(sb.bot, sb.wrap(structuredClone(params)), sb.wrap(lib), sb.wrap(progress));
    }

    /** While a skill runs, reports progress on its first inventory goal ("got 12/32 oak log"). */
    _watchProgress(meta, params, ctx, before) {
        if (!this.onProgress || ctx.depth) return () => {};
        const goal = findInventoryGoal(substitute(meta.success_check, params), blockDropsFor(this.bot));
        if (!goal || !(goal.min > 1)) return () => {};
        let lastReported = 0;
        let lastAt = Date.now();
        const timer = setInterval(() => {
            try {
                const inv = world.getInventoryCounts(this.bot);
                const got = goal.items.reduce((s, it) => s + (inv[it] || 0) - (before.inventory[it] || 0), 0);
                const step = Math.max(1, Math.ceil(goal.min / 4));
                if (got > lastReported && got < goal.min && (got - lastReported >= step || Date.now() - lastAt > 15000)) {
                    lastReported = got;
                    lastAt = Date.now();
                    this.onProgress(`got ${got}/${goal.min} ${goal.label.replace(/_/g, ' ')}`);
                }
            } catch { /* bot not ready */ }
        }, 2000);
        return () => clearInterval(timer);
    }
}

export function findInventoryGoal(check, blockDrops) {
    if (!check || typeof check !== 'object') return null;
    if (check.inventory_delta && typeof check.inventory_delta.item === 'string' && !check.inventory_delta.item.includes('*'))
        return { items: [check.inventory_delta.item], min: Number(check.inventory_delta.min) || 1, label: check.inventory_delta.item };
    if (check.inventory_gain_from_block) {
        const b = check.inventory_gain_from_block.block;
        return { items: [...new Set([b, ...blockDrops(b)])], min: Number(check.inventory_gain_from_block.min) || 1, label: b };
    }
    for (const k of ['all', 'any']) if (Array.isArray(check[k])) for (const c of check[k]) { const g = findInventoryGoal(c, blockDrops); if (g) return g; }
    return null;
}
