// Hard limits on how the bot acts in the world, so rules and builds are respected even when a model forgets them.
//
// Sources:
//   - rules players gave it (memory "rule" entries with a compiled constraint, or a recognized phrase):
//       no_dig_down      never break the block it's standing on ("never dig straight down")
//       no_break_area    don't break blocks within an area ("don't touch anything around my house")
//       avoid_area       don't walk into an area ("stay out of my base")
//       no_break_blocks  never break these block types ("don't break the torches / farmland")
//       no_place_area    don't place blocks within an area
//   - what it knows was built, as opposed to natural terrain:
//       its own builds (bounding boxes from the builder) and blocks players placed (seen as they appear,
//       next to a player holding that block).
//
// Enforcement happens at three choke points every skill goes through:
//   bot.dig (refuses with an error), the pathfinder's movements (forbidden breaks cost too much to plan; the
//   straight-down move is removed; avoided areas are very expensive to walk), and bot.findBlocks (protected
//   blocks are moved to the end of results, so "collect logs" takes trees before a house frame).
// A task can lift a limit when the request clearly asks for it ("dig straight down here", "tear down the hut").
import { readFileSync, writeFileSync, renameSync, existsSync, mkdirSync } from 'fs';
import path from 'path';

export const CONSTRAINT_TYPES = ['no_dig_down', 'no_break_area', 'avoid_area', 'no_break_blocks', 'no_place_area'];
export const FORBID = 10_000; // pathfinder cost for something not allowed (>= 100 means "can't dig" to it)
export const AVOID_COST = 400;
const MAX_PLAYER_BLOCKS = 30_000;

const key = (x, y, z) => `${Math.floor(x)},${Math.floor(y)},${Math.floor(z)}`;

