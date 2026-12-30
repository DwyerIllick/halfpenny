// Compiles a blueprint (see dsl.js) into blocks, a bill of materials, a support-first build order and scaffolding.
// Pure functions: no Minecraft needed, so all of it is unit-tested.
import { resolveMat, validateBlueprint, MAX_BLOCKS } from './dsl.js';

export const SCAFFOLD_BLOCK = 'dirt';
const key = (x, y, z) => `${x},${y},${z}`;
const range = (a, b) => { const lo = Math.min(a, b), hi = Math.max(a, b); const r = []; for (let i = lo; i <= hi; i++) r.push(i); return r; };
const OPPOSITE = { north: 'south', south: 'north', east: 'west', west: 'east' };

/** The item needed to place a block (null = comes free with another block, e.g. a door's upper half). */
export function itemFor(name, state = {}) {
    if (name === 'air') return null;
    if (/_door$/.test(name) && state.half === 'upper') return null;
    if (/^(tall_grass|large_fern)$/.test(name) && state.half === 'upper') return null;
    if (/_wall_torch$/.test(name)) return name.replace('_wall_torch', '_torch');
    if (name === 'wall_torch') return 'torch';
    return name;
}

export function compile(bp) {
    const problems = validateBlueprint(bp);
    if (problems.length) throw new Error(`invalid blueprint: ${problems.join('; ')}`);
    const cells = new Map(); // key -> {x,y,z,name,state}
    const set = (x, y, z, name, state = undefined) => {
        if (name == null) return;
        cells.set(key(x, y, z), state ? { x, y, z, name, state } : { x, y, z, name });
        if (cells.size > MAX_BLOCKS) throw new Error(`blueprint has more than ${MAX_BLOCKS} blocks`);
    };
    const box = (from, to, fn) => { for (const x of range(from[0], to[0])) for (const y of range(from[1], to[1])) for (const z of range(from[2], to[2])) fn(x, y, z); };

    for (const p of bp.parts) {
        const mat = resolveMat(bp, p.mat);
        switch (p.op) {
            case 'floor': box([p.from[0], p.from[1], p.from[2]], [p.to[0], p.from[1], p.to[2]], (x, y, z) => set(x, y, z, mat)); break;
            case 'fill': case 'box': box(p.from, p.to, (x, y, z) => set(x, y, z, mat)); break;
            case 'clear': box(p.from, p.to, (x, y, z) => set(x, y, z, 'air')); break;
            case 'hollow_box': {
                const [x0, x1] = [Math.min(p.from[0], p.to[0]), Math.max(p.from[0], p.to[0])];
                const [y0, y1] = [Math.min(p.from[1], p.to[1]), Math.max(p.from[1], p.to[1])];
                const [z0, z1] = [Math.min(p.from[2], p.to[2]), Math.max(p.from[2], p.to[2])];
                box(p.from, p.to, (x, y, z) => set(x, y, z, (x === x0 || x === x1 || y === y0 || y === y1 || z === z0 || z === z1) ? mat : 'air'));
                break;
            }
            case 'walls': {
                const [x0, x1] = [Math.min(p.from[0], p.to[0]), Math.max(p.from[0], p.to[0])];
                const [z0, z1] = [Math.min(p.from[2], p.to[2]), Math.max(p.from[2], p.to[2])];
                const corners = p.corners ? resolveMat(bp, p.corners) : mat;
                box(p.from, p.to, (x, y, z) => {
                    const edgeX = x === x0 || x === x1, edgeZ = z === z0 || z === z1;
                    if (edgeX && edgeZ) set(x, y, z, corners);
                    else if (edgeX || edgeZ) set(x, y, z, mat);
                });
                break;
            }
            case 'door': {
                const [x, y, z] = p.at;
                const facing = p.facing || 'south';
                set(x, y, z, mat, { half: 'lower', facing });
                set(x, y + 1, z, mat, { half: 'upper', facing });
                break;
            }
            case 'window': {
                const [w, h] = p.size || [1, 1];
                const [x, y, z] = p.at;
                for (let i = 0; i < w; i++) for (let j = 0; j < h; j++) {
                    if ((p.along || 'x') === 'x') set(x + i, y + j, z, mat);
                    else set(x, y + j, z + i, mat);
                }
                break;
            }
            case 'stairs': {
                const d = { north: [0, -1], south: [0, 1], east: [1, 0], west: [-1, 0] }[p.direction || 'north'];
                const [x, y, z] = p.from;
                for (let i = 0; i < p.steps; i++) {
                    for (let h = 0; h < i; h++) set(x + d[0] * i, y + h, z + d[1] * i, resolveMat(bp, p.fill ?? p.mat).replace(/_stairs$/, '_planks'));
                    set(x + d[0] * i, y + i, z + d[1] * i, mat, /_stairs$/.test(mat) ? { facing: p.direction || 'north' } : undefined);
                }
                break;
            }
            case 'roof': {
                const y = p.from[1];
                const [x0, x1] = [Math.min(p.from[0], p.to[0]), Math.max(p.from[0], p.to[0])];
                const [z0, z1] = [Math.min(p.from[2], p.to[2]), Math.max(p.from[2], p.to[2])];
                const fill = resolveMat(bp, p.fill ?? p.mat);
                if ((p.style || 'flat') === 'flat') { box([x0, y, z0], [x1, y, z1], (x, yy, z) => set(x, yy, z, mat)); break; }
                // gable: slopes rise from the two long sides toward a ridge running along `axis`
                const alongX = (p.axis || 'x') === 'x';
                const [a0, a1] = alongX ? [z0, z1] : [x0, x1]; // across the slope
                const [b0, b1] = alongX ? [x0, x1] : [z0, z1]; // along the ridge
                const put = (a, yy, b, name, state) => alongX ? set(b, yy, a, name, state) : set(a, yy, b, name, state);
                for (let k = 0; a0 + k <= a1 - k; k++) {
                    const lo = a0 + k, hi = a1 - k, yy = y + k;
                    const faceLo = alongX ? 'south' : 'east', faceHi = alongX ? 'north' : 'west';
                    for (const b of range(b0, b1)) {
                        if (lo === hi) { put(lo, yy, b, fill); continue; }
                        put(lo, yy, b, mat, /_stairs$/.test(mat) ? { facing: faceLo } : undefined);
                        put(hi, yy, b, mat, /_stairs$/.test(mat) ? { facing: faceHi } : undefined);
                    }
                    // gable end walls between the slopes, under this layer's stairs
                    for (const a of range(lo + 1, hi - 1)) for (const b of [b0, b1]) put(a, yy, b, fill);
                }
                break;
            }
        }
    }

    const blocks = [...cells.values()];
    const solid = blocks.filter(b => b.name !== 'air');
    const bom = {};
    for (const b of solid) { const it = itemFor(b.name, b.state); if (it) bom[it] = (bom[it] || 0) + 1; }
    const { order, scaffold } = buildOrder(solid);
    const xs = solid.map(b => b.x), ys = solid.map(b => b.y), zs = solid.map(b => b.z);
    const bounds = solid.length ? { min: [Math.min(...xs), Math.min(...ys), Math.min(...zs)], max: [Math.max(...xs), Math.max(...ys), Math.max(...zs)] } : { min: [0, 0, 0], max: [0, 0, 0] };
    const clears = blocks.filter(b => b.name === 'air');
    return { name: bp.name || 'building', blocks, solid, clears, bom, order, scaffold, bounds };
}

