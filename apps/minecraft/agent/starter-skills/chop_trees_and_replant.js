const opt = (value, fallback) => (value === undefined || value === null || value === '') ? fallback : value;
const logType = opt(params.log_type, 'oak_log');
const want = opt(params.count, 12);
const radius = opt(params.search_radius, 48);
const decayWait = Math.min(opt(params.decay_wait, 60), 300);
const minDecayWait = opt(params.min_decay_wait, 20);
const collectRadius = opt(params.collect_radius, 10);
const extraDrops = opt(params.extra_drops, ['apple', 'stick']);
const pillarBlocks = opt(params.pillar_blocks, ['dirt', 'cobblestone']);
const maxPillar = opt(params.max_pillar_height, 20);
const maxAttempts = opt(params.max_attempts, 30);
const replant = params.replant !== false;
const sapling = opt(params.sapling, logType === 'mangrove_log' ? 'mangrove_propagule' : logType.replace(/_log$/, '_sapling'));
const SOIL = new Set(['dirt', 'grass_block', 'podzol', 'coarse_dirt', 'rooted_dirt', 'mud', 'moss_block', 'pale_moss_block', 'mycelium', 'muddy_mangrove_roots']);
const OPEN = new Set(['air', 'cave_air', 'short_grass', 'fern', 'leaf_litter', 'snow', 'dead_bush']);
const deadline = Date.now() + Math.min(opt(params.time_limit, 520), 540) * 1000;

const pause = (ms) => skills.wait(bot, ms);
const count = (name) => world.getInventoryCounts(bot)[name] || 0;
const startLogs = count(logType);
const gained = () => count(logType) - startLogs;
const key = (p) => `${p.x},${p.y},${p.z}`;
const eyeDist = (p) => bot.entity.position.offset(0, 1.62, 0).distanceTo(p.offset(0.5, 0.5, 0.5));
// blocks the bot placed to stand on, which must not be mistaken for trunk logs
const pillarKeys = new Set();
const isLog = (p) => {
    if (pillarKeys.has(key(p))) return false;
    const b = bot.blockAt(p);
    return !!b && b.name === logType;
};

async function go(goal) {
    try { await skills.goToGoal(bot, goal); return true; }
    catch (e) { log(bot, `Path failed: ${e.message}`); return false; }
}

async function dig(pos) {
    const block = bot.blockAt(pos);
    if (!block || block.boundingBox === 'empty') return true;
    const axe = bot.inventory.items().find(i => i.name.endsWith('_axe'));
    try {
        if (axe) await bot.equip(axe, 'hand');
        await bot.dig(bot.blockAt(pos), true);
    } catch (e) { log(bot, `Dig failed: ${e.message}`); }
    const after = bot.blockAt(pos);
    return !after || after.name !== block.name;
}

// Cuts every remaining log of the tree that is in reach, lowest first.
async function digReachable(logs) {
    const list = logs.filter(p => isLog(p) && eyeDist(p) <= 4.5).sort((a, b) => a.y - b.y);
    for (const p of list) {
        if (eyeDist(p) <= 4.8) await dig(p);
    }
}

function findTree(skip) {
    const seeds = world.getNearestBlocks(bot, [logType], radius, 400);
    for (const seed of seeds) {
        if (skip.has(key(seed.position))) continue;
        const logs = [seed.position];
        const seen = new Set([key(seed.position)]);
        let leafy = false;
        let built = false;
        for (let i = 0; i < logs.length && logs.length < 160; i++) {
            for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
                const p = logs[i].offset(dx, dy, dz);
                const b = bot.blockAt(p);
                if (!b) continue;
                if (b.name.endsWith('_leaves') && Math.abs(dx) + Math.abs(dy) + Math.abs(dz) === 1) {
                    const props = b.getProperties ? b.getProperties() : {};
                    if (String(props.persistent) !== 'true') leafy = true;
                }
                if (b.name.endsWith('_planks') || b.name.endsWith('_door') || b.name.includes('glass')) built = true;
                if (b.name === logType && !seen.has(key(p))) { seen.add(key(p)); logs.push(p); }
            }
        }
        for (const p of logs) skip.add(key(p));
        if (leafy && !built) return logs;
    }
    return null;
}

