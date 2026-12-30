// Deterministic "obtain N of item X": works out the whole chain from game data (recipes, smelting, which blocks
// drop what, which tool a block needs) and the current inventory, recursively adding prerequisites:
// stone pickaxe -> cobblestone needs a wooden pickaxe -> planks + sticks + a crafting table -> logs.
// No LLM involved, so it is fast, free and doesn't make planning mistakes.
import minecraftData from 'minecraft-data';

const TIERS = ['wooden', 'stone', 'iron', 'golden', 'diamond', 'netherite'];
const tierOf = (tool) => { const t = TIERS.indexOf(String(tool).split('_')[0]); return t < 0 ? 99 : t; };
const MAX_DEPTH = 14;
// blocks whose own block is the natural source (mining them yields themselves)
const NATURAL_SELF = /(_log|_stem|^wheat$|^carrots$|^potatoes$|^beetroots$|^sweet_berry_bush$|^dirt$|^sand$|^red_sand$|^gravel$|^cobblestone$|^clay$|^snow_block$|^cobbled_deepslate$|^netherrack$|^soul_sand$|^pumpkin$|^melon$|^cactus$|^sugar_cane$|^bamboo$|^kelp$)/;
// never try to "collect" these as sources (would wreck builds or are unobtainable)
const BAD_SOURCES = /(^bedrock$|_planks$|_slab$|_stairs$|_wall$|_fence|_door$|^chest$|^barrel$|^crafting_table$|^furnace$|infested_|^spawner$|_shulker_box$|^budding_)/;
const PREFERRED_SOURCE = { cobblestone: 'stone', raw_iron: 'iron_ore', raw_gold: 'gold_ore', raw_copper: 'copper_ore', coal: 'coal_ore',
    diamond: 'diamond_ore', redstone: 'redstone_ore', lapis_lazuli: 'lapis_ore', emerald: 'emerald_ore', flint: 'gravel', clay_ball: 'clay',
    stick: null, string: null, wheat_seeds: 'short_grass',
    // crops: minecraft-data lists no drops for them (loot tables), so they are mapped by hand
    wheat: 'wheat', carrot: 'carrots', potato: 'potatoes', beetroot: 'beetroots', sweet_berries: 'sweet_berry_bush' };
const SMELT = { iron_ingot: 'raw_iron', gold_ingot: 'raw_gold', copper_ingot: 'raw_copper', glass: 'sand', stone: 'cobblestone', smooth_stone: 'stone',
    charcoal: 'oak_log', brick: 'clay_ball', baked_potato: 'potato', cooked_beef: 'beef', cooked_porkchop: 'porkchop', cooked_chicken: 'chicken',
    cooked_mutton: 'mutton', cooked_cod: 'cod', cooked_salmon: 'salmon', dried_kelp: 'kelp', deepslate: 'cobbled_deepslate' };

/** Game data adapter over minecraft-data (or a fake one in tests). */
export function gameData(version) {
    const md = minecraftData(version);
    const name = (id) => md.items[id]?.name ?? null;
    const cache = new Map();
    return {
        recipes(item) {
            if (cache.has(item)) return cache.get(item);
            const id = md.itemsByName[item]?.id;
            const out = [];
            for (const r of (id != null && md.recipes[id]) || []) {
                const ingredients = {};
                const cells = r.ingredients ?? r.inShape?.flat() ?? [];
                for (const c of cells) {
                    const cid = typeof c === 'object' && c !== null ? c.id : c;
                    const n = cid == null ? null : name(cid);
                    if (n) ingredients[n] = (ingredients[n] || 0) + 1;
                }
                const needsTable = r.inShape ? (r.inShape.length > 2 || r.inShape.some(row => row.length > 2)) : cells.length > 4;
                if (Object.keys(ingredients).length) out.push({ ingredients, count: r.result?.count ?? 1, needsTable });
            }
            cache.set(item, out);
            return out;
        },
        sources(item) {
            const id = md.itemsByName[item]?.id;
            if (id == null) return [];
            return md.blocksArray.filter(b => b.drops?.some(d => (typeof d === 'object' ? d.drop?.id ?? d.id : d) === id)).map(b => b.name);
        },
        harvestTools(block) {
            const ht = md.blocksByName[block]?.harvestTools;
            return ht ? Object.keys(ht).map(id => name(Number(id))).filter(Boolean) : [];
        },
        smeltInput(item) { return SMELT[item] ?? null; },
        isItem(item) { return md.itemsByName[item] != null; },
    };
}

