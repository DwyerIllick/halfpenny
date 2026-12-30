// Programmatic success checks: a small declarative language evaluated on before/after snapshots of the
// bot's state. Declarative so that checks written by the model are safe to run and easy to test.
//
//   { "all": [ {"inventory_delta": {"item": "${wood}_log", "min": "${count}"}}, {"near_player": {"player": "${requester}", "max": 4}} ] }
//
// Ops: inventory_delta, inventory_gain_from_block, has_item, lacks_item, near_player, near_position, moved,
//      block_at, blocks_match_blueprint, health_above, all, any, not.
import { substitute } from './schema.js';

export const CHECK_OPS = ['inventory_delta', 'inventory_gain_from_block', 'has_item', 'lacks_item', 'near_player',
    'near_position', 'moved', 'block_at', 'blocks_match_blueprint', 'health_above', 'all', 'any', 'not'];

/** What a check can look at, taken from the live bot. */
export function snapshot(bot, { inventoryCounts }) {
    const pos = bot.entity?.position;
    const players = {};
    for (const [name, p] of Object.entries(bot.players || {})) {
        if (p.entity?.position) players[name] = { x: p.entity.position.x, y: p.entity.position.y, z: p.entity.position.z };
    }
    return {
        at: Date.now(),
        inventory: inventoryCounts(bot),
        position: pos ? { x: pos.x, y: pos.y, z: pos.z } : null,
        health: bot.health ?? 20,
        food: bot.food ?? 20,
        players,
        dimension: bot.game?.dimension ?? null,
    };
}

