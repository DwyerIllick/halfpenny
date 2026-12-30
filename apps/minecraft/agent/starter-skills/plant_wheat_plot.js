let size = Math.max(3, Math.min(9, Math.floor(params.size || 5)));
if (size % 2 === 0) size += 1;
const half = (size - 1) / 2;
const radius = Math.max(4, Math.min(32, params.search_radius || 16));
const maxTorches = params.torches === undefined ? 4 : Math.max(0, Math.min(8, params.torches));
const placeName = params.place_name || 'wheat_farm';
const minFill = Math.max(0.1, Math.min(1, params.min_fill || 0.7));
const mayGather = params.gather_seeds !== false;
const supplyRadius = Math.max(8, Math.min(64, params.supply_radius || 32));
const hoeName = params.hoe || 'wooden_hoe';
if (!hoeName.endsWith('_hoe')) throw new Error(`"${hoeName}" is not a hoe.`);
const totalCells = size * size - 1;
const fullNeed = Math.ceil(totalCells * minFill);
const minSeeds = Math.min(9, totalCells);

const TILL = new Set(['grass_block', 'dirt', 'coarse_dirt', 'rooted_dirt', 'dirt_path', 'farmland']);
const PLANTS = new Set(['short_grass', 'grass', 'tall_grass', 'fern', 'large_fern', 'bush', 'dead_bush', 'dandelion', 'poppy', 'cornflower', 'azure_bluet', 'oxeye_daisy', 'leaf_litter', 'short_dry_grass', 'tall_dry_grass', 'wildflowers', 'firefly_bush']);
const SEEDY = new Set(['short_grass', 'grass', 'tall_grass', 'fern', 'large_fern']);
const UP = new Vec3(0, 1, 0);
const sides = [[-1, 0], [1, 0], [0, -1], [0, 1]];

const pause = (ms) => skills.wait(bot, ms);
const at = (x, y, z) => bot.blockAt(new Vec3(x, y, z));
const item = (name) => bot.inventory.items().find(i => i.name === name);
const count = (name) => bot.inventory.items().filter(i => i.name === name).reduce((s, i) => s + i.count, 0);
const findHoe = () => bot.inventory.items().find(i => i.name.endsWith('_hoe'));
const isSource = (b) => !!b && b.name === 'water' && b.metadata === 0;
const isSolid = (b) => !!b && b.boundingBox === 'block';
const openAbove = (b) => !!b && (b.name === 'air' || PLANTS.has(b.name));

async function walk(goal, ms = 15000) {
    const old = bot.pathfinder.movements;
    const m = new old.constructor(bot);
    m.canDig = false;
    m.allowParkour = false;
    m.allowSprinting = false;
    m.allow1by1towers = false;
    m.scafoldingBlocks = [];
    m.maxDropDown = 1;
    m.blocksToAvoid.add(bot.registry.blocksByName.water.id);
    bot.pathfinder.setMovements(m);
    let timer;
    try {
        await Promise.race([
            bot.pathfinder.goto(goal),
            new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('walk timeout')), ms); })
        ]);
        return true;
    } catch (e) {
        bot.pathfinder.setGoal(null);
        log(bot, `Walk failed: ${e.message}`);
        return false;
    } finally {
        clearTimeout(timer);
        bot.pathfinder.setMovements(old);
    }
}

async function reach(x, y, z) {
    const eye = bot.entity.position.offset(0, 1.62, 0);
    if (eye.distanceTo(new Vec3(x + 0.5, y + 1, z + 0.5)) > 4) {
        await walk(new goals.GoalNear(x, y + 1, z, 2));
    }
}

async function clearPlant(x, y, z) {
    const b = at(x, y + 1, z);
    if (b && PLANTS.has(b.name)) {
        try { await bot.dig(b, true); } catch (e) { log(bot, `Could not clear ${b.name}: ${e.message}`); }
        await pause(100);
    }
}

// --- site search ---
const origin = bot.entity.position.floored();
const groundY = Math.floor(bot.entity.position.y - 0.5);

