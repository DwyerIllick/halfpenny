const dirs = { north: [0, -1], south: [0, 1], east: [1, 0], west: [-1, 0] };
const clampInt = (value, fallback, min, max) => Math.max(min, Math.min(max, Math.floor(value ?? fallback)));
const blockName = params.block || 'cobblestone';
const length = clampInt(params.length, 16, 1, 64);
const minDepth = clampInt(params.min_gap_depth, 2, 2, 32);
const scanDistance = clampInt(params.scan_distance, 48, 8, 96);
const scanWidth = clampInt(params.scan_width, 24, 0, 48);
const exploreDistance = clampInt(params.explore_distance, 96, 0, 256);
const stopAtFarSide = params.stop_at_far_side !== false;
const wanted = String(params.direction || 'auto').toLowerCase();
if (wanted !== 'auto' && !dirs[wanted]) throw new Error('unknown direction: ' + wanted);

const def = bot.registry.blocksByName[blockName];
if (!def || def.boundingBox !== 'block' || /(_slab|_stairs|_fence|_fence_gate|_wall|_door|_trapdoor|_pane|chest|_carpet|_bed)$/.test(blockName)) {
    throw new Error(blockName + ' is not a full solid block to bridge with');
}
if (/^(sand|red_sand|gravel|suspicious_sand|suspicious_gravel|dragon_egg)$|concrete_powder$|anvil$/.test(blockName)) {
    throw new Error(blockName + ' falls, so it cannot be used for a bridge');
}
const flammable = /(planks|_log$|_wood$|wool$|leaves$|bamboo|hay_block|coal_block|bookshelf|dried_kelp_block|target|beehive|bee_nest)/.test(blockName) && !/crimson|warped/.test(blockName);

const at = (x, y, z) => bot.blockAt(new Vec3(x, y, z));
const solid = b => !!b && b.boundingBox === 'block';
const blocksWalk = b => solid(b) && b.name !== 'snow' && !/carpet$/.test(b.name);
const liquid = b => !!b && (b.name === 'water' || b.name === 'lava');
const hazard = b => !!b && /^(lava|water|fire|soul_fire|powder_snow|sweet_berry_bush|cactus)$/.test(b.name);
// y is always the feet level of the walkway; its floor is at y - 1
const isGap = (x, y, z) => {
    for (let k = 1; k <= minDepth; k++) {
        const b = at(x, y - k, z);
        if (!b || solid(b)) return false;
        if (liquid(b)) return true;
    }
    return true;
};
// no floor here, but ground close enough below that it is not a gap
const lowerGround = (x, y, z) => {
    const f = at(x, y - 1, z);
    if (!f || solid(f) || liquid(f)) return false;
    for (let k = 2; k <= minDepth; k++) {
        const g = at(x, y - k, z);
        if (!g || liquid(g)) return false;
        if (solid(g)) return g.name !== 'cactus';
    }
    return false;
};
const lavaBelow = (x, y, z) => {
    for (let k = 1; k <= 32; k++) {
        const b = at(x, y - k, z);
        if (!b || solid(b)) return false;
        if (b.name === 'lava') return true;
    }
    return false;
};
const canStepUp = (cx, cz, nx, nz, y) => {
    const feet = at(nx, y, nz);
    return !/(_fence|_wall|_fence_gate)$/.test(feet.name)
        && !blocksWalk(at(nx, y + 1, nz)) && !hazard(at(nx, y + 1, nz))
        && !blocksWalk(at(nx, y + 2, nz)) && !blocksWalk(at(cx, y + 2, cz));
};
const have = () => bot.inventory.items().filter(i => i.name === blockName).reduce((s, i) => s + i.count, 0);
const checkInterrupt = () => {
    if (bot.interrupt_code) throw new Error('bridging was interrupted');
};

const settle = async () => {
    for (let i = 0; i < 40 && !bot.entity.onGround; i++) await bot.waitForTicks(1);
};

