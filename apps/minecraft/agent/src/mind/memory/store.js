// Persistent memory: named places, player notes/preferences, lessons learned, build history.
// One JSON file written atomically (temp file + rename) so a crash never leaves it half-written.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs';
import path from 'path';
import { BM25 } from '../skills/retrieval.js';

export const MAX_LESSONS = 200;
export const MAX_NOTES_PER_PLAYER = 20;
export const MAX_MEMORIES = 300;

export const KINDS = ['rule', 'preference', 'fact', 'goal'];
export const SCOPES = ['global', 'player', 'task', 'area'];
export const TRIGGERS = ['idle', 'night', 'morning', 'player_join', 'gain_item', 'low_health', 'low_food'];

const empty = () => ({ places: {}, players: {}, lessons: [], builds: [], memories: [], seq: 0 });

/** When a memory with this duration ends: null (never), 'task' (with the current task), or an ISO time. */
export function expiryFor(duration, now = Date.now()) {
    const d = String(duration || 'permanent').toLowerCase().trim();
    if (!d || d === 'permanent' || d === 'forever') return null;
    if (d === 'task') return 'task';
    if (d === 'session') return new Date(now + 6 * 3600_000).toISOString();
    if (d === 'today') { const t = new Date(now); t.setHours(23, 59, 59, 0); return t.toISOString(); }
    const m = d.match(/^(minutes|hours|days)\s*:\s*(\d+(?:\.\d+)?)$/);
    if (m) return new Date(now + Number(m[2]) * { minutes: 60_000, hours: 3600_000, days: 86_400_000 }[m[1]]).toISOString();
    return null;
}
const norm = (s) => String(s || '').toLowerCase().replace(/^(the|my|our)\s+/, '').replace(/[^a-z0-9 _-]/g, '').trim();

export class MemoryStore {
    constructor(file) {
        this.file = file;
        this.data = empty();
        this.load();
    }

    load() {
        if (existsSync(this.file)) {
            try { this.data = { ...empty(), ...JSON.parse(readFileSync(this.file, 'utf8')) }; }
            catch (err) { console.warn(`[memory] unreadable ${this.file}, starting empty: ${err.message}`); }
        }
        return this;
    }

    reset() { this.data = empty(); this.save(); }

    save() {
        mkdirSync(path.dirname(this.file), { recursive: true });
        const tmp = `${this.file}.tmp-${process.pid}`;
        writeFileSync(tmp, JSON.stringify(this.data, null, 2));
        renameSync(tmp, this.file);
    }

    // places
    setPlace(name, pos, by = null, dimension = null) {
        const key = norm(name);
        if (!key) throw new Error('a place needs a name');
        this.data.places[key] = { x: Math.round(pos.x), y: Math.round(pos.y), z: Math.round(pos.z), dimension, by, at: new Date().toISOString() };
        this.save();
        return key;
    }
    getPlace(name) { return this.data.places[norm(name)] || null; }
    placeNames() { return Object.keys(this.data.places); }

    // players
    addNote(player, note) {
        const p = (this.data.players[player] ||= { notes: [], prefs: {} });
        const text = String(note).trim().slice(0, 200);
        if (!text || p.notes.some(n => n.toLowerCase() === text.toLowerCase())) return false;
        p.notes.push(text);
        p.notes = p.notes.slice(-MAX_NOTES_PER_PLAYER);
        this.save();
        return true;
    }
    notesFor(player) { return this.data.players[player]?.notes || []; }