const globRe = (g) => new RegExp('^' + String(g).split('*').map(s => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$');

function countItems(inv, item) {
    const items = Array.isArray(item) ? item : [item];
    let n = 0;
    for (const it of items) {
        if (String(it).includes('*')) {
            const re = globRe(it);
            for (const [k, v] of Object.entries(inv || {})) if (re.test(k)) n += v;
        } else n += inv?.[it] || 0;
    }
    return n;
}

const dist = (a, b) => (a && b) ? Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) : Infinity;
const num = (v, d = 0) => (v === undefined || v === null || isNaN(Number(v))) ? d : Number(v);

/**
 * @param {object} check - the check, before ${} substitution.
 * @param {object} ctx - {before, after, params, blockAt(x,y,z) -> name|null, blockDrops(name) -> item names, blueprintMatch() -> 0..1}
 * @returns {{pass: boolean, details: string[]}}
 */
export function evaluateCheck(check, ctx) {
    if (check == null) return { pass: true, details: ['no check'] };
    return evalNode(substitute(check, ctx.params || {}), ctx);
}

function evalNode(node, ctx) {
    if (!node || typeof node !== 'object') return { pass: false, details: [`bad check node: ${JSON.stringify(node)}`] };
    const keys = Object.keys(node);
    if (keys.length !== 1) return { pass: false, details: [`check node must have one op, got ${keys.join(',')}`] };
    const op = keys[0];
    const a = node[op];
    const { before, after } = ctx;
    switch (op) {
        case 'all': {
            const rs = (a || []).map(n => evalNode(n, ctx));
            return { pass: rs.every(r => r.pass), details: rs.flatMap(r => r.details) };
        }
        case 'any': {
            const rs = (a || []).map(n => evalNode(n, ctx));
            return { pass: rs.some(r => r.pass), details: rs.flatMap(r => r.details) };
        }
        case 'not': {
            const r = evalNode(a, ctx);
            return { pass: !r.pass, details: r.details.map(d => `NOT(${d})`) };
        }
        case 'inventory_delta': {
            const gained = countItems(after.inventory, a.item) - countItems(before.inventory, a.item);
            const min = num(a.min, 1);
            return { pass: gained >= min, details: [`gained ${gained} ${a.item} (need ${min})`] };
        }
        case 'inventory_gain_from_block': {
            const drops = ctx.blockDrops ? ctx.blockDrops(a.block) : [a.block];
            const items = [...new Set([a.block, ...drops])];
            const gained = countItems(after.inventory, items) - countItems(before.inventory, items);
            const min = num(a.min, 1);
            return { pass: gained >= min, details: [`gained ${gained} from ${a.block} (${items.join('/')}, need ${min})`] };
        }
        case 'has_item': {
            const have = countItems(after.inventory, a.item);
            const min = num(a.min, 1);
            return { pass: have >= min, details: [`has ${have} ${a.item} (need ${min})`] };
        }
        case 'lacks_item': {
            const have = countItems(after.inventory, a.item);
            return { pass: have === 0, details: [`has ${have} ${a.item} (need 0)`] };
        }
        case 'near_player': {
            const d = dist(after.position, after.players?.[a.player]);
            const max = num(a.max, 4);
            return { pass: d <= max, details: [`distance to ${a.player} ${d === Infinity ? 'unknown' : d.toFixed(1)} (max ${max})`] };
        }
        case 'near_position': {
            const d = dist(after.position, { x: num(a.x), y: num(a.y), z: num(a.z) });
            const max = num(a.max, 3);
            return { pass: d <= max, details: [`distance to ${a.x},${a.y},${a.z} is ${d.toFixed(1)} (max ${max})`] };
        }
        case 'moved': {
            const d = dist(before.position, after.position);
            const min = num(a.min, 1);
            return { pass: d >= min, details: [`moved ${d.toFixed(1)} (need ${min})`] };
        }
        case 'block_at': {
            const origin = a.relative ? before.position : { x: 0, y: 0, z: 0 };
            const x = Math.floor(num(a.x) + (a.relative ? origin.x : 0));
            const y = Math.floor(num(a.y) + (a.relative ? origin.y : 0));
            const z = Math.floor(num(a.z) + (a.relative ? origin.z : 0));
            const found = ctx.blockAt ? ctx.blockAt(x, y, z) : null;
            const wanted = Array.isArray(a.block) ? a.block : [a.block];
            const pass = found != null && wanted.some(w => globRe(w).test(found));
            return { pass, details: [`block at ${x},${y},${z} is ${found ?? 'unknown'} (want ${wanted.join('|')})`] };
        }
        case 'blocks_match_blueprint': {
            const ratio = ctx.blueprintMatch ? ctx.blueprintMatch() : 0;
            const min = num(a.min_ratio, 0.9);
            return { pass: ratio >= min, details: [`blueprint match ${(ratio * 100).toFixed(0)}% (need ${(min * 100).toFixed(0)}%)`] };
        }
        case 'health_above': {
            const min = num(a.min, 1);
            return { pass: after.health > min, details: [`health ${after.health} (need > ${min})`] };
        }
        default:
            return { pass: false, details: [`unknown check op "${op}"`] };
    }
}

/** Problems with a check's structure (unknown ops), for validating model-written checks. */
export function lintCheck(check) {
    const problems = [];
    const walk = (n) => {
        if (!n || typeof n !== 'object' || Array.isArray(n)) { problems.push(`bad node ${JSON.stringify(n)}`); return; }
        const keys = Object.keys(n);
        if (keys.length !== 1) { problems.push(`node with ${keys.length} ops`); return; }
        const op = keys[0];
        if (!CHECK_OPS.includes(op)) problems.push(`unknown op ${op}`);
        if (op === 'all' || op === 'any') (Array.isArray(n[op]) ? n[op] : [problems.push(`${op} needs an array`)]).forEach(c => typeof c === 'object' && walk(c));
        if (op === 'not') walk(n[op]);
    };
    if (check != null) walk(check);
    return problems;
}

/** A short text diff of two snapshots, for the critic and lessons. */
export function describeDiff(before, after) {
    const lines = [];
    const keys = new Set([...Object.keys(before.inventory || {}), ...Object.keys(after.inventory || {})]);
    const inv = [];
    for (const k of keys) {
        const d = (after.inventory[k] || 0) - (before.inventory[k] || 0);
        if (d) inv.push(`${d > 0 ? '+' : ''}${d} ${k}`);
    }
    lines.push(`inventory change: ${inv.length ? inv.join(', ') : 'none'}`);
    if (before.position && after.position) {
        const f = (p) => `${Math.round(p.x)},${Math.round(p.y)},${Math.round(p.z)}`;
        lines.push(`position: ${f(before.position)} -> ${f(after.position)} (moved ${dist(before.position, after.position).toFixed(1)})`);
    }
    lines.push(`health: ${before.health} -> ${after.health}, food: ${before.food} -> ${after.food}`);
    return lines.join('\n');
}