// walk without digging, towering or placing, so the walk never changes the world or uses up the blocks
const travel = async (goal) => {
    checkInterrupt();
    const previous = bot.pathfinder.movements;
    const moves = new previous.constructor(bot);
    moves.canDig = false;
    moves.allow1by1towers = false;
    moves.scafoldingBlocks = [];
    bot.pathfinder.setMovements(moves);
    let finished = false;
    bot.pathfinder.goto(goal).then(
        () => { finished = true; },
        e => { finished = true; log(bot, 'Walk ended early: ' + e.message); }
    );
    // up to 30 seconds (600 ticks)
    for (let i = 0; i < 300 && !finished && !bot.interrupt_code; i++) await bot.waitForTicks(2);
    if (!finished) bot.pathfinder.setGoal(null);
    bot.pathfinder.setMovements(previous);
    await settle();
    checkInterrupt();
};

// edges: solid places to stand with a real gap right next to them in the bridging direction
const findEdges = async (name) => {
    const [dx, dz] = dirs[name];
    const p = bot.entity.position;
    const ox = Math.floor(p.x), oy = Math.floor(p.y + 0.5), oz = Math.floor(p.z);
    const found = [];
    for (let f = -8; f <= scanDistance; f++) {
        for (let s = -scanWidth; s <= scanWidth; s++) {
            for (let h = -10; h <= 8; h++) {
                const x = ox + dx * f - dz * s, z = oz + dz * f + dx * s, y = oy + h;
                if (!isGap(x + dx, y, z + dz)) continue;
                const floor = at(x, y - 1, z);
                if (!solid(floor) || /(leaves|_fence|_wall|_fence_gate)$|^(cactus|magma_block)$/.test(floor.name)) continue;
                const space = [at(x, y, z), at(x, y + 1, z), at(x + dx, y, z + dz), at(x + dx, y + 1, z + dz)];
                if (space.some(b => !b || blocksWalk(b) || hazard(b))) continue;
                found.push({ x, y, z, name, cost: Math.abs(f) + 2 * Math.abs(s) + 3 * Math.abs(h) });
            }
        }
        // give the game a tick now and then during the scan
        if (f % 8 === 0) await bot.waitForTicks(1);
    }
    return found;
};

// blocks needed from an edge, following the same rules as the build below
const plan = (e) => {
    const [dx, dz] = dirs[e.name];
    let needed = 0, overLava = false, y = e.y, run = 0;
    for (let i = 1; i <= length; i++) {
        const x = e.x + dx * i, z = e.z + dz * i;
        const feet = at(x, y, z);
        if (!feet) break;
        if (blocksWalk(feet)) {
            if (!canStepUp(x - dx, z - dz, x, z, y)) break;
            y++;
            run++;
        } else if (blocksWalk(at(x, y + 1, z))) {
            break;
        } else if (solid(at(x, y - 1, z))) {
            run++;
        } else {
            needed++;
            run = lowerGround(x, y, z) ? run + 1 : 0;
            if (lavaBelow(x, y, z)) overLava = true;
        }
        if (stopAtFarSide && needed > 0 && run >= 2) break;
    }
    return { needed, overLava };
};

await settle();
const names = wanted === 'auto' ? Object.keys(dirs) : [wanted];
const scan = async () => {
    let all = [];
    for (const n of names) all = all.concat(await findEdges(n));
    return all.sort((a, b) => a.cost - b.cost);
};

let edges = await scan();
let travelled = 0;
if (!edges.length && wanted !== 'auto' && exploreDistance > 0) {
    const [dx, dz] = dirs[wanted];
    const along = () => bot.entity.position.x * dx + bot.entity.position.z * dz;
    const origin = along();
    progress('No gap close by, looking further ' + wanted);
    for (let leg = 0; leg < 12 && !edges.length && travelled < exploreDistance; leg++) {
        const before = along();
        // straight ahead first, then to either side to get around obstacles
        for (const side of [0, 16, -16]) {
            const p = bot.entity.position;
            const step = Math.min(24, Math.max(8, exploreDistance - travelled));
            await travel(new goals.GoalNearXZ(Math.floor(p.x) + dx * step - dz * side, Math.floor(p.z) + dz * step + dx * side, 3));
            if (along() - before >= 6) break;
        }
        travelled = Math.max(0, Math.round(along() - origin));
        edges = await scan();
        if (along() - before < 6) break;
    }
}
if (!edges.length) {
    const others = [];
    for (const n of Object.keys(dirs)) {
        if (!names.includes(n) && (await findEdges(n)).length) others.push(n);
    }
    throw new Error('no gap to bridge ' + (wanted === 'auto' ? 'in any direction' : wanted + ' after travelling ' + travelled + ' blocks that way') + ', nothing built' + (others.length ? ' (there is a gap to the ' + others.join(', ') + ')' : ''));
}