// partial: a started plot with room left. finished: a planted plot. fresh: room for a new one.
function findSites() {
    const seeds = count('wheat_seeds');
    const others = Object.values(bot.entities).filter(e => e !== bot.entity && e.type === 'player');
    const found = { partial: null, finished: null, fresh: null };
    const keep = (kind, site) => { if (!found[kind] || site.score > found[kind].score) found[kind] = site; };
    for (let y = groundY - 3; y <= groundY + 3; y++) {
        for (let dx = -radius; dx <= radius; dx++) {
            for (let dz = -radius; dz <= radius; dz++) {
                const cx = origin.x + dx, cz = origin.z + dz;
                const c = at(cx, y, cz);
                if (!c) continue;
                const water = isSource(c);
                if (!water && !(TILL.has(c.name) && item('water_bucket'))) continue;
                if (!openAbove(at(cx, y + 1, cz))) continue;
                if (!isSolid(at(cx, y - 1, cz))) continue;
                if (!sides.every(o => isSolid(at(cx + o[0], y, cz + o[1])))) continue;
                let plantable = 0, grown = 0;
                for (let i = -half; i <= half; i++) {
                    for (let k = -half; k <= half; k++) {
                        if (i === 0 && k === 0) continue;
                        const g = at(cx + i, y, cz + k);
                        const a = at(cx + i, y + 1, cz + k);
                        if (!g || !a) continue;
                        if (a.name === 'wheat' && g.name === 'farmland') grown++;
                        else if (TILL.has(g.name) && openAbove(a)) plantable++;
                    }
                }
                const site = { x: cx, y, z: cz, grown, score: (grown + plantable) * 100 + grown * 10 - Math.hypot(dx, dz) * 3 - Math.abs(y - groundY) * 10 };
                if (water && grown >= fullNeed) keep('finished', { ...site, need: fullNeed });
                if (seeds < 1) continue;
                const need = Math.min(seeds + grown, fullNeed);
                if (grown + plantable < need) continue;
                if (water && grown > 0 && plantable > 0) keep('partial', { ...site, need });
                const playerInside = others.some(e => Math.abs(e.position.x - (cx + 0.5)) <= half + 0.8 && Math.abs(e.position.z - (cz + 0.5)) <= half + 0.8 && Math.abs(e.position.y - (y + 1)) < 3);
                if (grown === 0 && (water || !playerInside)) keep('fresh', { ...site, need });
            }
        }
    }
    return found;
}

async function gatherSeeds(target) {
    const end = Date.now() + 60000;
    const skip = new Set();
    for (let n = 0; n < 150 && count('wheat_seeds') < target && Date.now() < end; n++) {
        const b = world.getNearestBlocksWhere(bot, bl => SEEDY.has(bl.name), supplyRadius, 200).find(bl => !skip.has(bl.position.toString()));
        if (!b) break;
        const p = b.position;
        skip.add(p.toString());
        if (bot.entity.position.distanceTo(p) > 4 && !(await walk(new goals.GoalNear(p.x, p.y, p.z, 2), 8000))) continue;
        try { await bot.dig(bot.blockAt(p), true); } catch (e) { log(bot, `Grass not broken: ${e.message}`); }
        if (n % 6 === 5) await skills.pickupNearbyItems(bot);
    }
    await skills.pickupNearbyItems(bot);
}

// only draws from pools, so single water holes of farms are left alone
async function fillBucket() {
    const sources = world.getNearestBlocksWhere(bot, b => b.name === 'water' && b.metadata === 0, supplyRadius, 300);
    let tries = 0;
    for (const s of sources) {
        const p = s.position;
        if (sides.filter(o => isSource(at(p.x + o[0], p.y, p.z + o[1]))).length < 2) continue;
        if (!openAbove(at(p.x, p.y + 1, p.z))) continue;
        if (tries++ >= 6) break;
        if (!(await walk(new goals.GoalNear(p.x, p.y + 1, p.z, 2), 10000))) continue;
        const bucket = item('bucket');
        if (!bucket) break;
        await bot.equip(bucket, 'hand');
        await bot.lookAt(p.offset(0.5, 0.8, 0.5), true);
        await pause(300);
        bot.activateItem();
        await pause(600);
        bot.deactivateItem();
        if (item('water_bucket')) return true;
    }
    return false;
}

let found = findSites();
let site = found.partial || (count('wheat_seeds') >= minSeeds ? found.fresh : null) || found.finished;
if (!site) {
    if (mayGather && count('wheat_seeds') < fullNeed) {
        progress('Gathering wheat seeds from grass first.');
        await gatherSeeds(Math.min(totalCells, 64));
    }
    if (!item('water_bucket') && item('bucket')) await fillBucket();
    found = findSites();
    site = found.partial || found.finished || found.fresh;
}
if (!site) {
    if (count('wheat_seeds') < 1) throw new Error(mayGather ? 'No wheat seeds: none carried and breaking nearby grass gave none.' : 'No wheat seeds carried and seed gathering is turned off.');
    if (!item('water_bucket')) throw new Error('No water bucket for a new plot, and no existing plot or water pool to fill one nearby.');
    throw new Error(`No flat dirt or grass area for a ${size}x${size} plot within ${radius} blocks.`);
}
const { x: cx, y, z: cz, need } = site;
log(bot, `Wheat plot center at ${cx} ${y} ${cz}, ${site.grown}/${totalCells} cells already planted.`);

