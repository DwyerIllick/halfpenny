// Blueprint DSL: a JSON description of a building in coordinates relative to its origin corner.
// x = east, y = up, z = south. y=0 is the ground layer (a floor replaces the ground blocks); walls start at y=1.
//
// { "name": "small oak hut", "palette": {"wall":"oak_planks", ...},
//   "parts": [ {"op":"floor","mat":"floor","from":[0,0,0],"to":[4,0,4]}, ... ] }
//
// "mat" is a palette key or a block id. Later parts overwrite earlier ones (windows and doors cut walls).

export const OPS = {
    floor: 'fill the rectangle from..to at y=from[1] (to[1] ignored)',
    fill: 'solid box from..to',
    box: 'alias of fill',
    hollow_box: 'box shell (walls, floor and ceiling), empty inside',
    walls: 'perimeter of the rectangle from..to on every layer; optional "corners" material for the 4 corner columns',
    clear: 'air in the box from..to (no mat)',
    door: '"at" = lower half position, "facing" north|south|east|west; places both halves, counts as 1 item',
    window: '"at" = lower-left position, "size" [w,h] (default [1,1]), "along" "x"|"z" (default x)',
    roof: '"style" "gable"|"flat"; from..to footprint (y of from = first roof layer). gable: "axis" "x"|"z" = ridge direction, "mat" = stairs, "fill" = gable ends and ridge',
    stairs: 'a solid staircase: "from", "direction" north|south|east|west, "steps"',
};

const DIRS = ['north', 'south', 'east', 'west'];
const isVec = (v) => Array.isArray(v) && v.length === 3 && v.every(Number.isInteger);
export const MAX_DIM = 64;
export const MAX_BLOCKS = 15_000;

export function resolveMat(bp, mat) {
    if (mat == null) return null;
    const name = bp.palette?.[mat] ?? mat;
    return String(name).replace(/^minecraft:/, '');
}

/** Returns a list of problems (empty when valid). isBlock(name) optionally checks block ids. */
export function validateBlueprint(bp, isBlock = null) {
    const errs = [];
    if (!bp || typeof bp !== 'object') return ['blueprint must be an object'];
    if (!Array.isArray(bp.parts) || !bp.parts.length) errs.push('"parts" must be a non-empty array');
    if (bp.palette && typeof bp.palette !== 'object') errs.push('"palette" must be an object');
    (bp.parts || []).forEach((p, i) => {
        const at = `part ${i + 1} (${p?.op})`;
        if (!p || !OPS[p.op]) { errs.push(`part ${i + 1}: unknown op "${p?.op}" (ops: ${Object.keys(OPS).join(', ')})`); return; }
        if (['floor', 'fill', 'box', 'hollow_box', 'walls', 'clear', 'roof'].includes(p.op)) {
            if (!isVec(p.from) || !isVec(p.to)) { errs.push(`${at}: "from" and "to" must be [x,y,z] integers`); return; }
            for (let k = 0; k < 3; k++) if (Math.abs(p.to[k] - p.from[k]) >= MAX_DIM) errs.push(`${at}: larger than ${MAX_DIM} blocks`);
        }
        if (['door', 'window'].includes(p.op) && !isVec(p.at)) errs.push(`${at}: "at" must be [x,y,z] integers`);
        if (p.op === 'stairs' && (!isVec(p.from) || !Number.isInteger(p.steps) || p.steps < 1 || p.steps > MAX_DIM)) errs.push(`${at}: needs "from" [x,y,z] and integer "steps"`);
        const dir = p.op === 'door' ? p.facing : p.op === 'stairs' ? p.direction : null;
        if (dir && !DIRS.includes(dir)) errs.push(`${at}: direction must be one of ${DIRS.join(', ')}`);
        if (p.op === 'roof' && !['gable', 'flat'].includes(p.style || 'flat')) errs.push(`${at}: style must be gable or flat`);
        if (p.op === 'roof' && p.style === 'gable' && p.axis && !['x', 'z'].includes(p.axis)) errs.push(`${at}: axis must be x or z`);
        if (p.op === 'window' && p.along && !['x', 'z'].includes(p.along)) errs.push(`${at}: along must be x or z`);
        if (p.op !== 'clear') {
            if (p.mat == null) errs.push(`${at}: needs "mat"`);
            for (const m of [p.mat, p.corners, p.fill].filter(m => m != null)) {
                const name = resolveMat(bp, m);
                if (isBlock && name !== 'air' && !isBlock(name)) errs.push(`${at}: "${m}" -> "${name}" is not a block`);
            }
        }
    });
    return errs;
}
