// JSON schemas for Claude's structured outputs (Agent SDK outputFormat). The SDK validates replies against them
// and re-prompts on a mismatch, so callers get parsed objects instead of hand-repairing JSON text.
const obj = (properties, required = Object.keys(properties)) => ({ type: 'object', properties, required });
const str = (description) => ({ type: 'string', ...(description ? { description } : {}) });
const anyObject = (description) => ({ type: 'object', additionalProperties: true, ...(description ? { description } : {}) });

export const NEW_SKILL = obj({
    name: str('snake_case name'),
    description: str('general, reusable description'),
    params: anyObject('param values for this request'),
    param_schema: anyObject('JSON schema of the params'),
    success_check: { anyOf: [anyObject('success check'), { type: 'null' }] },
}, ['description']);

export const PLAN = obj({
    say: str('short casual chat line acknowledging the task, under 120 chars'),
    steps: {
        type: 'array',
        items: obj({
            skill: str('skill name from the index (omit when new_skill is given)'),
            params: anyObject('params for the skill'),
            new_skill: NEW_SKILL,
            why: str('a few words'),
        }, ['why']),
    },
    impossible: { anyOf: [str('why it cannot be done'), { type: 'null' }] },
    question: { anyOf: [str('one short question to the player, when a wrong guess would waste real work or be hard to undo'), { type: 'null' }] },
}, ['say', 'steps', 'impossible']);

/** What to do with one message: see chat/front_desk.js. */
export const DESK = obj({
    say: str('what you say in chat now. Empty only when then is "answer" or "web" and a word in advance would add nothing'),
    then: { type: 'string', enum: ['nothing', 'task', 'ask', 'answer', 'web'] },
    task: str('then=task: the request as one complete instruction, with "it", "that one" and "again" filled in from the conversation'),
    now: { type: 'object', description: 'then=task, only when the whole request is ONE of the small actions listed: {"skill": name, "params": {...}}' },
    about: { type: 'string', enum: ['how_you_work', 'the_past', 'minecraft', 'other'], description: 'then=answer: what the longer answer is about' },
    question: str('then=answer or web: the question, complete by itself. For web: general, with no player names, coordinates or anything private'),
    keep: str('a rule, wish or fact in this message worth keeping, as one short sentence. Leave out when there is none'),
}, ['say', 'then']);

export const ANSWER = obj({
    say: str('the answer, as chat text'),
    look: obj({ in: { type: 'string', enum: ['diary', 'notes', 'web'] }, for: str('what to look for, in words') }, ['in', 'for']),
}, ['say']);

export const VERDICT = obj({
    done: { type: 'boolean', description: 'true only if the evidence shows that everything asked for happened' },
    missing: str('what is not done or not shown, in a few words. Empty when done'),
    say: str('one short chat line that tells the player truthfully what came of it'),
}, ['done', 'say']);

export const CRITIQUE = obj({ success: { type: 'boolean' }, critique: str('one or two sentences') });

export const SKILL_CODE = obj({
    meta: anyObject('skill metadata: name, description, params (JSON schema), examples, effects, success_check, preconditions, stationary, timeout_s, calls'),
    code: str('the JavaScript function body only, no fences'),
});

export const DESIGN = obj({
    template: { anyOf: [str('template name to reuse'), { type: 'null' }] },
    name: str('short name for the building'),
    palette: anyObject('palette overrides when reusing a template'),
    blueprint: { anyOf: [anyObject('a full blueprint {name, palette, parts}'), { type: 'null' }] },
}, ['name']);

export const SAME = obj({ same: { type: 'boolean' } });

export const INTENT = obj({ intent: { type: 'string', enum: ['CHAT', 'TASK', 'QUESTION'] } });

export const QUEUE_DECISION = obj({
    action: { type: 'string', enum: ['now', 'next', 'later', 'amend', 'ignore'] },
    request: str('amend only: the full updated goal of the current task'),
    drop: { type: 'array', items: { type: 'integer' }, description: 'numbers of waiting tasks the new request replaces' },
    say: str('short casual chat line to the player, under 80 chars'),
}, ['action']);

export const MEMORY_OPS = obj({
    wants_action: { type: 'boolean', description: 'true if the message also asks the bot to do something now' },
    ops: {
        type: 'array',
        items: obj({
            op: { type: 'string', enum: ['add', 'update', 'forget', 'done'] },
            id: { type: 'integer', description: 'existing memory id for update/forget/done' },
            kind: { type: 'string', enum: ['rule', 'preference', 'fact', 'goal'] },
            text: str('the memory, short, written as an instruction or fact the bot can follow later'),
            scope: { type: 'string', enum: ['global', 'player', 'task', 'area'] },
            about: str('player name the memory is about, or empty'),
            topics: { type: 'array', items: { type: 'string' } },
            duration: str('permanent | task | session | today | minutes:N | hours:N | days:N'),
            area_radius: { type: 'integer', description: 'for scope area: radius in blocks around the speaker' },
            trigger: obj({ type: { type: 'string', enum: ['idle', 'night', 'morning', 'player_join', 'gain_item', 'low_health', 'low_food'] }, value: str('item id or player name, if any') }, ['type']),
            recurring: { type: 'boolean' },
            constraint: obj({
                type: { type: 'string', enum: ['none', 'no_dig_down', 'no_break_area', 'avoid_area', 'no_break_blocks', 'no_place_area'] },
                blocks: { type: 'array', items: { type: 'string' }, description: 'block ids for no_break_blocks' },
            }, ['type']),
        }, ['op']),
    },
}, ['ops']);

export const KNOWLEDGE_NOTES = obj({
    notes: {
        type: 'array',
        description: '6-14 notes, one fact-dense topic each',
        items: obj({
            title: str('short title, e.g. "Iron ore: where to find it"'),
            text: str('2-6 sentences of exact, checked facts: item ids, recipes, counts, y-levels, numbers, and the practical strategy'),
            tags: { type: 'array', items: { type: 'string' }, description: 'item ids and keywords' },
        }),
    },
});

export const CURRICULUM = obj({
    skills: {
        type: 'array',
        items: obj({
            name: str('snake_case skill name'),
            description: str('what the skill does, general and reusable'),
            params: { type: 'object', description: 'param values for the practice run' },
            give: { type: 'array', items: { type: 'string' }, description: 'items to give the bot before practice, like "oak_log 8" (empty if it should gather everything itself)' },
            success_check: { type: 'object', description: 'a check in the check DSL, or {} if none' },
            why: str('why this skill is useful, one sentence'),
        }, ['name', 'description', 'params', 'give', 'why']),
    },
});
