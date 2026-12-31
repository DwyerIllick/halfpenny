// Step by step mode, for when a whole plan did not work: Claude picks one action, sees what happened, and picks
// the next. Claude has no tools of its own here. It answers with JSON, and only the actions below exist.
import * as world from '../../body/library/world.js';
import { TooTiredError } from '../model_router.js';

export const MAX_ROUNDS = 40;
const ACTIONS = ['find_blocks', 'run_skill', 'obtain_item', 'look_up', 'ask', 'say', 'finish'];

const STEP = { type: 'object', required: ['why', 'action'], properties: {
    why: { type: 'string', description: 'one short sentence' },
    action: { type: 'string', enum: ACTIONS },
    type: { type: 'string', description: 'find_blocks: block id' },
    skill: { type: 'string', description: 'run_skill: a name from the skill index' },
    params: { type: 'object', description: 'run_skill: its params' },
    item: { type: 'string', description: 'obtain_item: item id' },
    count: { type: 'integer' },
    question: { type: 'string', description: 'look_up: what to look for in the diary, the Minecraft notes and the chests you know. ask: one short question to the player' },
    message: { type: 'string', description: 'say: one short chat line' },
    success: { type: 'boolean', description: 'finish' },
    summary: { type: 'string', description: 'finish: short line for chat' },
} };

const SYSTEM = `You control a Minecraft Java player (survival) to do one task a player asked for. Pick one action at a time.
- obtain_item gets, crafts or smelts any item, with the tools, materials and fuel it needs.
- run_skill runs a skill from the index with params that fit it.
- find_blocks lists the nearest blocks of one type.
- look_up searches your diary, chests you looked in and Minecraft notes.
- ask puts one question to the player and waits for the answer. Only when you truly can't tell what they want, or whether to go on when it gets dangerous or much longer than they would expect.
- say posts one line in chat. Use it at most once.
- finish ends the task. success is true only when the state or a result SHOWS that all of it happened. Your claim is checked against the evidence. Otherwise go on, or finish with success false and the real reason in summary.
The state after each action is what is really so, also when it differs from what you expected. A failure comes back with its reason. Think about its cause and do something different, never the same call again.
If the task has no clear end ("keep", "until"), go on until the point is reached.
Rules players gave (under Memory) are binding. You have at most ${MAX_ROUNDS} actions.`;

/** One line for each result: what happened, what changed, the end of the log. */
export function describeResult(r) {
    const log = r.output ? `\nlog: ${String(r.output).split('\n').filter(Boolean).slice(-5).join(' | ')}` : '';
    return (r.ok ? `OK${r.told ? `: ${r.told}` : ''}${r.diff ? `\n${r.diff}` : ''}` : `FAILED${r.code ? ` [${r.code}]` : ''}: ${String(r.error || 'unknown').slice(0, 300)}${r.diff ? `\n${r.diff}` : ''}`) + log;
}

/** As many whole sentences as fit. */
function whole(text, max) {
    const t = String(text ?? '').trim();
    if (t.length <= max) return t;
    const cut = t.slice(0, max), end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
    return end > 40 ? cut.slice(0, end + 1) : `${cut.slice(0, cut.lastIndexOf(' '))}...`;
}

export class AgentLoop {
    constructor(mind, executor) { this.d = mind; this.executor = executor; }

