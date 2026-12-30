// Turns what players say into memories: rules ("never dig straight down"), preferences ("i like spruce"),
// facts ("my base is the big tower"), and goals for later or on a trigger ("when it gets dark, light up the
// farm"). Each gets a scope (everyone, one player, the current task, an area) and a duration. A cheap word
// filter decides whether a message is worth a model call at all.
import { MEMORY_OPS } from '../schemas.js';
import { MemoryStore } from './store.js';
import { extractNotes } from './notes.js';

export const MEMORY_CUES = /\b(never|always|don'?t|dont|do not|stop|quit|no more|remember|forget|from now on|whenever|every ?time|when(ever)? you|when it|if you|if it|until|today|tonight|tomorrow|for now|for the rest|for this|while you|later|after (that|you|this)|once you|next time|prefer|i like|i love|i hate|fav(ou?rite)?|call me|rule|make sure|keep|avoid|careful|instead|is mine|my (house|base|farm|chest|stuff|build|area|land|plot|home)|belongs|only use|don't use|use only|stay (away|out|in|near)|leave .{1,20} alone|be quiet|less|more often|too (much|many|often)|again|was wrong|you can now|you'?re allowed|it'?s (fine|ok|okay) to|ok(ay)? to|no longer|anymore|any more|cancel that|never ?mind|nvm|scratch that|talk more|more now|no need)\b/i;

export const MEMORY_SYSTEM = `You maintain the long-term memory of Companion, a computer-controlled player on a Minecraft server. Read one chat message and decide what, if anything, to remember.

Kinds:
- rule: how the bot must or must not act ("never dig straight down", "don't take from my chest", "stop spamming chat", "only use stone tools today").
- preference: what a player likes or wants ("i like spruce", "call me rainbow").
- fact: something true about the world or players worth knowing later ("my house is the one by the lake", "the nether portal is at spawn").
- goal: something to do later or whenever something happens ("when it gets dark place torches around the farm", "later build me a pool", "if you find diamonds bring them to me", "every morning feed the cows"). Give it a trigger: idle (whenever you have nothing to do), night, morning, player_join (value = player), gain_item (value = item id, e.g. diamond), low_health, low_food. recurring = true if it should happen every time.

Scope: global (applies with everyone), player (about the speaker or a named player), task (only for the task the bot is doing right now), area (only around where the speaker is; give area_radius).
Duration: permanent unless the message limits it: "for now"/"this time"/"for this" -> scope task and duration task, "today"/"tonight" -> today, "for 10 minutes" -> minutes:10, "for a while" -> hours:2.

Constraint (rules only): if the rule limits HOW the bot digs, walks, breaks or places, also give a machine-checkable constraint so it gets enforced:
- no_dig_down: never dig the block it stands on ("never dig straight down").
- no_break_area: don't break anything near here ("don't mine around my house", "leave this area alone"); use scope area with area_radius.
- avoid_area: don't walk into this area ("stay out of my base"); scope area with area_radius.
- no_break_blocks: never break these block types (blocks: ids, e.g. ["torch","wall_torch"], ["farmland","wheat"]).
- no_place_area: don't place blocks here; scope area.
Otherwise constraint type "none".

Ops: add a new memory; update an existing one (give its id) when the message changes it; forget (id) when a player cancels it ("you can dig down again", "forget that"); done (id) when a goal was completed or no longer needed.
Write each text as a short instruction or fact in the bot's terms, with the reason if given ("Never dig straight down (lava risk); dig a staircase instead").
Most messages need nothing: greetings, jokes, plain requests ("get me 10 logs") -> ops: []. A one-off request is not a goal unless it says later/when/whenever/every/if.
wants_action = true if the message also asks the bot to do something right now (besides remembering).
Reply with JSON only: {"wants_action": bool, "ops": [...]}.`;

/** Whether a message might contain something to remember (no model call otherwise). */
export function worthChecking(text) {
    return MEMORY_CUES.test(String(text || ''));
}

