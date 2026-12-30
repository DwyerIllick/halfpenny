// Step by step mode, for when a whole plan did not work: Claude picks one action, sees what happened, and picks
// the next. Claude has no tools of its own here. It answers with JSON, and only the actions below exist.
import * as world from '../../body/library/world.js';
import { TooTiredError } from '../model_router.js';

export const MAX_ROUNDS = 40;
const ACTIONS = ['find_blocks', 'run_skill', 'obtain_item', 'say', 'finish'];

const STEP = { type: 'object', required: ['why', 'action'], properties: {
    why: { type: 'string', description: 'one short sentence' },
    action: { type: 'string', enum: ACTIONS },
    type: { type: 'string', description: 'find_blocks: block id' },
    skill: { type: 'string', description: 'run_skill: a name from the skill index' },
    params: { type: 'object', description: 'run_skill: its params' },
    item: { type: 'string', description: 'obtain_item: item id' },
    count: { type: 'integer' },
    message: { type: 'string', description: 'say: one short chat line' },
    success: { type: 'boolean', description: 'finish' },
    summary: { type: 'string', description: 'finish: short line for chat' },
} };

const SYSTEM = `You control a Minecraft Java player (survival) to do one task a player asked for. Pick one action at a time.
- obtain_item gets, crafts or smelts any item, with the tools, materials and fuel it needs.
- run_skill runs a skill from the index with params that fit it.
- find_blocks lists the nearest blocks of one type.
- say posts one line in chat. Use it at most once.
- finish ends the task: when it is done, or clearly not possible.
A failure comes back with a code. Think about its cause and do something different, never the same call again.
Rules players gave (under Memory) are binding. You have at most ${MAX_ROUNDS} actions.`;

/** One line for each result: what happened, what changed, the end of the log. */
export function describeResult(r) {
    const log = r.output ? `\nlog: ${String(r.output).split('\n').filter(Boolean).slice(-5).join(' | ')}` : '';
    return (r.ok ? `OK${r.diff ? `\n${r.diff}` : ''}` : `FAILED${r.code ? ` [${r.code}]` : ''}: ${String(r.error || 'unknown').slice(0, 300)}${r.diff ? `\n${r.diff}` : ''}`) + log;
}

export class AgentLoop {
    constructor(mind, executor) { this.d = mind; this.executor = executor; }

    async run(task, record) {
        const { requester, request } = task, bot = this.executor.bot, memory = this.d.extensions.memory;
        const parts = [`Skill index:\n${this.d.library.index(request)}`, `State:\n${this.d.planner.stateText(bot, requester)}`,
            memory && `Memory:\n${memory.promptFor(requester, request, { lessons: 5, pos: bot.entity?.position }) || 'nothing'}`,
            `Task from ${requester}: "${request}"`].filter(Boolean);
        const turns = [{ role: 'user', content: parts.join('\n\n') }];
        let actions = 0, changed = false;
        for (let round = 0; round < MAX_ROUNDS; round++) {
            if (task.cancelled) return { ok: false, cancelled: true, actions };
            let step;
            try { step = (await this.d.router.complete('steps', { system: SYSTEM, turns, schema: STEP })).json; }
            catch (err) { return { ok: false, error: err.message, tired: err instanceof TooTiredError, actions, changed }; }
            if (task.cancelled) return { ok: false, cancelled: true, actions };
            turns.push({ role: 'assistant', content: JSON.stringify(step) });
            if (step?.why) this.d.thought?.(String(step.why).slice(0, 300));
            let told;
            if (step?.action === 'finish') return { ok: !!step.success, summary: String(step.summary ?? '').slice(0, 200), error: step.success ? null : String(step.summary ?? 'not possible'), actions, changed };
            else if (step?.action === 'say') { this.executor.say(String(step.message ?? '').slice(0, 200)); told = 'said'; }
            else if (step?.action === 'find_blocks') told = this.find(bot, String(step.type ?? ''));
            else if (step?.action === 'run_skill' || step?.action === 'obtain_item') {
                const call = step.action === 'obtain_item' ? { skill: 'obtain_item', params: { item: step.item, count: step.count ?? 1 } } : { skill: String(step.skill), params: step.params ?? {} };
                if (!this.d.library.usable(call.skill)) told = `There is no skill named ${call.skill}.`;
                else {
                    actions++;
                    this.d.currentTask = { label: request.slice(0, 40), request, step: `${actions}. ${call.skill.replace(/_/g, ' ')}`, startedAt: Date.now() };
                    const r = await this.executor.runStep(task, call);
                    changed ||= r.ok;
                    record.step({ skill: call.skill, params: call.params, ok: r.ok, error: r.error ?? null, code: r.code });
                    if (r.cancelled || task.cancelled) return { ok: false, cancelled: true, actions };
                    if (r.tired) return { ok: false, error: r.error, tired: true, actions, changed };
                    told = describeResult(r);
                }
            } else told = `Pick one of these actions: ${ACTIONS.join(', ')}.`;
            turns.push({ role: 'user', content: `${told}\n\nState now:\n${this.d.planner.stateText(bot, requester)}` });
        }
        return { ok: false, error: 'ran out of tries', actions, changed };
    }

    find(bot, type) {
        const me = bot.entity.position, blocks = world.getNearestBlocks(bot, [type], 32, 5);
        return blocks.length ? blocks.map((b) => `${b.position.x} ${b.position.y} ${b.position.z} (${Math.round(b.position.distanceTo(me))} away)`).join('\n') : `No ${type} within 32 blocks.`;
    }
}