    // memories: rules, preferences, facts and goals, each with a scope and an expiry
    /**
     * Adds a memory, or refreshes a near-duplicate. m = {kind, text, about, scope, area, topics, duration,
     * trigger, recurring, by, taskId}. Returns {id, added}.
     */
    addMemory(m, now = Date.now()) {
        const text = String(m.text || '').trim().replace(/\s+/g, ' ').slice(0, 240);
        if (text.length < 3) return { id: null, added: false };
        const kind = KINDS.includes(m.kind) ? m.kind : 'fact';
        const scope = SCOPES.includes(m.scope) ? m.scope : (m.about ? 'player' : 'global');
        const expires = m.expires_at !== undefined ? m.expires_at : expiryFor(m.duration, now);
        const trigger = m.trigger && TRIGGERS.includes(m.trigger.type) ? { type: m.trigger.type, value: m.trigger.value ?? null } : null;
        const fields = {
            kind, text, scope, about: m.about || null, by: m.by || null,
            area: scope === 'area' && m.area ? { x: Math.round(m.area.x), y: Math.round(m.area.y ?? 64), z: Math.round(m.area.z), r: Math.round(m.area.r || 16) } : null,
            topics: (Array.isArray(m.topics) ? m.topics : []).map(t => String(t).toLowerCase().slice(0, 30)).slice(0, 8),
            trigger: kind === 'goal' ? (trigger || { type: 'idle', value: null }) : null,
            recurring: kind === 'goal' ? !!m.recurring : false,
            expires_at: expires === 'task' ? null : expires,
            task_id: expires === 'task' ? (m.taskId ?? null) : null,
            constraint: kind === 'rule' && m.constraint?.type ? { type: String(m.constraint.type), ...(Array.isArray(m.constraint.blocks) && m.constraint.blocks.length ? { blocks: m.constraint.blocks.map(String).slice(0, 12) } : {}) } : null,
        };
        const dup = this.findSimilar(text, kind, fields.about);
        if (dup) {
            Object.assign(dup, fields, { updated_at: new Date(now).toISOString(), status: 'active' });
            this.save();
            return { id: dup.id, added: false };
        }
        const entry = { id: ++this.data.seq, ...fields, status: 'active', created_at: new Date(now).toISOString(), uses: 0, fired: 0 };
        this.data.memories.push(entry);
        if (this.data.memories.length > MAX_MEMORIES) {
            // drop finished ones first, then the least used facts
            const order = (x) => (x.status !== 'active' ? 0 : x.kind === 'fact' ? 1 : 2);
            this.data.memories.sort((a, b) => order(a) - order(b) || (a.uses - b.uses) || a.created_at.localeCompare(b.created_at));
            this.data.memories = this.data.memories.slice(-MAX_MEMORIES);
        }
        this.save();
        return { id: entry.id, added: true };
    }

    findSimilar(text, kind, about = null) {
        const pool = this.data.memories.filter(x => x.status === 'active' && x.kind === kind && (x.about || null) === (about || null));
        if (!pool.length) return null;
        const bm = new BM25(pool.map((x, i) => ({ id: i, text: x.text })).concat([{ id: -1, text }]));
        const scores = bm.score(text);
        const self = scores.find(s => s.id === -1).score || 1;
        const best = scores.filter(s => s.id !== -1).sort((a, b) => b.score - a.score)[0];
        return best && best.score / self > 0.6 ? pool[best.id] : null;
    }

    /** True if the text shares a meaningful word with an active memory (so it may change or cancel it). */
    touches(text) {
        const words = new Set(String(text || '').toLowerCase().match(/[a-z]{4,}/g) || []);
        const skip = new Set(['that', 'this', 'with', 'from', 'your', 'have', 'just', 'like', 'what', 'when', 'them', 'they', 'then', 'there', 'about', 'again', 'mind']);
        if (!words.size) return false;
        return this.activeMemories().some(x => (x.text.toLowerCase().match(/[a-z]{4,}/g) || []).some(w => words.has(w) && !skip.has(w)));
    }

    getMemory(id) { return this.data.memories.find(x => x.id === Number(id)) || null; }

