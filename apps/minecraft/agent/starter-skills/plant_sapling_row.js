const { x, y, z } = params;
const sapling = params.sapling ?? 'oak_sapling';
const direction = params.direction ?? 'south';
const count = params.count ?? 4;
const spacing = params.spacing ?? 1;
const verticalRange = params.vertical_range ?? 2;
const clearPlants = params.clear_plants ?? true;

const dirs = { north: [0, -1], south: [0, 1], east: [1, 0], west: [-1, 0] };
if (![x, y, z].every(Number.isInteger)) throw new Error('x, y and z must be integers');
if (!dirs[direction]) throw new Error(`Unknown direction: ${direction}`);
if (!/_sapling$|^mangrove_propagule$/.test(sapling)) throw new Error(`${sapling} is not a sapling`);
if (!Number.isInteger(count) || count < 1 || count > 128) throw new Error('count must be between 1 and 128');
if (!Number.isInteger(spacing) || spacing < 1) throw new Error('spacing must be at least 1');
if (!Number.isInteger(verticalRange) || verticalRange < 0 || verticalRange > 8) throw new Error('vertical_range must be between 0 and 8');

const soils = ['dirt', 'grass_block', 'coarse_dirt', 'rooted_dirt', 'podzol', 'mycelium', 'moss_block', 'mud', 'farmland'];
const plants = ['short_grass', 'grass', 'tall_grass', 'fern', 'large_fern', 'dead_bush', 'snow', 'leaf_litter'];
const airs = ['air', 'cave_air'];
const [dx, dz] = dirs[direction];
const cells = [];
for (let i = 0; i < count; i++) cells.push({ x: x + dx * spacing * i, z: z + dz * spacing * i });
const inRow = (cx, cz) => cells.some(c => c.x === cx && c.z === cz);
const at = (px, py, pz) => bot.blockAt(new Vec3(px, py, pz));
const have = () => bot.inventory.items().filter(it => it.name === sapling).reduce((n, it) => n + it.count, 0);
const checkInterrupt = () => { if (bot.interrupt_code) throw new Error('Planting was interrupted'); };

// Heights to try, nearest to y first: y, y-1, y+1, y-2, y+2, ...
const heights = [y];
for (let d = 1; d <= verticalRange; d++) heights.push(y - d, y + d);

// Walk without digging or scaffolding, with a bounded wait.
async function walk(goal) {
    const previous = bot.pathfinder.movements;
    const careful = new previous.constructor(bot);
    careful.canDig = false;
    careful.allow1by1towers = false;
    careful.scafoldingBlocks = [];
    careful.allowParkour = false;
    let reached = false;
    try {
        bot.pathfinder.setMovements(careful);
        bot.pathfinder.setGoal(goal);
        let last = bot.entity.position.clone();
        let still = 0;
        for (let t = 0; t < 80 && !reached; t++) {
            await skills.wait(bot, 250);
            checkInterrupt();
            const pos = bot.entity.position;
            reached = goal.isEnd(pos.floored());
            still = pos.distanceTo(last) < 0.1 ? still + 1 : 0;
            last = pos.clone();
            if (still >= 24) break;
        }
        if (reached) await skills.wait(bot, 300);
    } finally {
        bot.pathfinder.setGoal(null);
        bot.pathfinder.setMovements(previous);
    }
    return reached;
}

const playerAt = (c, cy) => Object.values(bot.players).some(p => {
    if (!p.entity || p.username === bot.username) return false;
    const q = p.entity.position;
    return Math.abs(q.x - (c.x + 0.5)) < 0.8 && Math.abs(q.z - (c.z + 0.5)) < 0.8 && q.y > cy - 2 && q.y < cy + 1.5;
});

const canReach = (from, c, cy) => from.offset(0, 1.62, 0).distanceTo(new Vec3(c.x + 0.5, cy, c.z + 0.5)) <= 4;
const onRow = () => cells.some(c => Math.abs(bot.entity.position.x - (c.x + 0.5)) < 0.8 && Math.abs(bot.entity.position.z - (c.z + 0.5)) < 0.8);