async function centre(x, z) {
    try {
        for (let i = 0; i < 40; i++) {
            const p = bot.entity.position;
            if (Math.hypot(x + 0.5 - p.x, z + 0.5 - p.z) < 0.2) break;
            await bot.lookAt(new Vec3(x + 0.5, p.y + 1.62, z + 0.5), true);
            bot.setControlState('sneak', true);
            bot.setControlState('forward', true);
            await pause(50);
        }
    } finally {
        bot.clearControlStates();
    }
    await pause(250);
    const p = bot.entity.position;
    return Math.hypot(x + 0.5 - p.x, z + 0.5 - p.z) < 0.35;
}

async function pillarStep() {
    const item = [...pillarBlocks, logType].map(n => bot.inventory.items().find(i => i.name === n)).find(Boolean);
    if (!item) return null;
    const itemName = item.name;
    const feet = bot.entity.position.floored();
    const ref = bot.blockAt(feet.offset(0, -1, 0));
    if (!ref || ref.boundingBox !== 'block') return null;
    try {
        await bot.equip(item, 'hand');
        await bot.lookAt(ref.position.offset(0.5, 1, 0.5), true);
        bot.setControlState('jump', true);
        for (let i = 0; i < 30 && bot.entity.position.y < feet.y + 1.05; i++) await pause(25);
        await bot.placeBlock(ref, new Vec3(0, 1, 0));
    } catch (e) {
        log(bot, `Pillar step: ${e.message}`);
    } finally {
        bot.setControlState('jump', false);
    }
    await pause(450);
    const placed = bot.blockAt(feet);
    return placed && placed.name === itemName ? feet : null;
}

async function fell(logs, base) {
    await go(new goals.GoalNear(base.x, base.y, base.z, 2));
    await digReachable(logs);
    if (!logs.some(isLog)) return;
    const pillar = [];
    if (maxPillar > 0 && !isLog(base) && !isLog(base.offset(0, 1, 0))) {
        await go(new goals.GoalBlock(base.x, base.y, base.z));
        const at = bot.entity.position.floored();
        if (at.x === base.x && at.z === base.z && await centre(base.x, base.z)) {
            let fails = 0;
            for (let h = 0; h < maxPillar + 10 && fails < 3 && pillar.length < maxPillar; h++) {
                await digReachable(logs);
                const feet = bot.entity.position.floored();
                if (!logs.some(p => isLog(p) && p.y > feet.y + 3)) break;
                let clear = true;
                for (const dy of [2, 3]) {
                    const p = feet.offset(0, dy, 0);
                    const b = bot.blockAt(p);
                    if (!b || b.boundingBox === 'empty') continue;
                    if (b.name === logType || b.name.endsWith('_leaves')) await dig(p);
                    else clear = false;
                }
                if (!clear) break;
                const placed = await pillarStep();
                if (placed) {
                    pillar.push(placed);
                    pillarKeys.add(key(placed));
                } else {
                    fails++;
                    await centre(base.x, base.z);
                }
            }
            await digReachable(logs);
            // take the pillar down again, one block at a time
            while (pillar.length) {
                const p = pillar.pop();
                if (await dig(p)) pillarKeys.delete(key(p));
                await pause(500);
            }
        }
    }
    // side branches that could not be reached from the trunk
    const rest = logs.filter(isLog).sort((a, b) => a.y - b.y);
    for (const p of rest.slice(0, 12)) {
        if (!isLog(p) || Date.now() > deadline) continue;
        if (eyeDist(p) > 4.5) await go(new goals.GoalNear(p.x, p.y, p.z, 3));
        await digReachable(logs);
    }
}