    async run(task, record) {
        const { requester, request } = task, bot = this.executor.bot, memory = this.d.extensions.memory;
        const parts = [`Skill index:\n${this.d.library.index(request)}`, `State:\n${this.d.planner.stateText(bot, requester)}`,
            memory && `Memory:\n${memory.promptFor(requester, request, { lessons: 5, pos: bot.entity?.position }) || 'nothing'}`,
            this.d.conversation && `Conversation before this:\n<chat>\n${this.d.conversation(requester)}\n</chat>`,
            `Task from ${requester}: "${request}"`, task.sofar && `Done so far:\n${task.sofar}`].filter(Boolean);
        const turns = [{ role: 'user', content: parts.join('\n\n') }];
        let actions = 0, changed = false, doubted = 0, asked = 0; const seen = new Map();
        for (let round = 0; round < MAX_ROUNDS; round++) {
            if (task.cancelled) return { ok: false, cancelled: true, actions };
            let step;
            try { step = (await this.d.router.complete('steps', { system: SYSTEM, turns, schema: STEP })).json; }
            catch (err) { return { ok: false, error: err.message, tired: err instanceof TooTiredError, actions, changed }; }
            if (task.cancelled) return { ok: false, cancelled: true, actions };
            turns.push({ role: 'assistant', content: JSON.stringify(step) });
            if (step?.why) this.d.thought?.(String(step.why).slice(0, 300));
            let told;
            if (step?.action === 'finish') {
                if (!step.success) return { ok: false, summary: whole(step.summary, 220), error: String(step.summary ?? 'not possible'), ...(doubted ? { said: whole(step.summary, 220) } : {}), actions, changed };
                const v = await this.executor.judge(task, record);
                if (task.cancelled) return { ok: false, cancelled: true, actions };
                if (!v || v.done) return { ok: true, summary: v?.say || String(step.summary ?? '').slice(0, 200), actions, changed };
                if (++doubted > 2) return { ok: false, summary: v.say, error: v.missing || 'not all of it is done', said: v.say, actions, changed };
                told = `Not finished: ${v.missing || 'the evidence does not show it'}. Go on, or finish with success false if it can't be done.`;
            }
            else if (step?.action === 'ask') {
                if (++asked > 2) told = 'You asked enough. Decide yourself or finish.';
                else { const a = await this.d.askPlayer(requester, String(step.question ?? step.message ?? ''), { task }); if (task.cancelled) return { ok: false, cancelled: true, actions }; told = a ? `${requester} answered: "${a}"` : 'No answer came. Do what seems most sensible, or finish.'; }
            }
            else if (step?.action === 'look_up') told = this.d.lookUp(String(step.question ?? ''), requester) || 'Nothing found.';
            else if (step?.action === 'say') { this.executor.say(String(step.message ?? '').slice(0, 200)); told = 'said'; }
            else if (step?.action === 'find_blocks') { told = this.find(bot, String(step.type ?? '')); (record.looked ??= []).push(`${step.type}: ${told.replace(/\n/g, '; ')}`.slice(0, 500)); }
            else if (step?.action === 'run_skill' || step?.action === 'obtain_item') {
                const call = step.action === 'obtain_item' ? { skill: 'obtain_item', params: { item: step.item, count: step.count ?? 1 } } : { skill: String(step.skill), params: step.params ?? {} };
                if (!this.d.library.usable(call.skill)) told = `There is no skill named ${call.skill}.`;
                else {
                    actions++;
                    this.d.currentTask = { label: request.slice(0, 40), request, step: `${actions}. ${call.skill.replace(/_/g, ' ')}`, startedAt: Date.now() };
                    const same = JSON.stringify(call), before = seen.get(same) ?? 0;
                    if (before >= 3) { turns.push({ role: 'user', content: 'This exact action failed three times already. Do something else or finish.' }); continue; }
                    const r = await this.executor.runStep(task, call);
                    seen.set(same, r.ok ? 0 : before + 1);
                    changed ||= r.ok;
                    record.step({ skill: call.skill, params: call.params, ok: r.ok, told: r.told, diff: r.diff, shown: r.shown, error: r.error ?? null, code: r.code });
                    if (r.cancelled || task.cancelled) return { ok: false, cancelled: true, actions };
                    if (r.tired) return { ok: false, error: r.error, tired: true, actions, changed };
                    told = describeResult(r);
                }
            } else told = `Pick one of these actions: ${ACTIONS.join(', ')}.`;
            // only the newest state is true, and forty of them would drown the task
            for (const t of turns.slice(1)) if (t.role === 'user') t.content = t.content.split('\n\nState now:')[0].slice(0, 700);
            turns.push({ role: 'user', content: `${told}\n\nState now:\n${this.d.planner.stateText(bot, requester)}` });
        }
        return { ok: false, error: 'ran out of tries', actions, changed };
    }

    find(bot, type) {
        const me = bot.entity.position, blocks = world.getNearestBlocks(bot, [type], 32, 40);
        return blocks.length ? `${blocks.length === 40 ? '40 or more' : blocks.length} of them within 32 blocks, nearest first:\n${blocks.slice(0, 16).map((b) => `${b.position.x} ${b.position.y} ${b.position.z}`).join('\n')} (you are at ${Math.floor(me.x)} ${Math.floor(me.y)} ${Math.floor(me.z)})` : `No ${type} within 32 blocks.`;
    }
}