export function memoryPrompt({ speaker, message, related, task, pos, overheard = false }) {
    const lines = [];
    if (related.length) lines.push(`Existing memories that may relate:\n${related.map(x => `- [${x.kind}] ${MemoryStore.describe(x)}`).join('\n')}`);
    else lines.push('Existing memories that may relate: none');
    lines.push(`Bot's current task: ${task || 'none'}`);
    if (pos) lines.push(`Speaker's position: ${Math.round(pos.x)} ${Math.round(pos.y)} ${Math.round(pos.z)}`);
    lines.push(`Message from ${speaker}: "${message}"`);
    if (overheard) lines.push('(This message was said in public chat, not to the bot. Only remember facts or preferences worth knowing later; most such messages need nothing.)');
    return lines.join('\n');
}

/**
 * Reads a message and applies memory ops to the store.
 * @returns {Promise<{changes: string[], wantsAction: boolean|null}>} changes = human-readable lines, for logs and chat.
 */
export async function extractMemories(router, store, { speaker, message, task = null, taskId = null, pos = null, overheard = false }) {
    const related = store.relevantMemories(message, { player: speaker, pos, k: 6 });
    let res;
    try {
        res = await router.complete('memory', { system: MEMORY_SYSTEM, turns: [{ role: 'user', content: memoryPrompt({ speaker, message, related, task, pos, overheard }) }],
            maxTokens: 400, temperature: 0, schema: MEMORY_OPS });
    } catch (err) {
        console.warn('[memory] extraction failed, using simple patterns:', err.message);
        const notes = extractNotes(message);
        for (const n of notes) store.addMemory({ kind: 'preference', text: n, about: speaker, scope: 'player', by: speaker });
        return { changes: notes.map(n => `remembered: ${n}`), wantsAction: null };
    }
    const v = res.json;
    if (!v || !Array.isArray(v.ops)) return { changes: [], wantsAction: null };
    // chat between players, not said to the bot: only facts and preferences, never orders for the bot
    if (overheard) v.ops = v.ops.filter(op => op.op === 'add' && (op.kind === 'fact' || op.kind === 'preference'));
    return { changes: applyOps(store, v.ops, { speaker, taskId, pos }), wantsAction: typeof v.wants_action === 'boolean' ? v.wants_action : null };
}

/** Applies ops to the store. Exported for tests. */
export function applyOps(store, ops, { speaker, taskId = null, pos = null }) {
    const changes = [];
    for (const op of ops.slice(0, 6)) {
        const kind = op.kind || 'fact';
        if (op.op === 'add' && op.text) {
            const about = op.about || (op.scope === 'player' || kind === 'preference' ? speaker : null);
            const area = op.scope === 'area' && pos ? { x: pos.x, y: pos.y, z: pos.z, r: op.area_radius || 24 } : null;
            const r = store.addMemory({ kind, text: op.text, scope: op.scope === 'area' && !area ? 'global' : op.scope, about, area, topics: op.topics,
                duration: op.scope === 'task' && !op.duration ? 'task' : op.duration, trigger: op.trigger, recurring: op.recurring, by: speaker, taskId,
                constraint: kind === 'rule' && op.constraint && op.constraint.type !== 'none' ? op.constraint : null });
            if (r.id) changes.push(`${r.added ? 'remembered' : 'updated'} ${kind} #${r.id}: ${op.text}`);
        } else if (op.op === 'update' && op.id && store.getMemory(op.id)) {
            store.updateMemory(op.id, { text: op.text, duration: op.duration, trigger: op.trigger, recurring: op.recurring, taskId });
            changes.push(`updated #${op.id}: ${op.text || store.getMemory(op.id).text}`);
        } else if ((op.op === 'forget' || op.op === 'done') && op.id && store.getMemory(op.id)) {
            const text = store.getMemory(op.id).text;
            if (store.endMemory(op.id, op.op === 'done' ? 'done' : 'forgotten')) changes.push(`${op.op === 'done' ? 'finished' : 'forgot'} #${op.id}: ${text}`);
        }
    }
    return changes;
}
