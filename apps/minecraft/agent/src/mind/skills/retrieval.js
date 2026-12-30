// Picks candidate skills for a request: BM25 over name/description/examples, weighted by success rate.

const STOP = new Set(['a', 'an', 'the', 'to', 'of', 'and', 'or', 'me', 'my', 'some', 'please', 'can', 'you', 'for', 'in', 'on', 'at', 'it', 'is', 'with', 'go', 'get']);
// "get" and "go" are too common to tell skills apart

export function tokenize(text) {
    return String(text || '').toLowerCase().replace(/[_\-]/g, ' ').replace(/[^a-z0-9 ]/g, ' ').split(/\s+/)
        .filter(t => t && !STOP.has(t)).map(stem);
}

function stem(t) {
    if (t.length > 4 && t.endsWith('ies')) return t.slice(0, -3) + 'y';
    if (t.length > 4 && t.endsWith('ing')) return t.slice(0, -3);
    if (t.length > 4 && /(x|z|ch|sh|ss)es$/.test(t)) return t.slice(0, -2); // boxes, torches
    if (t.length > 3 && t.endsWith('s') && !t.endsWith('ss')) return t.slice(0, -1);
    return t;
}

export function docText(meta) {
    return [meta.name, meta.name, meta.description, ...(meta.examples || []), meta.effects || ''].join(' ');
}

export class BM25 {
    constructor(docs, { k1 = 1.4, b = 0.75 } = {}) {
        this.k1 = k1; this.b = b;
        this.docs = docs.map(d => ({ id: d.id, tokens: tokenize(d.text) }));
        this.avgdl = this.docs.reduce((s, d) => s + d.tokens.length, 0) / Math.max(1, this.docs.length);
        this.df = new Map();
        for (const d of this.docs) for (const t of new Set(d.tokens)) this.df.set(t, (this.df.get(t) || 0) + 1);
        this.N = this.docs.length;
    }
    idf(t) {
        const df = this.df.get(t) || 0;
        return Math.log(1 + (this.N - df + 0.5) / (df + 0.5));
    }
    score(query) {
        const q = tokenize(query);
        return this.docs.map(d => {
            let s = 0;
            const tf = new Map();
            for (const t of d.tokens) tf.set(t, (tf.get(t) || 0) + 1);
            for (const t of q) {
                const f = tf.get(t) || 0;
                if (!f) continue;
                s += this.idf(t) * (f * (this.k1 + 1)) / (f + this.k1 * (1 - this.b + this.b * d.tokens.length / this.avgdl));
            }
            return { id: d.id, score: s };
        });
    }
}

/** Laplace-smoothed success rate. */
export function successRate(stats) {
    return ((stats?.successes || 0) + 1) / ((stats?.runs || 0) + 2);
}

/**
 * Ranks skills for a request. Retired skills are left out, flagged ones penalised.
 * @param {object[]} metas
 * @returns {{meta, score, bm25}[]} best first
 */
export function rankSkills(metas, request, { limit = 25 } = {}) {
    const live = metas.filter(m => m.status !== 'retired');
    const bm = new BM25(live.map(m => ({ id: m.name, text: docText(m) })));
    const scores = new Map(bm.score(request).map(s => [s.id, s.score]));
    return live.map(meta => {
        const b = scores.get(meta.name) || 0;
        let score = b * (0.5 + successRate(meta.stats));
        if (meta.status === 'flagged') score *= 0.5;
        return { meta, score, bm25: b };
    }).sort((x, y) => y.score - x.score).slice(0, limit);
}

/** One line per skill for the planner: name(params) — description [successes/runs ✓, ~time]. */
export function indexLine(meta) {
    const props = meta.params?.properties || {};
    const req = new Set(meta.params?.required || []);
    const params = Object.entries(props).map(([k, s]) => `${k}${req.has(k) ? '' : '?'}:${s.format || s.type}${s.enum ? `(${s.enum.slice(0, 6).join('|')})` : ''}`).join(', ');
    const st = meta.stats || {};
    const record = st.runs ? ` [${st.successes}/${st.runs} ok, ~${Math.round((st.avg_duration_ms || 0) / 1000)}s]` : '';
    const flag = meta.status === 'flagged' ? ' [FLAGGED: often fails]' : meta.status === 'provisional' ? ' [new]' : '';
    return `${meta.name}(${params}) — ${meta.description}${record}${flag}`;
}

/** Finds near-duplicates of a skill among others (by BM25 similarity normalised to the self-score). */
export function similarSkills(meta, others, threshold = 0.45) {
    const pool = others.filter(o => o.name !== meta.name && o.status !== 'retired');
    if (!pool.length) return [];
    const bm = new BM25([...pool, meta].map(m => ({ id: m.name, text: docText(m) })));
    const scores = bm.score(docText(meta));
    const self = scores.find(s => s.id === meta.name)?.score || 1;
    return scores.filter(s => s.id !== meta.name && s.score / self >= threshold)
        .sort((a, b) => b.score - a.score).map(s => ({ name: s.id, similarity: s.score / self }));
}