if (count('wheat_seeds') > 0 && site.grown < totalCells && !findHoe()) {
    const got = await lib.call('obtain_item', { item: hoeName, count: 1 });
    if (!findHoe()) throw new Error(`No hoe and could not obtain one. ${got.error || ''}`);
}
if (count('torch') < maxTorches && (item('coal') || item('charcoal')) && item('stick')) {
    await skills.craftRecipe(bot, 'torch');
}

const near = () => {
    const p = bot.entity.position;
    return Math.hypot(p.x - (cx + 0.5), p.z - (cz + 0.5)) <= half + 2 && Math.abs(p.y - (y + 1)) <= 2;
};
async function approach() {
    if (near()) return true;
    await walk(new goals.GoalNear(cx, y + 1, cz, half + 1));
    if (!near()) await skills.goToPosition(bot, cx, y + 1, cz, half + 1);
    return near();
}
await approach();

// --- water hole ---
const holeCenter = new Vec3(cx + 0.5, y + 1, cz + 0.5);
const flatDist = () => Math.hypot(bot.entity.position.x - holeCenter.x, bot.entity.position.z - holeCenter.z);
if (!isSource(at(cx, y, cz))) {
    await clearPlant(cx, y, cz);
    for (const o of sides) {
        if (await walk(new goals.GoalBlock(cx + o[0], y + 1, cz + o[1]))) break;
    }
    const c = at(cx, y, cz);
    if (c.name !== 'air' && c.name !== 'water') {
        const shovel = bot.inventory.items().find(i => i.name.endsWith('_shovel'));
        if (shovel) await bot.equip(shovel, 'hand');
        await bot.dig(c, true);
        await pause(300);
    }
    for (let attempt = 0; attempt < 6 && !isSource(at(cx, y, cz)); attempt++) {
        const o = sides[attempt % 4];
        await walk(new goals.GoalBlock(cx + o[0], y + 1, cz + o[1]), 8000);
        // edge closer so the view reaches into the hole and not onto its rim
        for (let s = 0; s < 8 && flatDist() > 1.15; s++) {
            await bot.lookAt(holeCenter, true);
            bot.setControlState('sneak', true);
            bot.setControlState('forward', true);
            await pause(100);
            bot.setControlState('forward', false);
            await pause(150);
        }
        bot.setControlState('sneak', false);
        const bucket = item('water_bucket');
        if (!bucket) break;
        await bot.equip(bucket, 'hand');
        await bot.lookAt(new Vec3(cx + 0.5, y, cz + 0.5), true);
        await pause(400);
        bot.activateItem();
        await pause(800);
        bot.deactivateItem();
        if (!isSource(at(cx, y, cz))) {
            // water went to the wrong cell: scoop it up again
            const empty = item('bucket');
            const stray = world.getNearestBlocksWhere(bot, b => b.name === 'water' && b.metadata === 0, 4, 20)
                .find(b => Math.abs(b.position.x - cx) <= 2 && Math.abs(b.position.z - cz) <= 2 && b.position.y >= y && b.position.y <= y + 2);
            if (!item('water_bucket') && empty && stray) {
                await bot.equip(empty, 'hand');
                await bot.lookAt(stray.position.offset(0.5, 0.5, 0.5), true);
                await pause(400);
                bot.activateItem();
                await pause(800);
                bot.deactivateItem();
            }
        }
    }
    if (!isSource(at(cx, y, cz))) throw new Error(`Could not pour water into the hole at ${cx} ${y} ${cz}.`);
}

// --- remember the plot while standing beside it ---
let saveError = null;
if (await approach()) {
    const saved = await lib.call('remember_place', { place: placeName, at_requester: false });
    if (saved.ok) {
        const p = bot.entity.position.floored();
        log(bot, `Saved "${placeName}" from the bot's spot ${p.x} ${p.y} ${p.z}, beside the water at ${cx} ${y} ${cz}.`);
    } else saveError = saved.error || 'remember_place failed';
} else saveError = 'could not get beside the plot';