const usable = [];
let minNeed = Infinity;
for (const e of edges) {
    const p = plan(e);
    if (p.overLava && flammable) continue;
    if (p.needed > have()) { minNeed = Math.min(minNeed, p.needed); continue; }
    // spread the candidates out so one unreachable ledge does not use up every try
    if (usable.some(u => u.name === e.name && Math.abs(u.x - e.x) + Math.abs(u.z - e.z) < 4)) continue;
    usable.push(e);
    if (usable.length >= 5) break;
}
if (!usable.length) {
    if (minNeed < Infinity) throw new Error('need ' + minNeed + ' ' + blockName + ' for this bridge but only have ' + have());
    throw new Error('there is lava under the route and ' + blockName + ' can burn, use cobblestone or another non-flammable block');
}

const onEdge = e => {
    const p = bot.entity.position;
    return Math.abs(p.y - e.y) < 0.6 && Math.abs(p.x - e.x - 0.5) < 0.75 && Math.abs(p.z - e.z - 0.5) < 0.75;
};
let edge = null;
for (const e of usable) {
    if (!onEdge(e)) await travel(new goals.GoalBlock(e.x, e.y, e.z));
    if (onEdge(e)) { edge = e; break; }
}
if (!edge) throw new Error('found a gap but could not walk to its edge without digging or placing blocks');

const dirName = edge.name;
const [dx, dz] = dirs[dirName];
let cx = edge.x, cz = edge.z, y = edge.y;
const needed = plan(edge).needed;
if (have() < needed) throw new Error('need ' + needed + ' ' + blockName + ' for this bridge but only have ' + have());
log(bot, 'Bridging ' + dirName + ' from ' + cx + ',' + y + ',' + cz + ', ' + needed + ' block(s) needed, ' + have() + ' available.');

const walkTo = async (tx, tz, tol) => {
    const t0 = Date.now();
    try {
        while (true) {
            const p = bot.entity.position;
            if (p.y < y - 0.7) throw new Error('fell off the walkway');
            const vx = tx - p.x, vz = tz - p.z;
            if (Math.hypot(vx, vz) <= tol) return;
            if (Date.now() - t0 > 6000) throw new Error('could not move along the walkway');
            // face away from the target and walk backward toward it
            await bot.look(Math.atan2(vx, vz), -0.9, true);
            bot.setControlState('back', true);
            await bot.waitForTicks(1);
        }
    } finally {
        bot.setControlState('back', false);
    }
};

const climbTo = async (nx, nz) => {
    const top = y + 1;
    const t0 = Date.now();
    try {
        while (Date.now() - t0 < 6000) {
            const p = bot.entity.position;
            const vx = nx + 0.5 - p.x, vz = nz + 0.5 - p.z;
            const dist = Math.hypot(vx, vz);
            if (bot.entity.onGround && p.y >= top - 0.55 && dist <= 0.25) return;
            if (dist > 0.15) {
                await bot.look(Math.atan2(vx, vz), -0.5, true);
                bot.setControlState('back', true);
            } else {
                bot.setControlState('back', false);
            }
            bot.setControlState('jump', p.y < top - 0.55);
            await bot.waitForTicks(1);
        }
        throw new Error('could not step up onto the higher ground');
    } finally {
        bot.setControlState('jump', false);
        bot.setControlState('back', false);
    }
};

