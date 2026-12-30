// Draws what the companion sees by following one ray for each pixel through the blocks it knows. Plain
// JavaScript on the processor: no graphics driver, no native module, so it works wherever the app does.
// It runs in a worker thread (worker.js), so drawing never holds up the companion.
import { lookOf } from './colors.js';

const FAR = 72;
const AIR = 0, SOLID = 1, BOXES = 2, WATER = 3, PLANT = 4, GLASS = 5;

const rgb = (c) => [(c >> 16) & 255, (c >> 8) & 255, c & 255];

/** What each block state looks like, worked out once per Minecraft version. */
export function makePalette(data) {
    const palette = [];
    const shapes = data.blockCollisionShapes;
    return (state) => palette[state] ??= (() => {
        const block = data.blocksByStateId?.[state] ?? data.blocks[state >> 4];
        if (!block || /^(air|cave_air|void_air|light|barrier|structure_void|moving_piston)$/.test(block.name)) return { kind: AIR };
        const look = lookOf(block.name), entry = { ...look, rgb: rgb(look.color), side: rgb(look.side ?? look.color), speck: rgb(look.speck ?? 0) };
        if (/^(water|bubble_column|kelp|kelp_plant|seagrass|tall_seagrass)$/.test(block.name)) return { ...entry, rgb: rgb(0x3563c9), kind: WATER };
        if (/lava/.test(block.name)) return { ...entry, kind: SOLID };
        const listed = shapes?.blocks?.[block.name];
        const id = Array.isArray(listed) ? listed[state - (block.minStateId ?? 0)] : listed;
        const boxes = shapes?.shapes?.[id] ?? (block.boundingBox === 'block' ? [[0, 0, 0, 1, 1, 1]] : []);
        if (boxes.length === 1 && boxes[0].every((n, i) => n === (i < 3 ? 0 : 1))) return { ...entry, kind: look.pattern === 'glass' ? GLASS : SOLID };
        if (boxes.length) return { ...entry, kind: BOXES, boxes: boxes.map((b) => /fence|wall/.test(block.name) ? [b[0], b[1], b[2], b[3], Math.min(b[4], 1), b[5]] : b) };
        if (/torch|end_rod|candle/.test(block.name)) return { ...entry, kind: BOXES, boxes: [[0.44, 0, 0.44, 0.56, 0.62, 0.56]] };
        if (/rail|carpet|redstone_wire|petals|snow|repeater|comparator|leaf_litter/.test(block.name)) return { ...entry, kind: BOXES, boxes: [[0, 0, 0, 1, 0.07, 1]] };
        if (/button|lever|sign|banner|tripwire|plate|vine|glow_lichen|sculk_vein|portal|string/.test(block.name)) return /vine|portal/.test(block.name) ? { ...entry, kind: PLANT } : { kind: AIR };
        return { ...entry, kind: PLANT };
    })();
}

const noise = (x, y, z) => { let h = (x * 374761393 + y * 668265263 + z * 2147483647) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };

export class Renderer {
    constructor(data, width = 480, height = 300) {
        this.look = makePalette(data);
        this.width = width; this.height = height;
        this.sections = new Map();
    }

    setSection(x, y, z, states) { this.sections.set(`${x},${y},${z}`, states); }
    dropColumn(x, z) { for (const key of this.sections.keys()) { const [a, , c] = key.split(','); if (+a === x && +c === z) this.sections.delete(key); } }
    clear() { this.sections.clear(); }

    /** The sections near the eye as one flat table, so a ray needs no text keys. */
    window(eye) {
        const r = FAR / 16 | 0, side = 2 * r + 2;
        const bx = (Math.floor(eye.x) >> 4) - r, by = (Math.floor(eye.y) >> 4) - r, bz = (Math.floor(eye.z) >> 4) - r;
        const table = new Array(side ** 3).fill(null);
        for (const [key, states] of this.sections) {
            const [x, y, z] = key.split(',').map(Number), i = x - bx, j = y - by, k = z - bz;
            if (i >= 0 && j >= 0 && k >= 0 && i < side && j < side && k < side) table[(i * side + j) * side + k] = states;
        }
        return { bx, by, bz, side, table };
    }

