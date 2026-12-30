// Seeds the library with Mindcraft's commands as builtin skills (so nothing is lost), plus the companion's own
// builtins. Existing skill files are kept as they are (their stats survive restarts); only missing ones are added.
import '../../body/commands/index.js'; // must load before actions.js (circular import)
import { actionsList } from '../../body/commands/actions.js';
import { commandParamToSchema, normalizeMeta } from './schema.js';

// meta and chat commands that are not world skills, or that the skill system replaces
const SKIP = new Set(['!newAction', '!stop', '!stfu', '!restart', '!clearChat', '!setMode', '!goal', '!endGoal',
    '!messageBot', '!setTimer']);

const INCLUDED = { author: 'Mindcraft and Halfpenny', origin: 'Included with the app' };

export const snake = (s) => s.replace(/^!/, '').replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();

// hand-written success checks and extras for the core commands
const EXTRAS = {
    '!collectBlocks': {
        success_check: { inventory_gain_from_block: { block: '${type}', min: '${num}' } },
        examples: ['collect 16 oak logs', 'mine 10 stone', 'get some dirt', 'dig 5 sand', 'chop wood'],
        effects: 'Inventory gains the drops of <num> <type> blocks.', timeout_s: 600,
    },
    '!craftRecipe': {
        success_check: { inventory_delta: { item: '${recipe_name}', min: '${num}' } },
        examples: ['craft a crafting table', 'make 4 sticks', 'craft a wooden pickaxe', 'make oak planks'],
        preconditions: [{ note: 'needs the ingredients; most recipes need a crafting table nearby or in inventory' }],
        effects: 'Inventory gains the crafted item.', stationary: true, timeout_s: 120,
    },
    '!smeltItem': {
        success_check: null, // smelting also uses up the input, so 'inventory went up' is not a usable check
        examples: ['smelt 8 raw iron', 'cook the beef', 'smelt sand into glass'],
        preconditions: [{ note: 'needs a furnace (placed or in inventory), fuel and the items' }],
        effects: 'Inventory gains the smelted items.', stationary: true, timeout_s: 600,
    },
    '!goTo': {
        examples: ['go to Alex', 'walk to the nearest oak log', 'go to 100 64 -20'], timeout_s: 300,
    },
    '!givePlayer': { examples: ['give me 5 bread', 'hand over the iron'], timeout_s: 180 },
    '!equip': { examples: ['hold your sword', 'equip the iron pickaxe'], stationary: true, timeout_s: 30 },
    '!putInChest': { examples: ['put the cobblestone in the chest', 'store your logs'], timeout_s: 180 },
    '!takeFromChest': { examples: ['take bread from the chest'], timeout_s: 180 },
    '!placeHere': { examples: ['place a torch here', 'put a crafting table down'], stationary: true, timeout_s: 60 },
    '!fillBlocks': { examples: ['fill this area with dirt', 'make a 3x3 cobblestone platform at 10 64 10'], timeout_s: 600 },
    '!attack': { examples: ['kill that zombie', 'attack the nearest cow'], timeout_s: 180 },
    '!goToBed': { examples: ['go to sleep', 'sleep in the bed'], timeout_s: 120 },
    '!stay': { examples: ['stay here', 'wait here for a minute'], stationary: true },
    '!digDown': { examples: ['dig down 10 blocks', 'dig straight down'], timeout_s: 300 },
    '!goToSurface': { examples: ['go back up to the surface'], timeout_s: 300 },
    '!consume': { examples: ['eat some bread', 'eat something'], stationary: true, timeout_s: 30 },
    '!discard': { examples: ['drop the dirt', 'throw away the rotten flesh'], stationary: true, timeout_s: 30 },
    '!moveAway': { success_check: { moved: { min: 2 } }, examples: ['move away', 'get out of the way'], timeout_s: 120 },
};

export function commandToMeta(cmd) {
    const props = {};
    const required = [];
    for (const [k, p] of Object.entries(cmd.params || {})) {
        props[k] = commandParamToSchema(p);
        if (p.optional && p.default !== undefined && p.default !== null) props[k].default = p.default;
        if (!p.optional) required.push(k);
    }
    const extra = EXTRAS[cmd.name] || {};
    return normalizeMeta({
        name: snake(cmd.name), version: 1, kind: 'builtin', command: cmd.name,
        description: cmd.description, params: { type: 'object', properties: props, required },
        examples: extra.examples || [], effects: extra.effects || '', preconditions: extra.preconditions || [],
        success_check: extra.success_check ?? null, calls: [cmd.name], stationary: extra.stationary ?? false,
        timeout_s: extra.timeout_s ?? null, status: 'active', created_by: 'seed', ...INCLUDED,
    });
}