/**
 * Support-first order: a block can be placed once it touches the ground (y <= 0) or an already placed block.
 * Doors (and other items placed as two halves) go last, so the bot never walls itself in.
 * Blocks that never get support get a scaffold column under them (placed first, removed at the end).
 */
export function buildOrder(solid) {
    const placeable = solid.filter(b => itemFor(b.name, b.state));
    const late = placeable.filter(b => /_door$/.test(b.name));
    const main = placeable.filter(b => !/_door$/.test(b.name));
    const byKey = new Map(main.map(b => [key(b.x, b.y, b.z), b]));
    const placed = new Set();
    const order = [];
    const scaffold = [];
    const scaffoldSet = new Set();
    const supported = (b) => b.y <= 0 || [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]
        .some(([dx, dy, dz]) => placed.has(key(b.x + dx, b.y + dy, b.z + dz)) || scaffoldSet.has(key(b.x + dx, b.y + dy, b.z + dz)));
    let remaining = [...main].sort((a, b) => a.y - b.y || a.x - b.x || a.z - b.z);
    while (remaining.length) {
        let progress = true;
        while (progress) {
            progress = false;
            const next = [];
            for (const b of remaining) {
                if (supported(b)) { order.push(b); placed.add(key(b.x, b.y, b.z)); progress = true; }
                else next.push(b);
            }
            remaining = next;
        }
        if (!remaining.length) break;
        // lowest unsupported block gets a scaffold column down to the ground (or to the first planned block)
        const b = remaining.reduce((m, c) => c.y < m.y ? c : m);
        for (let y = b.y - 1; y >= 1; y--) {
            const k = key(b.x, y, b.z);
            if (byKey.has(k) || scaffoldSet.has(k)) break;
            scaffold.unshift({ x: b.x, y, z: b.z, name: SCAFFOLD_BLOCK, scaffold: true });
            scaffoldSet.add(k);
        }
        if (b.y <= 1 || !scaffold.length) { order.push(b); placed.add(key(b.x, b.y, b.z)); remaining = remaining.filter(r => r !== b); }
    }
    scaffold.sort((a, b) => a.y - b.y);
    return { order: [...order, ...late.sort((a, b) => a.y - b.y)], scaffold };
}