/**
 * Plans how to get `count` of `item`.
 * @param {object} opts {inventory: {name: n}, data: gameData(), nearby: Set of block names, tableNearby, furnaceNearby}
 * @returns {{ok, steps: [{op:'collect'|'craft'|'smelt', ...}], error?, missing?}}
 */
export function planObtain(item, count, { inventory = {}, data, nearby = new Set(), tableNearby = false, furnaceNearby = false } = {}) {
    const inv = { ...inventory };
    const steps = [];
    const stack = [];
    const have = (k) => inv[k] || 0;
    const add = (k, n) => { inv[k] = have(k) + n; };
    const take = (k, n) => { inv[k] = have(k) - n; };
    let table = tableNearby, furnace = furnaceNearby;

    const fail = (msg) => { const e = new Error(msg); e.obtain = true; throw e; };

    // a block's harvest-tool list already holds every tool that works on it
    const hasTool = (tools) => !tools.length || tools.some(t => have(t) > 0);

    function ensureTool(tools, depth) {
        if (hasTool(tools)) return;
        const cheapest = [...tools].sort((a, b) => tierOf(a) - tierOf(b))[0];
        need(cheapest, 1, depth + 1);
        add(cheapest, 1); // tools are kept, not used up
    }

    function ensureStation(kind, depth) {
        if (kind === 'table' && !table) {
            if (have('crafting_table') < 1) need('crafting_table', 1, depth + 1);
            table = true; // placed once, reused (Mindcraft picks it back up afterwards)
        }
        if (kind === 'furnace' && !furnace) {
            if (have('furnace') < 1) need('furnace', 1, depth + 1);
            furnace = true;
        }
    }

    function scoreRecipe(r) {
        // prefer recipes whose ingredients we hold, then ones made of things around us, then common materials
        let s = 0;
        for (const [k, n] of Object.entries(r.ingredients)) {
            if (have(k) >= n) s += 10;
            else if (have(k) > 0) s += 4;
            const wood = k.replace(/_planks$|_log$/, '');
            if (nearby.has(k) || nearby.has(`${wood}_log`) || data.sources(k).some(b => nearby.has(b))) s += 3;
            if (data.smeltInput(k)) s -= 2; // smelting needs a furnace and fuel
            if (/^oak_|^cobblestone$|^stick$/.test(k)) s += 1;
        }
        return s;
    }

    function bestSource(it) {
        const pref = PREFERRED_SOURCE[it];
        if (pref === null) return null;
        let srcs = data.sources(it).filter(b => !BAD_SOURCES.test(b));
        if (pref && !srcs.length) return pref;
        if (!srcs.length) return null;
        if (srcs.length === 1 && srcs[0] === it && !NATURAL_SELF.test(it)) return null; // e.g. planks drop planks: craft instead
        if (pref && srcs.includes(pref)) return pref;
        const near = srcs.filter(b => nearby.has(b));
        const pool = near.length ? near : srcs;
        // fewest tool requirements first, then the item's own block, then shortest name (plain variants)
        return pool.sort((a, b) => data.harvestTools(a).length - data.harvestTools(b).length || (b === it) - (a === it) || a.length - b.length)[0];
    }

    function need(it, n, depth = 0) {
        if (n <= 0) return;
        if (depth > MAX_DEPTH) fail(`the chain for ${it} is too deep`);
        if (have(it) >= n) { take(it, n); return; }
        const short = n - have(it);
        const held = have(it);
        take(it, held);
        if (stack.includes(it)) fail(`circular recipe for ${it}`);
        stack.push(it);
        try {
            const recipes = data.recipes(it);
            const ready = recipes.find(r => Object.entries(r.ingredients).every(([k, c]) => have(k) >= c * Math.ceil(short / r.count)));
            const smeltIn = data.smeltInput(it);
            const source = bestSource(it);
            // strategies in order of preference; a failing one is rolled back and the next is tried
            const options = [];
            if (ready) options.push(() => craft(it, short, ready, depth));
            if (smeltIn) options.push(() => smelt(it, short, smeltIn, depth));
            if (source && (!recipes.length || source !== it || NATURAL_SELF.test(it))) options.push(() => collect(it, short, source, depth));
            for (const r of [...recipes].sort((a, b) => scoreRecipe(b) - scoreRecipe(a))) if (r !== ready) options.push(() => craft(it, short, r, depth));
            let lastErr = null;
            for (const opt of options) {
                const snap = { inv: { ...inv }, len: steps.length, table, furnace };
                try { opt(); return; } catch (err) {
                    if (!err.obtain) throw err;
                    lastErr = err;
                    for (const k of Object.keys(inv)) delete inv[k];
                    Object.assign(inv, snap.inv);
                    steps.length = snap.len; table = snap.table; furnace = snap.furnace;
                }
            }
            fail(lastErr?.message || `I don't know how to get ${it.replace(/_/g, ' ')} (no recipe, no block drops it)`);
        } finally { stack.pop(); }
    }

    function collect(it, n, block, depth) {
        ensureTool(data.harvestTools(block), depth);
        steps.push({ op: 'collect', block, item: it, num: n });
        add(it, n); take(it, n);
    }

    function craft(it, n, recipe, depth) {
        const times = Math.ceil(n / recipe.count);
        for (const [k, c] of Object.entries(recipe.ingredients)) need(k, c * times, depth + 1);
        if (recipe.needsTable) ensureStation('table', depth);
        steps.push({ op: 'craft', item: it, num: times, yields: times * recipe.count, ...(recipe.needsTable ? { table: true } : {}) });
        add(it, times * recipe.count); take(it, n);
    }

    function smelt(it, n, input, depth) {
        need(input, n, depth + 1);
        // fuel: coal if we have it, otherwise planks (1.5 items each)
        if (have('coal') >= Math.ceil(n / 8)) take('coal', Math.ceil(n / 8));
        else if (have('charcoal') >= Math.ceil(n / 8)) take('charcoal', Math.ceil(n / 8));
        else {
            const plank = Object.keys(inv).find(k => /_planks$/.test(k) && have(k) > 0) || 'oak_planks';
            need(plank, Math.ceil(n / 1.5), depth + 1);
        }
        ensureStation('furnace', depth);
        steps.push({ op: 'smelt', item: input, product: it, num: n });
        add(it, n); take(it, n);
    }

    try {
        if (!data.isItem(item)) return { ok: false, steps: [], error: `"${item}" is not a Minecraft item` };
        need(item, count, 0);
        return { ok: true, steps: mergeSteps(steps) };
    } catch (err) {
        if (!err.obtain) throw err;
        return { ok: false, steps: mergeSteps(steps), error: err.message };
    }
}