// the companion's own builtins: implemented in builtins.js
export const CUSTOM_BUILTINS = [
    {
        name: 'remember_place', impl: 'remember_place',
        description: 'Remember the current position (or the requester\'s) under a name, like "home" or "the mine".',
        params: { type: 'object', properties: {
            place: { type: 'string', description: 'Name of the place.' },
            at_requester: { type: 'boolean', description: 'Save where the requester stands instead of where you stand.', default: true },
        }, required: ['place'] },
        examples: ['remember this place as home', 'this is the mine', 'save this spot as base'], stationary: true, timeout_s: 10,
    },
    {
        name: 'go_to_place', impl: 'go_to_place',
        description: 'Walk to a place you remembered by name.',
        params: { type: 'object', properties: { place: { type: 'string', description: 'Name of a remembered place.' } }, required: ['place'] },
        examples: ['go home', 'go to the mine', 'head back to base'], timeout_s: 600,
    },
    {
        name: 'note_player', impl: 'note_player',
        description: 'Remember a fact or preference about a player, like their favorite block.',
        params: { type: 'object', properties: {
            player: { type: 'string', description: 'Player name.' },
            note: { type: 'string', description: 'The fact to remember.' },
        }, required: ['player', 'note'] },
        examples: ['remember that I like spruce', 'Alex hates creepers, remember that'], stationary: true, timeout_s: 10,
    },
    {
        name: 'obtain_item', impl: 'obtain_item',
        description: 'Get N of any item, working out the whole chain itself: gathers raw materials, makes the tools, crafting table and furnace it needs, crafts and smelts. Use this for any "get/make/craft X" request instead of separate collect/craft steps.',
        params: { type: 'object', properties: {
            item: { type: 'string', description: 'Minecraft item name, e.g. stone_pickaxe, oak_planks, iron_ingot, torch.' },
            count: { type: 'integer', description: 'How many to end up holding.', default: 1 },
        }, required: ['item'] },
        examples: ['make a stone pickaxe', 'get me 16 torches', 'craft a furnace', 'get 10 iron ingots', 'i need a crafting table'],
        success_check: { has_item: { item: '${item}', min: '${count}' } }, timeout_s: 1200,
    },
    {
        name: 'build_blueprint', impl: 'build_blueprint',
        description: 'Design and build a structure (hut, cabin, house, tower, ...) near the requester, gathering missing materials itself (do not add gathering steps). Pass the player\'s own words as description; it picks the site, design and materials.',
        params: { type: 'object', properties: {
            description: { type: 'string', description: 'The player\'s own words for what to build, e.g. "small cozy oak cabin". Do not add your own specs.' },
            template: { type: 'string', description: 'Optional starter template: hut, cabin, two_story, tower, or a saved one.' },
        }, required: ['description'] },
        examples: ['build a small oak hut', 'build me a house', 'make a cabin by the river', 'build a tower'],
        success_check: { blocks_match_blueprint: { min_ratio: 0.9 } }, timeout_s: 3600,
    },
];

const DEFINITION_FIELDS = ['description', 'params', 'examples', 'success_check', 'effects', 'preconditions', 'timeout_s', 'stationary', 'command', 'impl'];
const pick = (o, keys) => Object.fromEntries(keys.filter(k => o[k] !== undefined).map(k => [k, o[k]]));

/** Adds missing builtin skills and refreshes the definitions of existing seeded ones (stats are kept). Returns the names added. */
export function seedLibrary(library) {
    const added = [];
    const upsert = (meta) => {
        const cur = library.get(meta.name)?.meta;
        if (!cur) { library.save(meta); added.push(meta.name); return; }
        if (cur.created_by !== 'seed') return; // a synthesized replacement owns this name now
        const fresh = { ...cur, ...pick(meta, DEFINITION_FIELDS) };
        if (JSON.stringify(pick(cur, DEFINITION_FIELDS)) !== JSON.stringify(pick(fresh, DEFINITION_FIELDS))) library.save(fresh);
    };
    for (const cmd of actionsList) {
        if (SKIP.has(cmd.name) || cmd.operatorOnly) continue;
        upsert(commandToMeta(cmd));
    }
    for (const b of CUSTOM_BUILTINS) upsert(normalizeMeta({ version: 1, kind: 'builtin', status: 'active', created_by: 'seed', calls: [], ...INCLUDED, ...b }));
    return added;
}