// --- till and plant ---
const cells = [];
for (let i = -half; i <= half; i++) {
    for (let j = -half; j <= half; j++) {
        const k = (i + half) % 2 === 0 ? j : -j;
        if (i !== 0 || k !== 0) cells.push({ x: cx + i, z: cz + k });
    }
}
const planted = (p) => { const a = at(p.x, y + 1, p.z); return !!a && a.name === 'wheat'; };
for (let pass = 0; pass < 2; pass++) {
    for (const p of cells) {
        if (planted(p)) continue;
        if (count('wheat_seeds') < 1) break;
        let g = at(p.x, y, p.z);
        if (!g || !TILL.has(g.name) || !openAbove(at(p.x, y + 1, p.z))) continue;
        await reach(p.x, y, p.z);
        await clearPlant(p.x, y, p.z);
        for (let t = 0; t < 3; t++) {
            g = at(p.x, y, p.z);
            if (g.name === 'farmland') break;
            const hoe = findHoe();
            if (!hoe) throw new Error('No hoe left to finish the plot.');
            try {
                await bot.equip(hoe, 'hand');
                await bot.lookAt(new Vec3(p.x + 0.5, y + 1, p.z + 0.5), true);
                await bot.activateBlock(g, UP);
            } catch (e) { log(bot, `Tilling failed: ${e.message}`); }
            await pause(300);
        }
        g = at(p.x, y, p.z);
        if (g.name !== 'farmland' || !item('wheat_seeds')) continue;
        try {
            await bot.equip(item('wheat_seeds'), 'hand');
            await bot.placeBlock(g, UP);
        } catch (e) { log(bot, `Planting check: ${e.message}`); }
        await pause(200);
    }
}
progress(`Plot has ${cells.filter(planted).length} wheat.`);

// --- torches just outside the plot ---
const d = half + 1;
const spots = [[d, 0], [-d, 0], [0, d], [0, -d], [d, d], [-d, -d], [d, -d], [-d, d]];
const torches = [];
const torchAt = (x, z) => [y + 1, y + 2, y].find(ty => { const b = at(x, ty, z); return !!b && b.name === 'torch'; });
for (const o of spots) {
    const ty = torchAt(cx + o[0], cz + o[1]);
    if (ty !== undefined) torches.push({ x: cx + o[0], y: ty, z: cz + o[1] });
}
async function placeTorches() {
    for (const o of spots) {
        if (torches.length >= maxTorches || count('torch') < 1) break;
        const tx = cx + o[0], tz = cz + o[1];
        if (torchAt(tx, tz) !== undefined) continue;
        const gy = [y, y + 1, y - 1].find(h => {
            const g = at(tx, h, tz);
            return isSolid(g) && g.name !== 'farmland' && openAbove(at(tx, h + 1, tz));
        });
        if (gy === undefined) continue;
        for (let t = 0; t < 2 && item('torch'); t++) {
            await reach(tx, gy, tz);
            if (Math.hypot(bot.entity.position.x - (tx + 0.5), bot.entity.position.z - (tz + 0.5)) < 1) {
                await walk(new goals.GoalInvert(new goals.GoalNear(tx, gy + 1, tz, 1)), 5000);
            }
            await clearPlant(tx, gy, tz);
            const torch = item('torch');
            if (!torch) break;
            try {
                await bot.equip(torch, 'hand');
                await bot.placeBlock(at(tx, gy, tz), UP);
            } catch (e) { log(bot, `Torch placement: ${e.message}`); }
            await pause(500);
            if (torchAt(tx, tz) !== undefined) {
                torches.push({ x: tx, y: gy + 1, z: tz });
                break;
            }
        }
    }
}
// torch light is 14 and drops by 1 per block of taxicab distance; crops need 9
const unlit = () => cells.filter(planted).filter(p => !torches.some(t => Math.abs(t.x - p.x) + Math.abs(t.z - p.z) + Math.abs(t.y - (y + 1)) <= 5)).length;
await placeTorches();
if (unlit() > 0 && torches.length < maxTorches && count('torch') < 1) {
    log(bot, 'Some crops are unlit and no torches are left, getting more.');
    const got = await lib.call('obtain_item', { item: 'torch', count: maxTorches - torches.length });
    if (!got.ok) log(bot, `Could not get torches: ${got.error}`);
    if (count('torch') > 0 && await approach()) await placeTorches();
}

// --- verify ---
const crops = cells.filter(planted);
const dim = unlit();
if (!isSource(at(cx, y, cz))) throw new Error('The water source in the plot is gone.');
if (crops.length < need) throw new Error(`Only ${crops.length} of ${totalCells} cells hold wheat (needed ${need}).`);
if (saveError) throw new Error(`Plot planted at ${cx} ${y} ${cz} but its location was not saved: ${saveError}`);
const light = dim === 0 ? `all crops have torch light 9 or more from ${torches.length} torches` : `${torches.length} torches, ${dim} crops only grow by day`;
log(bot, `Wheat plot done at ${cx} ${y} ${cz}: ${crops.length}/${totalCells} planted, ${light}.`);