    stateAt(w, x, y, z) {
        const i = (x >> 4) - w.bx, j = (y >> 4) - w.by, k = (z >> 4) - w.bz;
        if (i < 0 || j < 0 || k < 0 || i >= w.side || j >= w.side || k >= w.side) return 0;
        const s = w.table[(i * w.side + j) * w.side + k];
        return s ? s[((y & 15) << 8) | ((z & 15) << 4) | (x & 15)] : 0;
    }

    /** Follows one ray. Fills `hit` and returns true when it ends on something. */
    cast(w, ox, oy, oz, dx, dy, dz, far, hit, shadow = false) {
        let x = Math.floor(ox), y = Math.floor(oy), z = Math.floor(oz);
        const sx = dx > 0 ? 1 : -1, sy = dy > 0 ? 1 : -1, sz = dz > 0 ? 1 : -1;
        const tx = Math.abs(1 / dx), ty = Math.abs(1 / dy), tz = Math.abs(1 / dz);
        let mx = (dx > 0 ? x + 1 - ox : ox - x) * tx, my = (dy > 0 ? y + 1 - oy : oy - y) * ty, mz = (dz > 0 ? z + 1 - oz : oz - z) * tz;
        let t = 0, axis = 1;
        hit.water = 0; hit.glass = 0;
        for (let i = 0; i < 220 && t < far; i++) {
            const state = this.stateAt(w, x, y, z);
            if (state) {
                const look = this.look(state), kind = look.kind;
                if (kind === SOLID && (i || look.glow)) return this.landed(hit, look, t, axis, ox + dx * t, oy + dy * t, oz + dz * t, x, y, z);
                if (kind === WATER) { if (!hit.water) { hit.water = Math.max(t, 0.01); hit.waterTop = axis === 1 && dy < 0; } }
                else if (kind === GLASS && !shadow) hit.glass = look;
                else if (kind === BOXES) {
                    let best = Infinity, on = 1;
                    for (const b of look.boxes) {
                        const x1 = (x + b[0] - ox) / dx, x2 = (x + b[3] - ox) / dx, y1 = (y + b[1] - oy) / dy, y2 = (y + b[4] - oy) / dy, z1 = (z + b[2] - oz) / dz, z2 = (z + b[5] - oz) / dz;
                        const nx = Math.min(x1, x2), ny = Math.min(y1, y2), nz = Math.min(z1, z2), enter = Math.max(nx, ny, nz), leave = Math.min(Math.max(x1, x2), Math.max(y1, y2), Math.max(z1, z2));
                        if (enter <= leave && enter > 0.001 && enter < best) { best = enter; on = enter === nx ? 0 : enter === ny ? 1 : 2; }
                    }
                    if (best < far) return this.landed(hit, look, best, on, ox + dx * best, oy + dy * best, oz + dz * best, x, y, z);
                } else if (kind === PLANT && !shadow) {
                    // two crossed sheets with the gaps between blades left open
                    const lx = ox - x - 0.5, lz = oz - z - 0.5;
                    for (const s of [1, -1]) {
                        const d = dx - s * dz; if (Math.abs(d) < 1e-6) continue;
                        const at = -(lx - s * lz) / d; if (at < 0.05 || at > far) continue;
                        const u = lx + dx * at + 0.5, v = oy + dy * at - y;
                        if (u < 0.08 || u > 0.92 || v < 0 || v > 0.9) continue;
                        const blade = noise(Math.floor(u * 9) + x * 13, s + 7, z);
                        if (blade > 0.42 && v < blade) return this.landed(hit, look, at, 1, ox + dx * at, oy + dy * at, oz + dz * at, x, y, z);
                    }
                }
            }
            if (mx < my && mx < mz) { t = mx; mx += tx; x += sx; axis = 0; }
            else if (my < mz) { t = my; my += ty; y += sy; axis = 1; }
            else { t = mz; mz += tz; z += sz; axis = 2; }
        }
        return false;
    }

