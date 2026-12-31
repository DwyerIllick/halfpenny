// The diary: what was said, by whom, and what the companion did, with the time of each. It is only ever added to, kept
// as one line of JSON per entry, and looked things up in when somebody asks, by time ("last tuesday") and by words.
// Nothing here is a rule or an opinion, so it can't go wrong the way a summary can.
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs';
import path from 'path';
import { BM25 } from '../skills/retrieval.js';

export const MAX_ENTRIES = 20_000;
const HOUR = 3600_000, DAY = 24 * HOUR;
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const WORDS = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, ten: 10, 'a few': 3, 'a couple of': 2, 'a couple': 2 };

/** The stretch of time a question is about, or null. Days are the days of the computer's own clock. */
export function timeAsked(text, now = Date.now()) {
    const t = String(text).toLowerCase(), start = new Date(now); start.setHours(0, 0, 0, 0);
    const day = (back) => { const d = new Date(start); d.setDate(d.getDate() - back); const e = new Date(d); e.setDate(e.getDate() + 1); return { from: d.getTime(), to: Math.min(now, e.getTime()) }; };
    const part = (r, from, to) => ({ from: r.from + from * HOUR, to: r.from + to * HOUR });
    let m;
    if (/\blast night\b/.test(t)) return part(day(1), 18, 30);
    if (/\bday before yesterday\b/.test(t)) return day(2);
    if (/\byesterday (?:evening|night)\b/.test(t)) return part(day(1), 17, 30);
    if (/\byesterday\b/.test(t)) return day(1);
    if (/\bthis morning\b/.test(t)) return { from: start.getTime(), to: Math.min(now, start.getTime() + 12 * HOUR) };
    if (/\b(?:today|tonight|this (?:afternoon|evening))\b/.test(t)) return day(0);
    if (/\blast week\b/.test(t)) return { from: day(13).from, to: day(6).from };
    if (/\bthis week\b/.test(t)) return { from: day(6).from, to: now };
    if (/\blast month\b/.test(t)) return { from: day(60).from, to: day(20).from };
    if ((m = new RegExp(`\\b(last |on |this |past )?(${DAYS.join('|')})\\b`).exec(t))) { const back = (new Date(now).getDay() - DAYS.indexOf(m[2]) + 7) % 7 || 7; return day(back); }
    if ((m = /\b(\d+|a few|a couple of|a couple|an?|one|two|three|four|five|six|seven|ten) (minute|min|hour|day|week)s? ago\b/.exec(t))) {
        const n = Number(m[1]) || WORDS[m[1]] || 1;
        if (m[2] === 'day') return day(n);
        if (m[2] === 'week') return { from: day(n * 7 + 3).from, to: day(Math.max(0, n * 7 - 4)).from };
        const mid = now - n * (m[2] === 'hour' ? HOUR : 60_000), slack = Math.max(5 * 60_000, (now - mid) * 0.35); return { from: mid - slack, to: Math.min(now, mid + slack) };
    }
    if (/\b(?:just now|a (?:moment|minute|second) ago|earlier|recently)\b/.test(t)) return { from: now - (/earlier|recently/.test(t) ? 12 * HOUR : 10 * 60_000), to: now };
    return null;
}

export const PAST_RE = /\b(?:did (?:you|we|i|they|he|she)|have (?:you|we|i) (?:ever|already)|remember (?:when|what|how|where|who)|last time|yesterday|ago|earlier|before|what happened|who (?:said|told|asked|killed|gave)|when (?:did|was|were)|what (?:was|were|have) (?:we|you|i)|where (?:did|was|were)|left off|how long since|history|diary)\b/i;

export class Diary {
    constructor(file, { now = () => Date.now() } = {}) {
        this.file = file; this.now = now; this.entries = [];
        if (existsSync(file)) {
            // a line cut short by a crash is passed over, and the rest still counts
            for (const l of readFileSync(file, 'utf8').split('\n')) { if (!l) continue; try { const e = JSON.parse(l); if (e?.at && e.text) this.entries.push(e); } catch { /* cut short */ } }
            if (this.entries.length > MAX_ENTRIES) this.trim();
        }
    }

    trim() {
        this.entries = this.entries.slice(-Math.round(MAX_ENTRIES * 0.9));
        try { writeFileSync(`${this.file}.tmp`, this.entries.map((e) => JSON.stringify(e)).join('\n') + '\n'); renameSync(`${this.file}.tmp`, this.file); } catch (err) { console.warn('[diary] trim failed:', err.message); }
    }