/** Recognizes common rule phrasings without a model call. Returns a constraint or null. Pure, for tests. */
export function constraintFromText(text) {
    const t = String(text || '').toLowerCase();
    if (/\b(dig|digging|mine|mining|tunnel(l?ing)?)\b[^.]{0,20}\b(straight|directly)\s+down\b|\bstraight down\b|\bdig(ging)? down\b/.test(t)
        && /\b(never|don'?t|do not|no|stop|avoid|quit)\b/.test(t)) return { type: 'no_dig_down' };
    const blocks = t.match(/\b(?:never|don'?t|do not|no)\s+(?:break|mine|destroy|dig up|take)\s+(?:the\s+|any\s+|my\s+)?([a-z_ ]{3,30}?)s?\b(?:\s|$|[.,!])/);
    if (blocks && !/\b(house|base|build|home|stuff|things|anything)\b/.test(blocks[1])) {
        const name = blocks[1].trim().replace(/\s+/g, '_');
        return { type: 'no_break_blocks', blocks: [name] };
    }
    return null;
}

/** Whether a request explicitly asks for something a constraint forbids. Pure, for tests. */
export function requestOverrides(request, type) {
    const r = String(request || '').toLowerCase();
    if (type === 'no_dig_down') return /\b(dig|mine|go)\s+(straight\s+)?down\b|\bdig (a |an )?(hole|shaft)\b/.test(r) && !/\bdon'?t|never\b/.test(r);
    if (type === 'build') return /\b(break|destroy|tear|demolish|remove|dismantle|knock|take)\b[^.]{0,30}\b(down|apart|house|hut|build(ing)?|cabin|tower|wall|roof|it|this|that|structure|base)\b/.test(r);
    return false;
}

export class Constraints {
    constructor(mind, { file = null } = {}) {
        this.d = mind;
        this.file = file;
        this.playerBlocks = new Map(); // "x,y,z" -> {by, name, at}
        this.botPlaced = new Set();
        this.traps = []; // {x, y, z, at}: spots the bot got stuck in lately; paths steer around them
        this._dirty = false;
        this.load();
    }

    get bot() { return this.d.agent.bot; }

    load() {
        if (!this.file || !existsSync(this.file)) return;
        try {
            const data = JSON.parse(readFileSync(this.file, 'utf8'));
            for (const [k, v] of Object.entries(data.playerBlocks || {})) this.playerBlocks.set(k, v);
            for (const k of data.botPlaced || []) this.botPlaced.add(k);
        } catch { /* start fresh */ }
    }

    save() {
        if (!this.file || !this._dirty) return;
        this._dirty = false;
        try {
            mkdirSync(path.dirname(this.file), { recursive: true });
            const data = { playerBlocks: Object.fromEntries(this.playerBlocks), botPlaced: [...this.botPlaced].slice(-MAX_PLAYER_BLOCKS) };
            writeFileSync(`${this.file}.tmp`, JSON.stringify(data));
            renameSync(`${this.file}.tmp`, this.file);
        } catch (err) { console.warn('[constraints] save failed:', err.message); }
    }

    /** Active hard constraints, from memory rules. Each: {type, blocks?, area?, text, id}. Cached for 2 s:
     * the pathfinder asks for every block it considers. */
    active(now = Date.now()) {
        if (this._active && now - this._activeAt < 2000) return this._active;
        this._active = this._computeActive();
        this._activeAt = now;
        return this._active;
    }

    _computeActive() {
        const mem = this.d.extensions?.memory;
        if (!mem) return [];
        const out = [];
        for (const x of mem.activeMemories()) {
            if (x.kind !== 'rule') continue;
            const c = x.constraint && CONSTRAINT_TYPES.includes(x.constraint.type) ? x.constraint : constraintFromText(x.text);
            if (!c) continue;
            const area = c.area || x.area || null;
            if (['no_break_area', 'avoid_area', 'no_place_area'].includes(c.type) && !area) continue;
            out.push({ ...c, area, text: x.text, id: x.id });
        }
        return out;
    }

    /** The current task's request (for overrides). */
    request() { return this.d.queue?.current?.request || ''; }

    builds(now = Date.now()) {
        if (!this._builds || now - this._buildsAt > 2000) {
            this._builds = (this.d.extensions?.memory?.data.builds || []).filter(b => b.bounds);
            this._buildsAt = now;
        }
        return this._builds;
    }

    /** Why breaking this block is not allowed right now, or null if it's fine. */
    breakBlocked(block, { forPath = false } = {}) {
        if (!block?.position) return null;
        const p = block.position;
        const req = this.request();
        const label = this.d.agent?.actions?.currentActionLabel || '';
        for (const c of this.active()) {
            if (c.type === 'no_dig_down' && !forPath && !requestOverrides(req, 'no_dig_down')) {
                const me = this.bot?.entity?.position;
                if (me && Math.floor(me.x) === p.x && Math.floor(me.z) === p.z && p.y === Math.floor(me.y) - 1)
                    return `rule: ${c.text}`;
            }
            if (c.type === 'no_break_blocks' && c.blocks?.some(n => block.name === n || block.name.includes(n))) return `rule: ${c.text}`;
            if (c.type === 'no_break_area' && within(p, c.area)) return `rule: ${c.text}`;
        }
        // builds: the builder may change its own; anyone else's work needs an explicit request
        const lift = requestOverrides(req, 'build');
        if (!lift && label !== 'action:build') {
            for (const b of this.builds()) if (inBox(p, b.bounds)) return `that's part of the ${b.name || 'build'} i built${b.requester ? ` for ${b.requester}` : ''}`;
        }
        const pb = this.playerBlocks.get(key(p.x, p.y, p.z));
        if (pb && !lift) return `${pb.by} placed that block`;
        return null;
    }

    /** Remembers a spot the bot got stuck in, for 30 minutes. */
    markTrap(pos, now = Date.now()) {
        this.traps = this.traps.filter(t => now - t.at < 30 * 60_000).slice(-20);
        this.traps.push({ x: Math.floor(pos.x), y: Math.floor(pos.y), z: Math.floor(pos.z), at: now });
    }

    trapCost(p, now = Date.now()) {
        for (const t of this.traps) if (now - t.at < 30 * 60_000 && Math.abs(p.x - t.x) <= 1 && Math.abs(p.z - t.z) <= 1 && Math.abs(p.y - t.y) <= 2) return 40;
        return 0;
    }

    stepBlocked(block) {
        for (const c of this.active()) if (c.type === 'avoid_area' && within(block.position, c.area)) return `rule: ${c.text}`;
        return null;
    }

    placeBlocked(pos) {
        for (const c of this.active()) if (c.type === 'no_place_area' && within(pos, c.area)) return `rule: ${c.text}`;
        return null;
    }

    isProtected(pos) {
        return !!(this.playerBlocks.get(key(pos.x, pos.y, pos.z)) || this.builds().some(b => inBox(pos, b.bounds)));
    }

    /** Wraps the bot's dig/place/findBlocks and the pathfinder's movements. Safe to call once per bot. */
    install() {
        const bot = this.bot;
        if (!bot || bot._mindConstraints) return this;
        bot._mindConstraints = this;

        const dig = bot.dig.bind(bot);
        bot.dig = async (block, ...rest) => {
            const why = this.breakBlocked(block);
            if (why) {
                const msg = `Not breaking ${block.name} at ${block.position}: ${why}.`;
                console.log(`[constraints] ${msg}`);
                throw new Error(msg);
            }
            return dig(block, ...rest);
        };

        const place = bot.placeBlock.bind(bot);
        bot.placeBlock = async (ref, face, ...rest) => {
            const at = ref.position.plus(face);
            const why = this.placeBlocked(at);
            if (why) throw new Error(`Not placing at ${at}: ${why}.`);
            const res = await place(ref, face, ...rest);
            this.botPlaced.add(key(at.x, at.y, at.z));
            this._dirty = true;
            return res;
        };

        const find = bot.findBlocks.bind(bot);
        bot.findBlocks = (opts) => {
            const found = find(opts);
            if (!found.length || (!this.playerBlocks.size && !this.builds().length)) return found;
            const free = [], kept = [];
            for (const v of found) (this.isProtected(v) ? kept : free).push(v);
            return free.concat(kept);
        };

        if (bot.pathfinder?.setMovements) {
            const set = bot.pathfinder.setMovements.bind(bot.pathfinder);
            bot.pathfinder.setMovements = (movements) => set(this.decorate(movements));
            if (bot.pathfinder.movements) this.decorate(bot.pathfinder.movements);
        }

        // blocks players place: a solid block appears next to a player holding it
        bot.on('blockUpdate', (oldBlock, newBlock) => {
            if (!newBlock?.position) return;
            const k = key(newBlock.position.x, newBlock.position.y, newBlock.position.z);
            if (newBlock.name === 'air' || newBlock.name === 'cave_air') {
                if (this.playerBlocks.delete(k) | this.botPlaced.delete(k)) this._dirty = true;
                return;
            }
            const wasEmpty = !oldBlock || ['air', 'cave_air', 'water', 'lava', 'short_grass', 'tall_grass', 'snow', 'fern'].includes(oldBlock.name);
            if (!wasEmpty || newBlock.boundingBox !== 'block' || this.botPlaced.has(k)) return;
            const placer = this.placerOf(newBlock);
            if (!placer) return;
            this.playerBlocks.set(k, { by: placer, name: newBlock.name, at: Date.now() });
            if (this.playerBlocks.size > MAX_PLAYER_BLOCKS) this.playerBlocks.delete(this.playerBlocks.keys().next().value);
            this._dirty = true;
        });
        this._saveTimer = setInterval(() => this.save(), 15_000);
        this._saveTimer.unref?.();
        bot.once('end', () => { clearInterval(this._saveTimer); this.save(); });
        return this;
    }

    /** The player who just placed this block: within 6 blocks and holding it. */
    placerOf(block) {
        const bot = this.bot;
        const c = block.position.offset(0.5, 0.5, 0.5);
        for (const pl of Object.values(bot.players || {})) {
            const e = pl.entity;
            if (!e || pl.username === bot.username) continue;
            if (e.position.distanceTo(c) > 6) continue;
            const held = e.heldItem?.name;
            if (held && (held === block.name || block.name.startsWith(held.replace(/_slab$|_stairs$/, '')))) return pl.username;
        }
        return null;
    }

    /** Adds the limits to a pathfinder Movements object (once). */
    decorate(movements) {
        if (!movements || movements._limited) return movements;
        movements._limited = true;
        movements.exclusionAreasBreak.push((block) => (this.breakBlocked(block, { forPath: true }) ? FORBID : 0));
        movements.exclusionAreasStep.push((block) => (this.stepBlocked(block) ? AVOID_COST : 0) + (this.traps.length ? this.trapCost(block.position) : 0));
        movements.exclusionAreasPlace.push((block) => (this.placeBlocked(block.position) ? FORBID : 0));
        const moveDown = movements.getMoveDown.bind(movements);
        movements.getMoveDown = (node, neighbors) => {
            const before = neighbors.length;
            moveDown(node, neighbors);
            const added = neighbors[neighbors.length - 1];
            if (neighbors.length > before && added?.toBreak?.length && this.active().some(c => c.type === 'no_dig_down') && !requestOverrides(this.request(), 'no_dig_down'))
                neighbors.pop(); // dropping down by breaking the block underfoot = digging straight down
        };
        return movements;
    }

    /** Player-built areas, clustered by 16x16 columns, for chat context: [{by, x, z, blocks}]. */
    playerStructures(min = 12) {
        const bins = new Map();
        for (const [k, v] of this.playerBlocks) {
            const [x, , z] = k.split(',').map(Number);
            const b = `${v.by}|${Math.floor(x / 16)}|${Math.floor(z / 16)}`;
            const e = bins.get(b) || { by: v.by, sx: 0, sz: 0, blocks: 0 };
            e.sx += x; e.sz += z; e.blocks++;
            bins.set(b, e);
        }
        return [...bins.values()].filter(e => e.blocks >= min).map(e => ({ by: e.by, x: Math.round(e.sx / e.blocks), z: Math.round(e.sz / e.blocks), blocks: e.blocks }));
    }

    /** One paragraph for prompts: the hard limits in force. */
    describe() {
        const lines = this.active().map(c => `- ${c.text} (enforced: ${c.type.replace(/_/g, ' ')})`);
        const builds = this.builds().length, pb = this.playerBlocks.size;
        if (builds || pb) lines.push(`- Built things are protected from breaking: ${builds} of your builds and ${pb} blocks players placed. Natural terrain is fine to break.`);
        return lines.join('\n');
    }
}

function within(p, area) {
    if (!area) return false;
    return Math.hypot(p.x - area.x, p.z - area.z) <= (area.r || 16) && (area.y == null || Math.abs(p.y - area.y) <= Math.max(24, area.r || 16));
}

function inBox(p, b) {
    const [x0, y0, z0] = b.min, [x1, y1, z1] = b.max;
    return p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1 + 1 && p.z >= z0 && p.z <= z1;
}