/** Merges consecutive identical steps (e.g. two "collect oak_log" in a row). */
export function mergeSteps(steps) {
    const out = [];
    for (const s of steps) {
        const last = out[out.length - 1];
        if (last && last.op === s.op && last.item === s.item && last.block === s.block) { last.num += s.num; if (s.yields) last.yields = (last.yields || 0) + s.yields; }
        else out.push({ ...s });
    }
    return out;
}

/** One-line summary for chat: "logs -> planks -> crafting table -> wooden pickaxe". */
export function describeSteps(steps) {
    return steps.map(s => (s.op === 'collect' ? s.block : s.op === 'smelt' ? s.product : s.item).replace(/_/g, ' '))
        .filter((v, i, a) => a.indexOf(v) === i).join(' → ');
}

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

/**
 * Gets `count` of `item` in the world. Re-plans from the real inventory after every step, because collecting can
 * yield something different (a birch log instead of oak, extra saplings) and crafting can silently fail.
 * Throws an Error whose message starts with a failure code the executor understands (see failures.js).
 * @param {object} env {bot, skills, world, data, log, interrupted: () => bool, maxSteps}
 */
export async function obtain(item, count, { bot, skills, world, data, log = () => {}, interrupted = () => false, maxSteps = 40 }) {
    const counts = () => world.getInventoryCounts(bot);
    const nearbyTypes = () => new Set(world.getNearbyBlockTypes(bot, 32));
    const near = (name) => !!world.getNearestBlock(bot, name, 4.5);
    let lastKey = null, repeats = 0, firstSummary = null, placedTable = null;
    // one table for the whole chain, placed as its own step: craftRecipe's place-and-craft-at-once lost crafts
    const ensureTable = async () => {
        if (world.getNearestBlock(bot, 'crafting_table', 16) || !(counts().crafting_table > 0)) return;
        const pos = world.getNearestFreeSpace(bot, 1, 6);
        if (!pos) return;
        await skills.placeBlock(bot, 'crafting_table', pos.x, pos.y, pos.z);
        await sleep(750);
        if (world.getNearestBlock(bot, 'crafting_table', 16)) { placedTable = pos; log('Placed a crafting table.'); }
    };
    try {
    for (let i = 0; i < maxSteps; i++) {
        if (interrupted()) return { ok: false, interrupted: true };
        const inv = counts();
        if ((inv[item] || 0) >= count) return { ok: true, summary: firstSummary };
        const plan = planObtain(item, count, { inventory: inv, data, nearby: nearbyTypes(), tableNearby: near('crafting_table'), furnaceNearby: near('furnace') });
        if (!plan.ok) throw new Error(`CANNOT_OBTAIN: ${plan.error}`);
        if (!plan.steps.length) return { ok: true, summary: firstSummary };
        if (!firstSummary) { firstSummary = describeSteps(plan.steps); log(`Plan: ${firstSummary}`); }
        const step = plan.steps[0];
        const key = JSON.stringify(step);
        repeats = key === lastKey ? repeats + 1 : 0;
        lastKey = key;
        if (repeats >= 2) throw new Error(`NO_PROGRESS: ${step.op} ${step.block || step.item} made no progress three times`);
        const before = counts();
        const target = step.op === 'smelt' ? step.product : step.item;
        let ok;
        if (step.op === 'collect') ok = await skills.collectBlock(bot, step.block, step.num);
        else if (step.op === 'craft') {
            if (step.table) await ensureTable();
            ok = await skills.craftRecipe(bot, step.item, step.num);
            // the server can lag behind: give the inventory a moment before calling it a failure
            for (let w = 0; w < 4 && (counts()[target] || 0) <= (before[target] || 0); w++) await sleep(500);
            if ((counts()[target] || 0) <= (before[target] || 0)) {
                log(`Crafting ${step.item} produced nothing, moving next to the table and trying again.`);
                const table = world.getNearestBlock(bot, 'crafting_table', 16);
                if (table) await skills.goToPosition(bot, table.position.x, table.position.y, table.position.z, 1.5);
                ok = await skills.craftRecipe(bot, step.item, step.num);
                await sleep(1000);
                if ((counts()[target] || 0) <= (before[target] || 0)) {
                    if (table) { log('Picking up the table and placing a fresh one.'); await skills.collectBlock(bot, 'crafting_table', 1); }
                    ok = await skills.craftRecipe(bot, step.item, step.num);
                    await sleep(1000);
                }
                if ((counts()[target] || 0) <= (before[target] || 0)) throw new Error(`CRAFT_NO_RESULT: crafting ${step.item} produced nothing`);
            }
        } else if (step.op === 'smelt') ok = await skills.smeltItem(bot, step.item, step.num);
        if (interrupted()) return { ok: false, interrupted: true };
        const after = counts();
        const progressed = Object.keys(after).some(k => (after[k] || 0) > (before[k] || 0));
        if (!progressed && ok === false) {
            const out = String(bot.output || '').split('\n').slice(-4).join(' ');
            throw new Error(`${step.op.toUpperCase()}_FAILED: ${step.op} ${step.block || step.item} failed. ${out}`);
        }
    }
    const have = counts()[item] || 0;
    if (have >= count) return { ok: true, summary: firstSummary };
    throw new Error(`NO_PROGRESS: ran out of steps with ${have}/${count} ${item}`);
    } finally {
        // take our table back (unless the player asked for the table itself, or we were told to stop)
        if (placedTable && item !== 'crafting_table' && !interrupted()) {
            try { await skills.collectBlock(bot, 'crafting_table', 1); } catch { /* leave it */ }
        }
    }
}