const placeNext = async (nx, nz) => {
    let lastError = '';
    for (let attempt = 1; attempt <= 3; attempt++) {
        const target = at(nx, y - 1, nz);
        if (solid(target)) return;
        if (attempt > 1 && target && target.diggable && !liquid(target) && !/air$/.test(target.name)) {
            try { await bot.dig(target, true); } catch (e) { lastError = e.message; }
        }
        const item = bot.inventory.items().find(i => i.name === blockName);
        if (!item) throw new Error('ran out of ' + blockName);
        try {
            await bot.equip(item, 'hand');
            await bot.placeBlock(at(cx, y - 1, cz), new Vec3(dx, 0, dz));
        } catch (e) {
            lastError = e.message;
        }
        await bot.waitForTicks(5);
        if (solid(at(nx, y - 1, nz))) return;
    }
    throw new Error('could not place ' + blockName + ' at ' + nx + ',' + (y - 1) + ',' + nz + ' ' + lastError);
};

let advanced = 0, placed = 0, solidRun = 0, farSide = false, done = false;
bot.pathfinder.setGoal(null);
bot.clearControlStates();
bot.setControlState('sneak', true);
try {
    await bot.waitForTicks(2);
    await walkTo(cx + 0.5, cz + 0.5, 0.2);
    for (let i = 1; i <= length; i++) {
        checkInterrupt();
        const nx = cx + dx, nz = cz + dz;
        const feet = at(nx, y, nz), head = at(nx, y + 1, nz);
        if (!feet || !head) throw new Error('the area ahead is not loaded');
        if (hazard(feet) || hazard(head)) throw new Error('hazard at walking height ahead: ' + (hazard(feet) ? feet.name : head.name));
        const stepUp = blocksWalk(feet);
        if (stepUp ? !canStepUp(cx, cz, nx, nz, y) : blocksWalk(head)) {
            if (stopAtFarSide && placed > 0) { farSide = true; break; }
            throw new Error('path blocked after ' + advanced + ' blocks by ' + (stepUp ? feet.name : head.name));
        }
        if (stepUp) {
            await climbTo(nx, nz);
            y = Math.floor(bot.entity.position.y + 0.5);
            solidRun++;
        } else {
            const floor = at(nx, y - 1, nz);
            if (floor && floor.name === 'cactus') throw new Error('cactus in the way');
            if (!solid(floor)) {
                if (lavaBelow(nx, y, nz) && flammable) throw new Error('lava ahead and ' + blockName + ' can burn');
                solidRun = lowerGround(nx, y, nz) ? solidRun + 1 : 0;
                // back up to the lip so the side face of this block is in view
                await walkTo(cx + 0.5 + dx * 0.65, cz + 0.5 + dz * 0.65, 0.08);
                await placeNext(nx, nz);
                placed++;
            } else {
                solidRun++;
            }
            await walkTo(nx + 0.5, nz + 0.5, 0.2);
        }
        cx = nx;
        cz = nz;
        advanced++;
        if (length >= 12 && advanced % Math.ceil(length / 4) === 0 && advanced < length) progress('Bridge ' + advanced + '/' + length);
        if (stopAtFarSide && placed > 0 && solidRun >= 2) { farSide = true; break; }
    }
    done = true;
} finally {
    bot.setControlState('back', false);
    bot.setControlState('jump', false);
    const p = bot.entity.position;
    if (!done && p.y >= y - 0.1 && Math.hypot(cx + 0.5 - p.x, cz + 0.5 - p.z) < 1) {
        try { await walkTo(cx + 0.5, cz + 0.5, 0.2); } catch (e) { log(bot, 'Could not re-center: ' + e.message); }
    }
    await bot.waitForTicks(3);
    bot.setControlState('sneak', false);
}
if (placed === 0) throw new Error('no blocks were placed, so no walkway was built');
log(bot, 'Walkway ' + dirName + ': advanced ' + advanced + ' blocks, placed ' + placed + ' ' + blockName + (farSide ? ', reached the far side.' : '.'));