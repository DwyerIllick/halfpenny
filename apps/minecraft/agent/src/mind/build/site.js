// Picks a flat, dry, tree-free spot near the requester for a footprint, and works out leveling.
import { Vec3 } from 'vec3';

const NON_GROUND = /(_leaves|_log|_wood|short_grass|tall_grass|fern|flower|poppy|dandelion|_sapling|snow$|vine|mushroom|bush|kelp|seagrass|sugar_cane)$/;

/** Ground height (y of the top solid block) of a column, scanning down from yTop. null = unloaded or wet. */
export function groundAt(bot, x, z, yTop, yBottom) {
    for (let y = yTop; y >= yBottom; y--) {
        const b = bot.blockAt(new Vec3(x, y, z));
        if (!b) return null;
        if (b.name === 'water' || b.name === 'lava') return { y, wet: true };
        if (b.boundingBox === 'block' && !NON_GROUND.test(b.name)) return { y, wet: false };
        if (/_log$/.test(b.name)) return { y, tree: true };
    }
    return null;
}

/** Pure scoring of a candidate footprint from its column heights. Exported for tests. */
export function scoreFootprint(columns, distance) {
    if (columns.some(c => !c || c.wet || c.tree)) return null;
    const ys = columns.map(c => c.y);
    const spread = Math.max(...ys) - Math.min(...ys);
    const counts = {};
    for (const y of ys) counts[y] = (counts[y] || 0) + 1;
    const groundY = Number(Object.entries(counts).sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0]);
    const fill = ys.reduce((s, y) => s + Math.max(0, groundY - y), 0);
    const cut = ys.reduce((s, y) => s + Math.max(0, y - groundY), 0);
    return { spread, groundY, fill, cut, score: distance + spread * 4 + fill + cut * 0.5 };
}

/**
 * @param {object} opts {center: Vec3 (requester), width, depth, avoid: [Vec3], radius}
 * @returns {{x, y, z, groundY, spread, fill, cut, heights}} origin corner (x,z min), y = ground layer
 */
export function findSite(bot, { center, width, depth, avoid = [], radius = 20, maxSpread = 3 }) {
    const cx = Math.floor(center.x), cz = Math.floor(center.z), cy = Math.floor(center.y);
    const cache = new Map();
    const col = (x, z) => {
        const k = `${x},${z}`;
        if (!cache.has(k)) cache.set(k, groundAt(bot, x, z, cy + 12, cy - 16));
        return cache.get(k);
    };
    let best = null;
    for (let dx = -radius; dx <= radius; dx++) {
        for (let dz = -radius; dz <= radius; dz++) {
            const ox = cx + dx, oz = cz + dz;
            // keep a 1-block margin clear of the requester and anything in `avoid`
            if ([center, ...avoid].some(p => p && Math.floor(p.x) >= ox - 1 && Math.floor(p.x) <= ox + width && Math.floor(p.z) >= oz - 1 && Math.floor(p.z) <= oz + depth)) continue;
            const columns = [];
            for (let x = ox - 1; x <= ox + width; x++) for (let z = oz - 1; z <= oz + depth; z++) columns.push(col(x, z));
            const midDist = Math.hypot(ox + width / 2 - cx, oz + depth / 2 - cz);
            const s = scoreFootprint(columns, midDist);
            if (!s || s.spread > maxSpread) continue;
            if (!best || s.score < best.score) best = { ...s, x: ox, z: oz };
        }
    }
    if (!best) return null;
    const heights = {};
    for (let x = best.x; x < best.x + width; x++) for (let z = best.z; z < best.z + depth; z++) heights[`${x - best.x},${z - best.z}`] = col(x, z).y;
    return { x: best.x, y: best.groundY, z: best.z, groundY: best.groundY, spread: best.spread, fill: best.fill, cut: best.cut, heights };
}

/** Which way the building's front should face so it looks at the requester. */
export function facingToward(site, size, target) {
    const mx = site.x + size[0] / 2, mz = site.z + size[2] / 2;
    const dx = target.x - mx, dz = target.z - mz;
    if (Math.abs(dx) > Math.abs(dz)) return dx > 0 ? 'east' : 'west';
    return dz > 0 ? 'south' : 'north';
}