/** Fraction of solid blueprint blocks present in the world. blockAt(x,y,z) gives the world block name at absolute coordinates. */
export function matchRatio(compiled, origin, blockAt) {
    const total = compiled.solid.length + compiled.clears.length;
    if (!total) return 1;
    let ok = 0;
    const missing = [];
    for (const b of compiled.solid) {
        const name = blockAt(origin.x + b.x, origin.y + b.y, origin.z + b.z);
        if (name === b.name) ok++;
        else missing.push(b);
    }
    for (const b of compiled.clears) {
        const name = blockAt(origin.x + b.x, origin.y + b.y, origin.z + b.z);
        if (!name || name === 'air' || name === 'cave_air') ok++;
        else missing.push(b);
    }
    return { ratio: ok / total, missing };
}

/** Rotates a blueprint so its front (the side its door faces, built facing south) faces `facing`. */
export function rotate(bp, facing = 'south') {
    const turns = { south: 0, west: 1, north: 2, east: 3 }[facing] ?? 0;
    if (!turns) return bp;
    const parts = bp.parts.map(p => JSON.parse(JSON.stringify(p)));
    const rot1 = ([x, y, z]) => [-z, y, x]; // 90° clockwise seen from above: south -> west
    const dirRot = { south: 'west', west: 'north', north: 'east', east: 'south' };
    for (let t = 0; t < turns; t++) {
        for (const p of parts) {
            for (const k of ['from', 'to', 'at']) if (p[k]) p[k] = rot1(p[k]);
            if (p.facing) p.facing = dirRot[p.facing];
            if (p.direction) p.direction = dirRot[p.direction];
            if (p.axis) p.axis = p.axis === 'x' ? 'z' : 'x';
            if (p.op === 'window' && p.at) {
                const [w] = p.size || [1, 1];
                const along = p.along || 'x';
                // keep the window's cells: its extent rotates with it
                if (along === 'x') { p.along = 'z'; } else { p.along = 'x'; p.at = [p.at[0] - (w - 1), p.at[1], p.at[2]]; }
            }
        }
    }
    // shift back so the minimum corner is at the origin again
    const pts = parts.flatMap(p => ['from', 'to', 'at'].filter(k => p[k]).map(k => p[k]));
    const mx = Math.min(...pts.map(v => v[0])), mz = Math.min(...pts.map(v => v[2]));
    for (const p of parts) for (const k of ['from', 'to', 'at']) if (p[k]) p[k] = [p[k][0] - mx, p[k][1], p[k][2] - mz];
    return { ...bp, parts };
}
