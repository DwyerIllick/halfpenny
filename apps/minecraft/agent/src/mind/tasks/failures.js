// Typed failure codes for skill steps, and fixed recoveries for each. Most failures in Minecraft are boring and
// have a standard fix (no trees here -> walk somewhere else; no pickaxe -> make one; inventory full -> drop junk).
// Doing those without the LLM is faster, free and more reliable than asking the planner to re-plan.
//
// A recovery is a list of ordinary skill steps run before the failed step is tried again.

export const CODES = ['NO_BLOCK_NEARBY', 'MISSING_TOOL', 'MISSING_ITEMS', 'INVENTORY_FULL', 'CRAFT_NO_RESULT', 'NO_PATH',
    'BAD_TERRAIN', 'CANNOT_OBTAIN', 'NO_PROGRESS', 'TIMEOUT', 'UNKNOWN'];

const RULES = [
    // codes thrown by our own skills come first, verbatim
    [/\b(CANNOT_OBTAIN|CRAFT_NO_RESULT|NO_PROGRESS)\b/, (m) => m[1]],
    [/inventory full|no place to deposit|inventory is full/i, 'INVENTORY_FULL'],
    [/don't have (the )?right tools?|cannot break .* with current tools|requires? a (wooden|stone|iron|diamond)?_?pickaxe/i, 'MISSING_TOOL'],
    [/could not find any (source )?[a-z_]+( in \d+ blocks)?|no (more )?[a-z_]+ nearby( to collect)?|no [a-z_ ]+ found nearby/i, 'NO_BLOCK_NEARBY'],
    [/do not have the resources to craft|not enough [a-z_]+ to|don't have any [a-z_]+ to place|requires: |missing ingredients|no [a-z_]+ to (plant|place|smelt)/i, 'MISSING_ITEMS'],
    [/you now have undefined|produced nothing|gained 0 [a-z_]+ .*craft/i, 'CRAFT_NO_RESULT'],
    [/cannot place|nothing to place on|move to open ground|standing in water|block in the way|could not place/i, 'BAD_TERRAIN'],
    [/path not found|no path|could not get (to|within)|no way (up|there|that far)|stuck|could not reach/i, 'NO_PATH'],
    [/timed? ?out|took too long/i, 'TIMEOUT'],
];

/** Picks a failure code from a step result's error and the skill's output log. */
export function classify(result) {
    const text = `${result?.error || ''}\n${String(result?.output || '').split('\n').slice(-6).join('\n')}`;
    for (const [re, code] of RULES) {
        const m = text.match(re);
        if (m) return typeof code === 'function' ? code(m) : code;
    }
    return 'UNKNOWN';
}

// junk the bot may drop to make room, most expendable first
const JUNK = ['dirt', 'cobblestone', 'gravel', 'sand', 'netherrack', 'cobbled_deepslate', 'andesite', 'diorite', 'granite', 'tuff',
    'rotten_flesh', 'wheat_seeds', 'oak_sapling', 'birch_sapling', 'spruce_sapling', 'flint', 'poisonous_potato'];

/** The block or item a step was working on, from its params. */
function target(step) {
    const p = step.params || {};
    return p.type || p.item || p.recipe_name || p.item_name || p.block || null;
}

/**
 * Recovery policies: code -> {max attempts per step, steps(ctx) -> skill steps to run before retrying, or null to give up}.
 * ctx = {step, result, inventory: {name: n}, blockTool(block) -> tool name or null}
 */
export const RECOVERIES = {
    NO_BLOCK_NEARBY: { max: 2, steps: ({ attempt }) => [{ skill: 'move_away', params: { distance: attempt === 0 ? 32 : 64 }, why: 'look somewhere else' }] },
    MISSING_TOOL: {
        max: 1,
        steps: ({ step, blockTool }) => {
            const tool = blockTool(target(step)) || 'wooden_pickaxe';
            return [{ skill: 'obtain_item', params: { item: tool, count: 1 }, why: `need a ${tool}` }];
        },
    },
    MISSING_ITEMS: {
        max: 1,
        steps: ({ step }) => {
            const t = target(step);
            if (!t || step.skill === 'obtain_item') return null;
            // crafting/smelting/placing something we lack: let the resolver get the whole thing instead of retrying
            if (step.skill === 'craft_recipe') return { replace: { skill: 'obtain_item', params: { item: t, count: Math.max(1, step.params?.num || 1) }, why: 'get it with its ingredients' } };
            return [{ skill: 'obtain_item', params: { item: t, count: Math.max(1, step.params?.num || 1) }, why: `need ${t}` }];
        },
    },
    INVENTORY_FULL: {
        max: 1,
        steps: ({ inventory, step }) => {
            const keep = target(step);
            const items = {};
            for (const j of JUNK) if (inventory[j] && j !== keep) items[j] = inventory[j];
            // walk off afterwards so the dropped junk isn't picked straight back up
            return Object.keys(items).length ? [{ skill: 'discard', params: { items }, why: 'make room' }, { skill: 'move_away', params: { distance: 10 }, why: 'leave the junk behind' }] : null;
        },
    },
    CRAFT_NO_RESULT: { max: 1, steps: () => [{ skill: 'move_away', params: { distance: 3 }, why: 'reset position before crafting again' }] },
    NO_PATH: { max: 1, steps: () => [{ skill: 'move_away', params: { distance: 8 }, why: 'try from another spot' }] },
    BAD_TERRAIN: { max: 1, steps: () => [{ skill: 'move_away', params: { distance: 6 }, why: 'find open ground' }] },
};

/**
 * Decides what to do about a failed step. Returns null (no fixed recovery: re-plan) or
 * {code, steps: [...]} to run before retrying, or {code, replace: step} to run instead.
 * Counts attempts on step._recoveries so a recovery can't loop.
 */
export function recoveryFor(step, result, { inventory = {}, blockTool = () => null } = {}) {
    const code = classify(result);
    const policy = RECOVERIES[code];
    if (!policy) return { code, steps: null };
    step._recoveries = step._recoveries || {};
    const attempt = step._recoveries[code] || 0;
    if (attempt >= policy.max) return { code, steps: null };
    const out = policy.steps({ step, result, inventory, blockTool, attempt });
    if (!out) return { code, steps: null };
    step._recoveries[code] = attempt + 1;
    return Array.isArray(out) ? { code, steps: out } : { code, replace: out.replace };
}