async function getInReach(c, cy) {
    if (canReach(bot.entity.position, c, cy) && !onRow()) return true;
    const spots = [];
    for (let ox = -3; ox <= 3; ox++) {
        for (let oz = -3; oz <= 3; oz++) {
            for (let oy = -2; oy <= 2; oy++) {
                const sx = c.x + ox, sy = cy + oy, sz = c.z + oz;
                if (inRow(sx, sz)) continue;
                const feet = at(sx, sy, sz), head = at(sx, sy + 1, sz), floor = at(sx, sy - 1, sz);
                if (!feet || !head || !floor) continue;
                if (feet.boundingBox !== 'empty' || head.boundingBox !== 'empty' || floor.boundingBox !== 'block') continue;
                if (['water', 'lava'].includes(feet.name) || ['water', 'lava'].includes(head.name) || floor.name === 'magma_block') continue;
                const stand = new Vec3(sx + 0.5, sy, sz + 0.5);
                if (canReach(stand, c, cy)) spots.push(stand);
            }
        }
    }
    spots.sort((a, b) => a.distanceTo(bot.entity.position) - b.distanceTo(bot.entity.position));
    for (const s of spots.slice(0, 4)) {
        await walk(new goals.GoalBlock(Math.floor(s.x), s.y, Math.floor(s.z)));
        if (canReach(bot.entity.position, c, cy) && !onRow()) return true;
    }
    return false;
}

const failed = [];
let planted = 0, already = 0;
for (let i = 0; i < cells.length; i++) {
    checkInterrupt();
    const c = cells[i];
    const fail = reason => {
        failed.push(`${c.x},${c.z}: ${reason}`);
        log(bot, `Could not plant at ${c.x}, ${c.z}: ${reason}`);
    };
    if (!at(c.x, y, c.z)) await walk(new goals.GoalNearXZ(c.x, c.z, 4));
    if (!at(c.x, y, c.z)) { fail('area is not loaded or reachable'); continue; }

    if (heights.some(h => at(c.x, h, c.z)?.name === sapling)) { already++; continue; }
    const cy = heights.find(h => {
        const cell = at(c.x, h, c.z), ground = at(c.x, h - 1, c.z);
        return cell && ground && soils.includes(ground.name) && (airs.includes(cell.name) || (clearPlants && plants.includes(cell.name)));
    });
    if (cy === undefined) { fail('no open dirt or grass near that height'); continue; }
    if (have() < 1) { fail(`out of ${sapling}`); continue; }
    if (playerAt(c, cy)) { fail('a player is standing there'); continue; }
    if (!await getInReach(c, cy)) { fail('no safe place to stand within reach'); continue; }
    if (playerAt(c, cy)) { fail('a player is standing there'); continue; }

    if (plants.includes(at(c.x, cy, c.z).name)) {
        await skills.breakBlockAt(bot, c.x, cy, c.z);
        await skills.wait(bot, 300);
        if (!airs.includes(at(c.x, cy, c.z)?.name)) { fail('could not clear the plant'); continue; }
    }
    for (let attempt = 0; attempt < 2 && at(c.x, cy, c.z)?.name !== sapling; attempt++) {
        checkInterrupt();
        await skills.placeBlock(bot, sapling, c.x, cy, c.z, 'bottom', true);
        await skills.wait(bot, 400);
    }
    if (at(c.x, cy, c.z)?.name !== sapling) { fail('placing the sapling failed'); continue; }
    planted++;
    if (count >= 8 && (i + 1) % Math.ceil(count / 4) === 0) progress(`Sapling row: ${i + 1}/${count} cells done`);
}

log(bot, `Planted ${planted} ${sapling}, ${already} already there, ${failed.length} failed.`);
if (failed.length) throw new Error(`Row incomplete (${planted + already}/${count}). ${failed.slice(0, 8).join('; ')}`);