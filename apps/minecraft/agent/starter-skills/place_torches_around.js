let anchor = null;
if (params.x == null || params.y == null || params.z == null) {
    const name = params.player || params.requester;
    const entity = name ? bot.players[name]?.entity : null;
    if (params.player && !entity) throw new Error(`Cannot see player ${params.player} to center on`);
    anchor = entity ? entity.position : bot.entity.position;
}
const cx = Math.floor(params.x ?? anchor.x), cy = Math.floor(params.y ?? anchor.y), cz = Math.floor(params.z ?? anchor.z);
const radius = Math.max(0, Math.min(48, params.radius ?? 10));
const spacing = Math.max(2, params.spacing ?? 6);
const maxTorches = Math.max(1, Math.min(64, params.max_torches ?? 16));
const vr = Math.max(1, Math.min(32, params.vertical_range ?? 8));
const item = params.torch || 'torch';
if (!['torch', 'soul_torch', 'redstone_torch', 'copper_torch'].includes(item)) throw new Error(`${item} is not a supported torch`);
const torchNames = ['torch', 'wall_torch', 'soul_torch', 'soul_wall_torch', 'redstone_torch', 'redstone_wall_torch', 'copper_torch', 'copper_wall_torch'];
const openNames = ['air', 'cave_air', 'short_grass', 'tall_grass', 'fern', 'large_fern', 'dead_bush', 'leaf_litter', 'bush', 'short_dry_grass', 'tall_dry_grass', 'snow'];
const wetNames = ['water', 'lava', 'bubble_column', 'kelp', 'kelp_plant', 'seagrass', 'tall_seagrass'];
const creative = bot.game.gameMode === 'creative';
const held = () => bot.inventory.items().filter(i => i.name === item).reduce((n, i) => n + i.count, 0);
if (!creative && held() === 0) throw new Error(`No ${item} in the inventory`);

const at = (x, y, z) => bot.blockAt(new Vec3(x, y, z));
const isWet = b => wetNames.includes(b.name) || String(b.getProperties?.().waterlogged) === 'true';
const isOpen = b => openNames.includes(b.name) && !(b.name === 'snow' && Number(b.getProperties?.().layers) > 1);
const supports = b => {
    if (b.boundingBox !== 'block') return false;
    if (/leaves|_log$|_wood$|chest|furnace|smoker|crafting_table|barrel|_bed$|door|shulker|anvil|campfire|cactus|magma|^ice$|lectern|loom|table$/.test(b.name)) return false;
    return (b.shapes || []).some(s => s[4] >= 0.999 && s[0] <= 0.5 && s[3] >= 0.5 && s[2] <= 0.5 && s[5] >= 0.5);
};
const playerAt = s => Object.values(bot.players).some(p => {
    const e = p.entity;
    if (!e || p.username === bot.username) return false;
    const dx = e.position.x - (s.x + 0.5), dz = e.position.z - (s.z + 0.5), dy = e.position.y - s.y;
    return Math.abs(dx) < 0.8 && Math.abs(dz) < 0.8 && dy > -1.8 && dy < 1;
});

// Ground cell in a column closest to the center height; never looks below liquid.
const findSpot = (gx, gz) => {
    let best = null;
    for (let yy = cy + vr; yy >= cy - vr; yy--) {
        const cell = at(gx, yy, gz), ground = at(gx, yy - 1, gz);
        if (!cell || !ground) continue;
        if (isWet(cell)) break;
        if (torchNames.includes(cell.name)) return { lit: true };
        if (isOpen(cell) && supports(ground) && (!best || Math.abs(yy - cy) < Math.abs(best.y - cy))) best = { x: gx, y: yy, z: gz };
    }
    return best;
};

// Walk without digging or placing blocks, with a time limit.
const walk = async (goal, seconds) => {
    const previous = bot.pathfinder.movements;
    const moves = new previous.constructor(bot);
    moves.canDig = false;
    moves.allow1by1towers = false;
    moves.scafoldingBlocks = [];
    bot.pathfinder.setMovements(moves);
    let done = false, ok = false;
    bot.pathfinder.goto(goal).then(() => { done = true; ok = true; }).catch(() => { done = true; });
    for (let i = 0; i < seconds * 4 && !done && !bot.interrupt_code; i++) await skills.wait(bot, 250);
    if (!done) bot.pathfinder.setGoal(null);
    await skills.wait(bot, 50);
    bot.pathfinder.setMovements(previous);
    return ok;
};

