// Notes about Minecraft that come with the app: recipes, mob behaviour, ore levels, strategies.
// Retrieved by BM25 for the planner, the skill coder, the step-by-step agent and chat answers.
import { readFileSync, existsSync, readdirSync } from 'fs';
import path from 'path';
import { BM25 } from '../skills/retrieval.js';

export class KnowledgeBase {
    constructor(dir) {
        this.dir = dir;
        this.notes = [];
        this._bm = null;
    }

    load() {
        this.notes = [];
        const dir = path.join(this.dir, 'notes');
        if (!existsSync(dir)) return this;
        for (const f of readdirSync(dir).filter(f => f.endsWith('.json')).sort()) {
            try {
                const data = JSON.parse(readFileSync(path.join(dir, f), 'utf8'));
                for (const n of Array.isArray(data.notes) ? data.notes : []) {
                    if (n?.text) this.notes.push({ topic: data.topic || f.replace(/\.json$/, ''), title: n.title || '', text: n.text, tags: n.tags || [] });
                }
            } catch { /* a broken file is skipped */ }
        }
        this._bm = null;
        return this;
    }

    get size() { return this.notes.length; }

    _index() {
        if (!this._bm) this._bm = new BM25(this.notes.map((n, i) => ({ id: i, text: `${n.title} ${n.title} ${n.tags.join(' ')} ${n.topic} ${n.text}` })));
        return this._bm;
    }

    /** The k notes most related to the query. */
    search(query, k = 4) {
        if (!this.notes.length || !String(query || '').trim()) return [];
        return this._index().score(query).filter(s => s.score > 0).sort((a, b) => b.score - a.score).slice(0, k).map(s => this.notes[s.id]);
    }

    /** Prompt text: "- [title] text" lines, or '' when nothing relates. */
    promptFor(query, k = 4) {
        return this.search(query, k).map(n => `- ${n.title ? `[${n.title}] ` : ''}${n.text}`).join('\n');
    }
}

export function slug(s) {
    return String(s || 'topic').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 60) || 'topic';
}