async function collectDrops(center, tried) {
    const wanted = (n) => n === logType || n === sapling || extraDrops.includes(n);
    for (let i = 0; i < 25; i++) {
        const drops = Object.values(bot.entities).filter(e => {
            if (e.name !== 'item' || (tried.get(e.id) || 0) >= 2) return false;
            const item = e.getDroppedItem && e.getDroppedItem();
            return item && wanted(item.name) && e.position.distanceTo(center) <= collectRadius && e.position.y <= center.y + 3;
        }).sort((a, b) => a.position.distanceTo(bot.entity.position) - b.position.distanceTo(bot.entity.position));
        if (!drops.length) return;
        const d = drops[0];
        tried.set(d.id, (tried.get(d.id) || 0) + 1);
        const p = d.position.floored();
        await go(new goals.GoalNear(p.x, p.y, p.z, 0));
        await pause(400);
    }
}

const pending = [];
let planted = 0;

async function plantStumps() {
    for (let i = pending.length - 1; i >= 0; i--) {
        if (count(sapling) < 1) return;
        const p = pending[i];
        const here = bot.blockAt(p);
        const below = bot.blockAt(p.offset(0, -1, 0));
        if (!here || !below) continue;
        if (!SOIL.has(below.name) || !OPEN.has(here.name)) { pending.splice(i, 1); continue; }
        if (bot.entity.position.distanceTo(p) > 4) await go(new goals.GoalNear(p.x, p.y, p.z, 3));
        try { await skills.placeBlock(bot, sapling, p.x, p.y, p.z, 'bottom', true); }
        catch (e) { log(bot, `Planting failed: ${e.message}`); }
        const after = bot.blockAt(p);
        if (after && after.name === sapling) { planted++; pending.splice(i, 1); }
    }
}

const skip = new Set();
let trees = 0;
for (let attempt = 0; attempt < maxAttempts && gained() < want && Date.now() < deadline; attempt++) {
    if (bot.inventory.emptySlotCount() === 0 && count(logType) % 64 === 0) throw new Error(`Inventory full after gaining ${gained()} ${logType}`);
    const logs = findTree(skip);
    if (!logs) break;
    const lowest = Math.min(...logs.map(p => p.y));
    const stumps = logs.filter(p => {
        const below = bot.blockAt(p.offset(0, -1, 0));
        return p.y <= lowest + 1 && below && SOIL.has(below.name);
    });
    const base = stumps[0] || logs.slice().sort((a, b) => a.y - b.y)[0];
    const before = logs.filter(isLog).length;
    await fell(logs, base);
    const left = logs.filter(isLog).length;
    if (left === before) { log(bot, `Could not reach the tree at ${key(base)}, trying another.`); continue; }
    if (left) log(bot, `${left} logs left out of reach on the tree at ${key(base)}.`);
    trees++;
    if (replant) pending.push(...stumps.filter(p => !isLog(p)));

    const tried = new Map();
    const start = Date.now();
    await collectDrops(base, tried);
    await plantStumps();
    // wait by the stump while the leaves decay
    for (let i = 0; i < 100 && Date.now() - start < decayWait * 1000 && Date.now() < deadline; i++) {
        if (Date.now() - start > minDecayWait * 1000 && (!pending.length || count(sapling) >= pending.length)) break;
        await pause(3000);
        await collectDrops(base, tried);
        await plantStumps();
    }
    await collectDrops(base, new Map());
    await plantStumps();
    progress(`${Math.max(0, gained())}/${want} ${logType}, ${trees} tree(s) felled, ${planted} sapling(s) planted.`);
}

await plantStumps();
if (gained() < want) {
    throw new Error(trees === 0
        ? `No reachable natural ${logType} tree found within ${radius} blocks (gained ${gained()}/${want})`
        : `Only gained ${gained()}/${want} ${logType} from ${trees} tree(s); no more reachable trees or out of time`);
}
log(bot, `Gained ${gained()} ${logType} from ${trees} tree(s), planted ${planted} ${sapling}${pending.length ? `, ${pending.length} stump(s) left without a sapling` : ''}.`);