    clear() { this.entries = []; try { writeFileSync(this.file, ''); } catch { /* nothing there */ } }

    /** kind: heard, said, did, task, death, world, saw */
    add(kind, text, more = {}) {
        const e = { at: this.now(), kind, ...more, text: String(text).replace(/\s+/g, ' ').trim().slice(0, 600) };
        if (!e.text) return;
        this.entries.push(e);
        try { mkdirSync(path.dirname(this.file), { recursive: true }); appendFileSync(this.file, JSON.stringify(e) + '\n'); } catch (err) { console.warn('[diary] write failed:', err.message); }
        if (this.entries.length > MAX_ENTRIES) this.trim();
    }

    /**
     * What the diary has on a question. First by the time it names and its words together, then, if that gives little,
     * by either alone. In order of time, with the lines around each find, so an answer comes with its question.
     */
    search(question, { k = 14, before = Infinity } = {}) {
        const now = this.now(), range = timeAsked(question, now), all = this.entries.filter((e) => e.at < before);
        if (/\b(?:last time|left off|last session)\b/i.test(question) && !range) return this.lastSession(k * 2);
        const words = question.replace(/\b(?:you|we|i|did|do|what|when|where|who|how|was|were|that|this|last|ago|yesterday|today|tonight|night|morning|week|days?|hours?|minutes?|remember|time|there|have|had|about|tell|know|any|just|told|said|say|ask|asked)\b/gi, ' ').replace(new RegExp(`\\b(?:${DAYS.join('|')})\\b`, 'gi'), ' ').trim();
        const inTime = range ? all.filter((e) => e.at >= range.from && e.at <= range.to) : all;
        let found = pick(inTime, words, k);
        if (range && found.length < 3) {
            // no words to go by, or none of them there: what it did in that time, over what was said
            const did = inTime.filter((e) => e.kind !== 'said' && e.kind !== 'heard'), rest = inTime.filter((e) => e.kind === 'heard');
            found = [...new Set([...found, ...spread(did, k), ...spread(rest, Math.max(4, k - did.length))])];
            if (!found.length) found = pick(all, words, k);
        }
        const at = new Map(all.map((e, i) => [e, i])), out = new Set();
        for (const e of found.slice(0, 40)) { const i = at.get(e); for (const j of [i, ...(e.kind === 'heard' ? [i + 1] : e.kind === 'said' ? [i - 1] : [])]) if (all[j] && Math.abs(all[j].at - e.at) < 120_000) out.add(all[j]); }
        return [...out].sort((a, b) => a.at - b.at);
    }

    /** The end of the visit before this one. */
    lastSession(k = 24) {
        const starts = this.entries.flatMap((e, i) => (e.kind === 'world' && e.start ? [i] : [])), end = starts.at(-1) ?? this.entries.length;
        return this.entries.slice(0, end).slice(-k);
    }

    text(entries, now = this.now()) { return entries.map((e) => `${when(e.at, now)}: ${line(e)}`).join('\n'); }
}

const pick = (entries, words, k) => {
    if (!entries.length || !/[a-z0-9]{2}/i.test(words)) return [];
    const scores = new BM25(entries.map((e, i) => ({ id: i, text: `${e.text} ${e.who ?? ''}` }))).score(words).filter((s) => s.score > 0).sort((a, b) => b.score - a.score || b.id - a.id);
    return scores.filter((s) => s.score > scores[0].score * 0.35).slice(0, k).map((s) => entries[s.id]);
};
/** Up to k of them, spread over the whole stretch. */
const spread = (list, k) => (list.length <= k ? list : Array.from({ length: k }, (_, i) => list[Math.floor(i * list.length / k)]));
export const line = (e) => (e.kind === 'heard' ? `${e.who} said: "${e.text}"` : e.kind === 'said' ? `you said: "${e.text}"` : e.text);
/** "today 14:05", "yesterday 9:12", "tuesday 3 march 18:40" */
export function when(at, now = Date.now()) {
    const d = new Date(at), n = new Date(now), days = Math.round((new Date(n).setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / DAY), clock = `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
    return days === 0 ? `today ${clock}` : days === 1 ? `yesterday ${clock}` : `${DAYS[d.getDay()]} ${d.getDate()} ${d.toLocaleString('en-US', { month: 'long' })}${d.getFullYear() !== n.getFullYear() ? ` ${d.getFullYear()}` : ''} ${clock}`;
}