    landed(hit, look, t, axis, px, py, pz, bx, by, bz) {
        hit.look = look; hit.t = t; hit.axis = axis; hit.px = px; hit.py = py; hit.pz = pz; hit.bx = bx; hit.by = by; hit.bz = bz;
        return true;
    }

    /** The color of the spot a ray landed on, before light. */
    paint(hit, out) {
        const { look, axis } = hit, base = axis === 1 ? look.rgb : look.side;
        const u = axis === 0 ? hit.pz : hit.px, v = axis === 1 ? hit.pz : hit.py;
        const tu = Math.floor((u - Math.floor(u)) * 16), tv = Math.floor((v - Math.floor(v)) * 16);
        const n = noise(tu + hit.bx * 16 + axis, tv + hit.by * 16, hit.bz * 31 + axis);
        let from = base, shade = 0.9 + n * 0.2;
        switch (look.pattern) {
            case 'grass': if (axis !== 1 && tv > 11 + n * 3) from = look.rgb; break;
            case 'planks': if (tv % 4 === 0) shade *= 0.78; break;
            case 'bricks': if (tv % 8 === 0 || (tu + (tv >> 3 & 1) * 8) % 16 === 0) shade *= 0.72; break;
            case 'cobble': shade = 0.72 + noise((tu >> 2) + hit.bx * 4, (tv >> 2) + hit.by * 4, hit.bz + axis) * 0.45; break;
            case 'bark': shade = axis === 1 ? (Math.max(Math.abs(tu - 7.5), Math.abs(tv - 7.5)) | 0) % 2 ? 0.86 : 1 : 0.78 + noise(tu + hit.bx * 16, 3, hit.bz) * 0.4; break;
            case 'leaves': shade = n < 0.3 ? 0.62 : 0.82 + n * 0.3; break;
            case 'ore': if (noise((tu >> 1) + hit.bx * 8, (tv >> 1) + hit.by * 8, hit.bz + axis * 5) > 0.76) from = look.speck; break;
        }
        out[0] = from[0] * shade; out[1] = from[1] * shade; out[2] = from[2] * shade;
    }