    updateMemory(id, patch, now = Date.now()) {
        const x = this.getMemory(id);
        if (!x) return false;
        if (patch.text) x.text = String(patch.text).trim().slice(0, 240);
        if (patch.duration) { const e = expiryFor(patch.duration, now); x.expires_at = e === 'task' ? null : e; if (e === 'task') x.task_id = patch.taskId ?? null; }
        for (const k of ['kind', 'scope', 'about', 'topics', 'trigger', 'recurring']) if (patch[k] !== undefined) x[k] = patch[k];
        x.updated_at = new Date(now).toISOString();
        this.save();
        return true;
    }

    /** Marks a memory finished ('done' for goals, 'forgotten' otherwise). */
    endMemory(id, status = 'forgotten') {
        const x = this.getMemory(id);
        if (!x || x.status !== 'active') return false;
        x.status = status;
        x.ended_at = new Date().toISOString();
        this.save();
        return true;
    }

    /** Ends every memory tied to this task (scope "for this task"). */
    endTaskMemories(taskId) {
        let n = 0;
        for (const x of this.data.memories) if (x.status === 'active' && x.task_id != null && x.task_id === taskId) { x.status = 'expired'; n++; }
        if (n) this.save();
        return n;
    }

    /** Active memories, after expiring the ones past their time. */
    activeMemories(now = Date.now()) {
        let changed = false;
        for (const x of this.data.memories) {
            if (x.status === 'active' && x.expires_at && Date.parse(x.expires_at) <= now) { x.status = 'expired'; changed = true; }
        }
        if (changed) this.save();
        return this.data.memories.filter(x => x.status === 'active');
    }

    /**
     * Memories that apply here: every global and task rule, rules about the player, area rules near pos, plus the
     * facts, preferences and goals most related to the query.
     */
    relevantMemories(query = '', { player = null, pos = null, k = 8, now = Date.now() } = {}) {
        const active = this.activeMemories(now);
        const applies = (x) => x.scope === 'global' || x.scope === 'task' || (x.scope === 'player' && (!player || x.about === player || x.by === player))
            || (x.scope === 'area' && (!pos || !x.area || Math.hypot(pos.x - x.area.x, pos.z - x.area.z) <= x.area.r + 32));
        // rules and standing goals always come along; facts and preferences only when related
        // a rule a player gave holds with everyone (it's about how the bot acts), unless it's tied to an area far away
        const rules = active.filter(x => (x.kind === 'rule' && (x.scope !== 'area' || applies(x))) || (x.kind === 'goal' && applies(x))).slice(-24);
        const others = active.filter(x => x.kind !== 'rule' && x.kind !== 'goal' && applies(x));
        let picked = [];
        if (others.length) {
            const bm = new BM25(others.map((x, i) => ({ id: i, text: `${x.text} ${x.topics.join(' ')} ${x.about || ''}` })));
            const scored = bm.score(query || '').filter(s => s.score > 0).sort((a, b) => b.score - a.score).slice(0, k).map(s => others[s.id]);
            // preferences of the person asking always come along
            const prefs = others.filter(x => x.kind === 'preference' && player && x.about === player);
            picked = [...new Set([...scored, ...prefs.slice(-5)])];
        }
        const out = [...rules, ...picked];
        for (const x of out) x.uses = (x.uses || 0) + 1;
        return out;
    }

    /** One line per memory for prompts. */
    static describe(x, now = Date.now(), { ids = true } = {}) {
        const bits = [];
        if (x.about && x.scope === 'player') bits.push(`about ${x.about}`);
        if (x.scope === 'area' && x.area) bits.push(`within ${x.area.r} blocks of ${x.area.x} ${x.area.z}`);
        if (x.scope === 'task' || x.task_id != null) bits.push('until the current task ends');
        if (x.expires_at) { const h = (Date.parse(x.expires_at) - now) / 3600_000; bits.push(h < 1 ? `${Math.max(1, Math.round(h * 60))} more min` : `${Math.round(h)} more h`); }
        if (x.trigger) bits.push(`when: ${x.trigger.type}${x.trigger.value ? ` ${x.trigger.value}` : ''}${x.recurring ? ', every time' : ''}`);
        if (x.by && x.by !== x.about) bits.push(`from ${x.by}`);
        return `${ids ? `#${x.id} ` : ''}${x.text}${bits.length ? ` (${bits.join('; ')})` : ''}`;
    }