// Grid points inside the circle.
const points = [];
const n = Math.floor(radius / spacing);
for (let i = -n; i <= n; i++) {
    for (let j = -n; j <= n; j++) {
        const dx = i * spacing, dz = j * spacing;
        if (dx * dx + dz * dz <= radius * radius) points.push({ x: cx + dx, z: cz + dz });
    }
}
const d2 = (a, b) => (a.x - b.x) ** 2 + (a.z - b.z) ** 2;
// If there are more points than torches allowed, keep a well spread subset.
let chosen = points;
const limit = creative ? maxTorches : Math.min(maxTorches, held());
if (points.length > limit) {
    chosen = [{ x: cx, z: cz }];
    const rest = points.filter(p => p.x !== cx || p.z !== cz);
    while (chosen.length < limit && rest.length) {
        let bi = 0, bd = -1;
        rest.forEach((p, i) => {
            const d = Math.min(...chosen.map(c => d2(c, p)));
            if (d > bd) { bd = d; bi = i; }
        });
        chosen.push(rest.splice(bi, 1)[0]);
    }
    log(bot, `Placing at ${chosen.length} of ${points.length} grid points (torch limit).`);
}

// Get to the area first (the bot may be down a hole).
const center = new Vec3(cx, cy, cz);
if (bot.entity.position.distanceTo(center) > 6) {
    const centerGoal = new goals.GoalNear(cx, cy, cz, 4);
    let there = await walk(centerGoal, 30);
    if (!there && bot.entity.position.y < cy - 3) {
        await skills.goToSurface(bot);
        there = await walk(centerGoal, 30);
    }
    if (!there && bot.entity.position.distanceTo(center) > radius + 4) {
        await skills.goToPosition(bot, cx, cy, cz, 4);
    }
}

let placed = 0, lit = 0, skipped = 0;
const failed = [];
const todo = chosen.slice();
const total = todo.length;
let visited = 0, nextReport = 0.25;
const nudges = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]];
while (todo.length && visited < total) {
    if (bot.interrupt_code) throw new Error(`Interrupted after placing ${placed} torches`);
    if (!creative && held() === 0) break;
    const pos = bot.entity.position;
    todo.sort((a, b) => d2(a, pos) - d2(b, pos));
    const p = todo.shift();
    visited++;
    let spot = null;
    for (const [ox, oz] of nudges) {
        const gx = p.x + ox, gz = p.z + oz;
        if ((gx - cx) ** 2 + (gz - cz) ** 2 > radius * radius) continue;
        const s = findSpot(gx, gz);
        if (s && (s.lit || !playerAt(s))) { spot = s; break; }
    }
    if (!spot) { skipped++; continue; }
    if (spot.lit) { lit++; continue; }
    const target = new Vec3(spot.x + 0.5, spot.y + 0.2, spot.z + 0.5);
    const inReach = () => bot.entity.position.offset(0, 1.62, 0).distanceTo(target) <= 4.5;
    if (!inReach()) await walk(new goals.GoalNear(spot.x, spot.y, spot.z, 2), 20);
    if (!inReach()) { failed.push(`${spot.x},${spot.y},${spot.z} (unreachable)`); continue; }
    // Re-check: a player may have moved in while walking.
    const cell = at(spot.x, spot.y, spot.z);
    if (!cell || !isOpen(cell) || playerAt(spot)) { skipped++; continue; }
    await skills.placeBlock(bot, item, spot.x, spot.y, spot.z, 'bottom');
    await skills.wait(bot, 200);
    const now = at(spot.x, spot.y, spot.z);
    if (now && torchNames.includes(now.name)) placed++;
    else failed.push(`${spot.x},${spot.y},${spot.z} (not placed)`);
    if (visited / total >= nextReport && visited < total) {
        progress(`Torches: ${placed} placed, ${visited}/${total} spots checked`);
        nextReport += 0.25;
    }
}

log(bot, `Placed ${placed} ${item}; ${lit} spots already lit, ${skipped} skipped, ${failed.length} failed${failed.length ? ': ' + failed.join('; ') : ''}${todo.length ? `, ${todo.length} left (out of torches)` : ''}.`);
if (placed + lit === 0) throw new Error(`No torches placed: ${skipped} spots unsuitable, ${failed.length} failed ${failed.join('; ')}`);
if (failed.length > placed + lit) throw new Error(`Only ${placed} torches placed; failed spots: ${failed.join('; ')}`);
if (todo.length) throw new Error(`Ran out of ${item} after placing ${placed}; ${todo.length} spots left`);