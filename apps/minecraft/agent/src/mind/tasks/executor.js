// Runs a TASK: plan -> skills (synthesizing or rewriting when needed) -> report, with progress in chat,
// one re-plan on failure, retries after preemption, lessons on failure, and a JSONL record.
import { TaskRecord } from '../logging/task_log.js';
import * as world from '../../body/library/world.js';
import { inventoryKey } from '../planner.js';
import { classify, recoveryFor } from './failures.js';
import * as mc from '../../utils/mcdata.js';
import { freshen } from '../../body/self.js';
import { BASICS } from '../skills/basics.js';
import { VERDICT } from '../schemas.js';
import { JUDGE_SYSTEM } from '../chat/front_desk.js';

const MAX_RECOVERIES_PER_TASK = 12;
import { TooTiredError, whyTired } from '../model_router.js';
import { clock } from '../util/time.js';

export const SLOW_NOTICE_MS = 12_000;

const MAX_PREEMPT_RETRIES = 12;
/** Small things whose reason for failing is the whole story. */
const PLAIN = new Set(BASICS.map((b) => b.name).concat('go_to_bed', 'view_chest', 'place_here', 'remember_place', 'go_to_place', 'stay', 'move_away'));
const SUCCESS_LESSON_SYSTEM = 'A Minecraft bot finished a task, but only after something failed first. Write one short lesson (max 25 words) about what worked, so next time it does that first, e.g. "to get iron quickly, staircase down to y 16 rather than searching caves". If nothing general was learned, reply NONE.';
const LESSON_SYSTEM = 'You write one short lesson (max 25 words) a Minecraft bot should remember for next time, from a failed attempt. Concrete and general: about the game, without player names or coordinates, never about turning requests down or asking first, e.g. "stone needs a wooden_pickaxe or better; craft one first". Reply with the lesson only.';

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

    /** Goes on step by step, with what is done so far. */
    async _runAgent(task, record) {
        const { request } = task, first = request.split('\n')[0];
        record.mode = 'agent';
        this.d.currentTask = { label: request.slice(0, 40), request, step: 'thinking' };
        const r = await this.d.agentLoop.run(task, record);
        this.d.note?.(`${r.ok ? 'finished' : r.cancelled ? 'stopped' : 'gave up on'} "${first}"${r.ok || r.cancelled ? '' : `: ${shortReason(r.error)}`}`, 'task');
        if (r.cancelled) return record.finish(false, 'stopped');
        if (r.tired) { this.keep(task, record); this.say(`had to stop that: ${whyTired(r.error)} for now. ask me to carry on later`); return record.finish(false, 'tired'); }
        if (r.ok) { this.closed(task); this.say(r.summary || doneText(request)); }
        else this.say(r.said || `couldn't finish that: ${shortReason(r.summary || r.error)}`);
        return record.finish(r.ok, r.ok ? null : r.error);
    }

    keep(task, record) { this.d.extensions.memory?.openProject({ request: task.request.split('\n')[0], requester: task.requester, done: record.steps.filter((s) => s.ok).map((s) => s.told || s.skill.replace(/_/g, ' ')).join(', ').slice(0, 300) }); }
    closed(task) { this.d.extensions.memory?.closeProject(task.request.split('\n')[0]); }

    /** Everything that came of the steps, for whoever has to judge it. */
    evidence(record) {
        return (record.steps.map((s, i) => `${i + 1}. ${s.skill.replace(/_/g, ' ')} ${JSON.stringify(s.params ?? {}).slice(0, 160)}: ${s.ok ? 'ok' : `FAILED (${String(s.error).slice(0, 160)})`}${s.told ? `. Result: ${s.told}` : ''}${s.shown ? `. Checked in the game afterwards: ${s.shown.slice(0, 400)}` : ''}${s.diff ? `. ${String(s.diff).replace(/\n/g, '; ').slice(0, 240)}` : ''}`).join('\n') || 'no steps were run')
            + (record.looked?.length ? `\nLooked at in the game meanwhile:\n${record.looked.slice(-8).join('\n')}` : '');
    }

    /** Whether the request is met, going by the evidence. Null when nobody can be asked. */
    async judge(task, record) {
        try {
            const { json } = await this.d.router.complete('judge', { system: JUDGE_SYSTEM, schema: VERDICT, turns: [{ role: 'user', content: `Request from ${task.requester}: "${task.request}"\n${task.sofar ? `Done before this: ${task.sofar}\n` : ''}\nSteps:\n${this.evidence(record)}\n\nState now:\n${this.d.planner.stateText(this.bot, task.requester)}` }] });
            if (typeof json?.done !== 'boolean') return null;
            return { done: json.done, missing: String(json.missing ?? '').slice(0, 200), say: this.d.clean(json.say, task.requester).slice(0, 230) };
        } catch { return null; }
    }

    /** A plan for the request: known by heart, or made by Claude, who may ask one thing first. */
    async plan(task) {
        const { requester, request } = task, invKey = inventoryKey(world.getInventoryCounts(this.bot));
        if (!task.sofar) {
            const known = this.d.everyday(request, requester) ?? task.ready;
            if (known?.answer) return { answer: known.answer };
            if (known?.impossible) return { impossible: known.impossible };
            if (known?.steps) return known;
            const cached = this.d.planner.cached(request, invKey);
            if (cached && cached.steps.every(s => this.d.library.usable(s.skill)?.meta.status === 'active')) return { ...cached, fromCache: true };
        }
        let extraContext = task.sofar ? `This was cut off before. Already done: ${task.sofar}. Keep that and plan the rest from the current state.` : '';
        for (let asked = 0; ; asked++) {
            const r = await this.slowNotice(this.d.planner.plan({ request, requester, bot: this.bot, extraContext, conversation: this.d.conversation(requester) }), request);
            if (r.errors.length) return { bad: r.errors.join('; '), plan: r.plan };
            if (!r.plan.question || r.plan.steps?.length || asked >= 1 || task.goalId != null || task.cancelled) return { ...r.plan, invKey };
            const answer = await this.d.askPlayer(requester, r.plan.question, { task });
            if (task.cancelled) return { cancelled: true };
            if (!answer) return { unanswered: true };
            task.request = `${request}\n(You asked: "${r.plan.question}". ${requester} answered: "${answer}")`;
            extraContext = `You asked "${r.plan.question}" and ${requester} answered "${answer}". Now plan, and don't ask again. If the answer calls it off, return "steps": [].`;
        }
    }

    async _run(task, record) {
        const { requester, request } = task, first = request.split('\n')[0];
        this.d.currentTask = { label: request.slice(0, 40), request, step: 'planning' };
        await freshen(this.bot, { busy: !this.agent.isIdle() }).catch(() => {});
        let plan;
        try { plan = await this.plan(task); }
        catch (err) {
            if (!(err instanceof TooTiredError)) throw err;
            if (task.cancelled) return record.finish(false, 'stopped');
            this.keep(task, record);
            this.say(`${whyTired(err.message)} that until about ${clock(err.until)}. ask me again then`);
            return record.finish(false, 'tired');
        }
        if (task.cancelled || plan.cancelled) return record.finish(false, 'stopped');
        record.plan = plan;
        if (plan.answer) { this.say(plan.answer); return record.finish(true); }
        if (plan.unanswered) { this.say("no answer, so i'll leave that for now. just tell me when you know"); return record.finish(false, 'the question was not answered'); }
        if (plan.impossible) { this.say(plan.impossible.slice(0, 230)); return record.finish(false, `impossible: ${plan.impossible}`); }
        if (plan.bad) { console.log('[task] no valid plan:', plan.bad); this.d.note?.(`started "${first}" for ${requester}, step by step`, 'task'); return this._runAgent(task, record); }
        if (!plan.steps.length) { if (plan.say) this.say(plan.say); return record.finish(true); }
        if (plan.say && !task.acked && !task.quick) this.say(plan.say);
        this.d.thought?.(plan.steps.length > 1 ? `Plan: ${plan.steps.map(plainStep).join(', then ')}` : plainStep(plan.steps[0] ?? {}));
        this.d.note?.(`started "${first}"${requester.startsWith('You, ') ? '' : ` for ${requester}`}`, 'task');

        const told = [], steps = plan.steps, deaths = Date.now();
        for (let i = 0; i < steps.length; i++) {
            if (task.cancelled) return record.finish(false, 'stopped');
            const step = steps[i], label = step.skill || step.new_skill?.name || 'new skill';
            this.d.currentTask = { label: request.slice(0, 40), request, step: `${i + 1}/${steps.length} ${label}`, plan: steps, index: i, startedAt: Date.now() };
            const result = await this.runStep(task, step);
            this.d.note?.(`${plainStep(step)}: ${result.ok ? result.told || 'done' : result.cancelled || task.cancelled ? 'stopped' : `failed (${shortReason(result.error)})`}`);
            record.step({ skill: label, version: result.version ?? null, params: step.params ?? step.new_skill?.params ?? {}, told: result.told, diff: result.diff, shown: result.shown,
                ok: result.ok, duration_ms: result.durationMs ?? null, error: result.error ?? null, output: result.ok ? undefined : String(result.output || '').slice(-500), synthesized: !!step.new_skill, events: result.events || [],
                ...(result.code ? { code: result.code } : {}), ...(result.recoveredFrom ? { recovered_from: result.recoveredFrom } : {}) });
            if (task.recoveries?.length) record.recoveries = task.recoveries;
            if (task.cancelled || result.cancelled) return record.finish(false, 'stopped');
            if (result.ok) { if (result.told) told.push(result.told); continue; }

            const why = shortReason(result.error), diedTwice = (this.d.deaths ?? []).filter((t) => t > deaths).length >= 2;
            // refused by the settings, or a small thing whose reason says it all: there is nothing to work around
            if (result.refused || result.noReplan || diedTwice || (plan.everyday && PLAIN.has(label))) {
                this.d.note?.(`could not do "${first}": ${why}`, 'task');
                this.say(diedTwice ? `i died twice trying that, so i'm stopping. ${why}` : [...told, why].join('. but ').slice(0, 230));
                return record.finish(false, result.error);
            }
            void this.writeLesson(request, label, result);
            if (result.tired) { this.keep(task, record); this.say(`had to stop there: ${whyTired(result.error)}`); return record.finish(false, result.error); }
            console.log(`[task] ${label} failed: ${why}`);
            this.progress("that didn't work the first way, trying another");
            return this.goOn(task, record);
        }
        // what everyday actions report is what the server showed. A plan is held against what was asked for
        if (!plan.everyday) {
            const v = await this.judge(task, record);
            if (task.cancelled) return record.finish(false, 'stopped');
            if (v && !v.done) { console.log(`[task] not done yet: ${v.missing}`); this.d.note?.(`not done yet: ${v.missing}`); return this.goOn(task, record, v.missing); }
            if (v?.say) told.splice(0, told.length, v.say);
        }
        this.d.note?.(`finished "${first}"${told.length ? `: ${told.join(', ')}` : ''}`.slice(0, 300), 'task');
        this.closed(task);
        this.say(told.length ? told.join(', then ').slice(0, 460) : doneText(request));
        if (record.recoveries?.length) this.writeSuccessLesson(request, record).catch(() => {});
        if (!plan.fromCache && !plan.everyday && task.request === request) this.d.planner.remember(request, { steps, say: plan.say }, plan.invKey);
        record.finish(true);
    }

    progress(t) { if (this.d.progress) this.d.progress(t); else this.say(t); }

    async goOn(task, record, missing = '') {
        const before = task.sofar;
        task.sofar = `${before ? `${before}\n` : ''}${this.evidence(record)}${missing ? `\nStill missing: ${missing}` : ''}`.slice(-3500);
        return this._runAgent(task, record);
    }

    /** A small everyday thing in the middle of a longer task. */
    async runQuick(requester, request, plan) {
        const told = [], task = { requester, request, cancelled: false };
        this.d.note?.(`${requester} asked: "${request}"`);
        for (const step of plan.steps) {
            const r = await this.d.runner.run(step.skill, step.params ?? {}, { requester });
            this.d.note?.(`${plainStep(step)}: ${r.ok ? r.told || 'done' : `failed (${shortReason(r.error)})`}`);
            if (task.cancelled || r.interrupted) return;
            if (!r.ok) return this.say([...told, shortReason(r.error)].join('. but '));
            if (r.told) told.push(r.told);
        }
        this.say(told.join(', then ').slice(0, 460) || 'done');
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
                    return { ok: true, version: r.meta.version, durationMs: r.lastResult?.durationMs, diff: r.lastResult?.diff, shown: r.lastResult?.shown, told: r.lastResult?.told };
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
        modes?.hold?.('item_collecting', ms);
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

function doneText(request) {
    const r = request.length > 60 ? request.slice(0, 57) + '...' : request;
    return `done: ${r.split('\n')[0]}`;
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