    // lessons
    addLesson(text, { skill = null, request = null, kind = 'failure' } = {}) {
        const t = String(text || '').trim().replace(/\s+/g, ' ').slice(0, 240);
        if (t.length < 8) return false;
        if (this.data.lessons.length) {
            // near-duplicate: bump it instead of adding
            const bm = new BM25(this.data.lessons.map((l, i) => ({ id: i, text: l.text })).concat([{ id: -1, text: t }]));
            const scores = bm.score(t);
            const self = scores.find(s => s.id === -1).score || 1;
            const dup = scores.filter(s => s.id !== -1).sort((a, b) => b.score - a.score)[0];
            if (dup && dup.score / self > 0.75) {
                const l = this.data.lessons[dup.id];
                l.count = (l.count || 1) + 1;
                l.at = new Date().toISOString();
                this.save();
                return false;
            }
        }
        this.data.lessons.push({ text: t, skill, request, kind, count: 1, at: new Date().toISOString() });
        if (this.data.lessons.length > MAX_LESSONS) {
            // drop the least repeated, oldest first
            this.data.lessons.sort((a, b) => (b.count - a.count) || b.at.localeCompare(a.at));
            this.data.lessons = this.data.lessons.slice(0, MAX_LESSONS);
        }
        this.save();
        return true;
    }

    relevantLessons(query, k = 5) {
        const ls = this.data.lessons;
        if (!ls.length) return [];
        const bm = new BM25(ls.map((l, i) => ({ id: i, text: `${l.text} ${l.skill || ''} ${l.request || ''}` })));
        return bm.score(query).filter(s => s.score > 0).sort((a, b) => b.score - a.score).slice(0, k).map(s => ls[s.id].text);
    }

    // builds
    addBuild(entry) {
        this.data.builds.push({ ...entry, at: new Date().toISOString() });
        this.data.builds = this.data.builds.slice(-200);
        this.save();
    }

    /** Text for prompts: rules to follow, relevant memories, places, notes about the player, and lessons. */
    promptFor(player, message = '', { lessons = 0, pos = null, ids = true } = {}) {
        const describe = (x) => MemoryStore.describe(x, Date.now(), { ids });
        const lines = [];
        const mems = this.relevantMemories(message, { player, pos });
        const rules = mems.filter(x => x.kind === 'rule');
        const goals = mems.filter(x => x.kind === 'goal');
        if (goals.length) lines.push(`Standing orders (things players asked you to do later or whenever something happens):\n${goals.map(x => '- ' + describe(x)).join('\n')}`);
        if (rules.length) lines.push(`Rules players gave you (follow them; a newer one beats an older one it contradicts):\n${rules.map(x => '- ' + describe(x)).join('\n')}`);
        const rest = mems.filter(x => x.kind !== 'rule' && x.kind !== 'goal');
        if (rest.length) lines.push(`Things you remember:\n${rest.map(x => `- [${x.kind}] ${describe(x)}`).join('\n')}`);
        const places = Object.entries(this.data.places);
        if (places.length) lines.push('Places: ' + places.slice(0, 15).map(([k, p]) => `${k} (${p.x} ${p.y} ${p.z})`).join(', '));
        const notes = this.notesFor(player);
        if (notes.length) lines.push(`About ${player}: ${notes.slice(-8).join('; ')}`);
        const builds = this.data.builds.filter(b => b.match >= 0.9).slice(-3);
        if (builds.length) lines.push('Recent builds: ' + builds.map(b => `${b.name} for ${b.requester} at ${b.origin.x} ${b.origin.y} ${b.origin.z}`).join('; '));
        if (lessons) {
            const ls = this.relevantLessons(message, lessons);
            if (ls.length) lines.push('Lessons: ' + ls.join(' | '));
        }
        return lines.join('\n');
    }
}