    /**
     * @param {{eye, yaw, pitch, time, rain, bodies: {x, y, z, half, bottom, top, color}[], dimension}} scene
     * @returns {Buffer} blue, green, red, alpha for each pixel
     */
    draw({ eye, yaw, pitch, time = 6000, bodies = [], dimension = 'overworld' }) {
        const { width: W, height: H } = this, frame = Buffer.alloc(W * H * 4), w = this.window(eye);
        const angle = ((time - 6000) / 24000) * 2 * Math.PI, height = Math.cos(angle);
        const outside = /overworld/.test(dimension), day = outside ? Math.min(1, Math.max(0, height * 2.2 + 0.75)) : 0.4;
        const sun = [-Math.sin(angle), Math.max(0.25, Math.abs(height)), 0.35], length = Math.hypot(...sun);
        for (let i = 0; i < 3; i++) sun[i] /= length;
        const mix = (a, b, k) => a.map((n, i) => n + (b[i] - n) * k);
        const skyLow = outside ? mix([24, 30, 48], [186, 214, 240], day) : /nether/.test(dimension) ? [70, 24, 20] : [24, 18, 34];
        const skyHigh = outside ? mix([8, 11, 26], [104, 158, 228], day) : skyLow;
        const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
        const f = [-sy * cp, sp, -cy * cp], r = [cy, 0, -sy], u = [sy * sp, cp, cy * sp];
        const zoom = Math.tan((70 * Math.PI) / 360), aspect = W / H, hit = {}, shade = {}, c = [0, 0, 0];
        const inWater = this.look(this.stateAt(w, Math.floor(eye.x), Math.floor(eye.y), Math.floor(eye.z))).kind === WATER;
        for (let py = 0; py < H; py++) {
            const b = (1 - 2 * (py + 0.5) / H) * zoom;
            for (let px = 0; px < W; px++) {
                const a = (2 * (px + 0.5) / W - 1) * zoom * aspect;
                let dx = f[0] + r[0] * a + u[0] * b, dy = f[1] + u[1] * b, dz = f[2] + r[2] * a + u[2] * b;
                const l = Math.hypot(dx, dy, dz); dx = dx / l || 1e-9; dy = dy / l || 1e-9; dz = dz / l || 1e-9;
                let found = this.cast(w, eye.x, eye.y, eye.z, dx, dy, dz, FAR, hit), depth = found ? hit.t : FAR, light = 1;
                let body = null, face = 1;
                for (const e of bodies) {
                    const x1 = (e.x - e.half - eye.x) / dx, x2 = (e.x + e.half - eye.x) / dx, y1 = (e.y + e.bottom - eye.y) / dy, y2 = (e.y + e.top - eye.y) / dy, z1 = (e.z - e.half - eye.z) / dz, z2 = (e.z + e.half - eye.z) / dz;
                    const nx = Math.min(x1, x2), ny = Math.min(y1, y2), nz = Math.min(z1, z2), enter = Math.max(nx, ny, nz);
                    if (enter > 0.05 && enter < depth && enter <= Math.min(Math.max(x1, x2), Math.max(y1, y2), Math.max(z1, z2))) { depth = enter; body = e; face = enter === nx ? 0 : enter === ny ? 1 : 2; }
                }
                const high = Math.max(0, dy) ** 0.6;
                if (body) {
                    c[0] = body.color >> 16 & 255; c[1] = body.color >> 8 & 255; c[2] = body.color & 255;
                    light = (face === 1 ? 1 : face === 0 ? 0.74 : 0.86) * (0.5 + 0.5 * day);
                } else if (found) {
                    this.paint(hit, c);
                    if (hit.look.glow) light = 1.1;
                    else {
                        const facing = hit.axis === 1 ? (dy < 0 ? sun[1] : -sun[1]) : hit.axis === 0 ? (dx < 0 ? sun[0] : -sun[0]) : (dz < 0 ? sun[2] : -sun[2]);
                        const shadowed = facing <= 0 || (depth < 40 && this.cast(w, hit.px + (hit.axis === 0 ? -Math.sign(dx) * 0.01 : 0), hit.py + (hit.axis === 1 ? -Math.sign(dy) * 0.01 : 0), hit.pz + (hit.axis === 2 ? -Math.sign(dz) * 0.01 : 0), sun[0], sun[1], sun[2], 28, shade, true));
                        const own = hit.axis === 1 ? (dy < 0 ? 0.62 : 0.4) : hit.axis === 0 ? 0.48 : 0.55;
                        light = (own + (shadowed ? 0 : facing * 0.5)) * (0.5 + 0.6 * day);
                    }
                } else { c[0] = skyLow[0] + (skyHigh[0] - skyLow[0]) * high; c[1] = skyLow[1] + (skyHigh[1] - skyLow[1]) * high; c[2] = skyLow[2] + (skyHigh[2] - skyLow[2]) * high; }
                for (let i = 0; i < 3; i++) c[i] *= light;
                if (hit.glass && !body) for (let i = 0; i < 3; i++) c[i] = c[i] * 0.78 + hit.glass.rgb[i] * 0.22 * (0.4 + 0.6 * day);
                if (hit.water && hit.water < depth) {
                    const k = Math.min(0.92, 0.45 + (depth - hit.water) * 0.06), lit = 0.35 + 0.65 * day;
                    c[0] += (46 * lit - c[0]) * k; c[1] += (98 * lit - c[1]) * k; c[2] += (190 * lit - c[2]) * k;
                }
                const fog = inWater ? Math.min(0.9, depth / 14) : depth > 40 ? Math.min(1, (depth - 40) / (FAR - 44)) : 0, o = (py * W + px) * 4;
                const to = inWater ? [24, 58, 120] : skyLow;
                if (fog && (found || body || inWater)) for (let i = 0; i < 3; i++) c[i] += (to[i] - c[i]) * fog;
                frame[o] = Math.min(255, c[2]); frame[o + 1] = Math.min(255, c[1]); frame[o + 2] = Math.min(255, c[0]); frame[o + 3] = 255;
            }
        }
        return frame;
    }
}
