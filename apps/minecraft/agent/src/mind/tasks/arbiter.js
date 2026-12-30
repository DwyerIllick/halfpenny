// Decides what to do with a new task when the bot is already busy: switch to it now, run it next, add it to
// the end of the queue, or ignore it (a repeat of something already running or waiting). It can also drop
// waiting tasks the new request replaces. Uses the chat model; if no model answers, it queues as before.
import { QUEUE_DECISION } from '../schemas.js';
import { extractJSON } from '../util/json.js';

export const ARBITER_SYSTEM = `You manage the task queue of a Minecraft player bot. Players give it tasks in chat. A new task just arrived while the bot is busy. Decide what to do with it.
Actions:
- "now": stop the current task and start the new one right away. Use when the new task is more urgent (danger, "come here", "help"), when it replaces or corrects the current task ("actually get spruce instead", "forget that, ..."), or when the same player clearly moved on.
- "next": let the current task finish, then do the new one before the other waiting tasks.
- "later": add it to the end of the queue. Use when it's unrelated and not urgent.
- "amend": the new message changes or adds to the CURRENT task itself ("make it bigger", "actually use spruce", "and add a door", "get 20 instead of 10", "bring them to me when you're done", "put it next to the lake instead"). Give the full updated goal in "request", written as one instruction that keeps what still applies ("build a small spruce hut with a door, next to the lake"). The bot keeps what it already did and re-plans the rest from where it is.
- "ignore": don't add it. Use when it repeats or is already covered by the current or a waiting task ("place torches near me" while already placing torches nearby).
Tips, advice, rules, preferences and things to remember ("never dig straight down", "i like spruce", "remember this spot") are never "now": use "next", so the current task keeps going. Questions and chat never reach you.
Also list in "drop" the numbers of waiting tasks the new request makes pointless or replaces. Never drop a task just because it's old.
Reply with JSON only: {"action":"now|next|later|amend|ignore","drop":[numbers],"request":"updated goal (amend only)","say":"short casual chat reply"}.`;

const ACTIONS = ['now', 'next', 'later', 'amend', 'ignore'];

export function describeQueue({ current, pending, request, requester, now = Date.now() }) {
    const ago = (t) => `${Math.max(0, Math.round((now - t) / 1000))}s ago`;
    const lines = [];
    lines.push(current ? `Current task (from ${current.requester}, started ${ago(current.startedAt || current.enqueuedAt)}): "${current.request}"${current.step ? ` [step: ${current.step}]` : ''}` : 'Current task: none');
    if (pending.length) {
        lines.push('Waiting tasks:');
        for (const t of pending) lines.push(`${t.id}. (from ${t.requester}, ${ago(t.enqueuedAt)}) "${t.request}"`);
    } else lines.push('Waiting tasks: none');
    lines.push(`New task from ${requester}: "${request}"`);
    return lines.join('\n');
}

/** Reads a decision out of a reply; null if it has no valid action. */
export function parseDecision(res, pendingIds = []) {
    let v = res?.json;
    if (!v) {
        let t = String(res?.text || '').replace(/<think>[\s\S]*?<\/think>/gi, '');
        if (t.includes('</think>')) t = t.split('</think>').pop();
        try { v = extractJSON(t); } catch { v = null; }
    }
    const action = String(v?.action || '').toLowerCase();
    if (!ACTIONS.includes(action)) return null;
    const ids = new Set(pendingIds);
    const drop = (Array.isArray(v.drop) ? v.drop : []).map(Number).filter(n => ids.has(n));
    const say = typeof v.say === 'string' ? v.say.replace(/\s+/g, ' ').trim().slice(0, 120) : '';
    const request = typeof v.request === 'string' ? v.request.replace(/\s+/g, ' ').trim().slice(0, 300) : '';
    // an amend without the updated goal can't be acted on: run the message right after instead
    if (action === 'amend' && request.length < 3) return { action: 'next', drop: [...new Set(drop)], say, request: '' };
    return { action, drop: [...new Set(drop)], say, request };
}

/**
 * @returns {Promise<{action, drop, say, model}>} falls back to {action: 'later'} when no model gives an answer.
 */
export async function decideQueue(router, ctx) {
    try {
        const res = await router.complete('queue', {
            system: ARBITER_SYSTEM, turns: [{ role: 'user', content: describeQueue(ctx) }],
            maxTokens: 120, temperature: 0, schema: QUEUE_DECISION,
        });
        const d = parseDecision(res, ctx.pending.map(t => t.id));
        if (d) return { ...d, model: res.model };
    } catch (err) {
        console.warn('[queue] decision failed, queueing:', err.message);
    }
    return { action: 'later', drop: [], say: '', model: 'none' };
}
