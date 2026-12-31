import { BASICS } from './basics.js';
// The skill library on disk: <name>.json says what a skill is, who wrote it and where it came from, and
// <name>.js holds its code. Old versions are in .versions/<name>/v<N>.{json,js}.
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync, copyFileSync, rmSync } from 'fs';
import path from 'path';
import { normalizeMeta, validateMeta, emptyStats } from './schema.js';
import { rankSkills, indexLine, successRate } from './retrieval.js';

export const RECENT_WINDOW = 5;
export const FLAG_MIN_RUNS = 3;
export const FLAG_RATE = 0.4;
export const ROLLBACK_RUNS = 3;

function atomicWrite(file, text) {
    const tmp = `${file}.tmp-${process.pid}`;
    writeFileSync(tmp, text);
    renameSync(tmp, file);
}

const BASIC = new Set(['obtain_item', 'build_blueprint', 'fill_blocks', 'take_from_chest', ...BASICS.map(b => b.name)]);

export class SkillLibrary {
    constructor(dir) {
        this.dir = dir;
        this.versionsDir = path.join(dir, '.versions');
        this.skills = new Map(); // name -> {meta, code}
        mkdirSync(this.versionsDir, { recursive: true });
    }

    load() {
        this.skills.clear();
        for (const f of readdirSync(this.dir)) {
            if (!f.endsWith('.json')) continue;
            try {
                const meta = normalizeMeta(JSON.parse(readFileSync(path.join(this.dir, f), 'utf8')));
                const codeFile = path.join(this.dir, `${meta.name}.js`);
                const code = existsSync(codeFile) ? readFileSync(codeFile, 'utf8') : null;
                this.skills.set(meta.name, { meta, code });
            } catch (err) {
                console.warn(`[skills] could not load ${f}: ${err.message}`);
            }
        }
        return this;
    }

    has(name) { return this.skills.has(name); }
    get(name) { return this.skills.get(name) || null; }
    metas() { return [...this.skills.values()].map(s => s.meta); }
    live() { return this.metas().filter(m => m.status !== 'retired' && m.enabled); }
    /** A skill that is there, switched on and not replaced by another. */
    usable(name) { const s = this.get(name); return s && s.meta.enabled && s.meta.status !== 'retired' ? s : null; }
    remove(name) {
        const s = this.get(name);
        if (!s || s.meta.kind === 'builtin') return false;
        for (const ext of ['json', 'js']) rmSync(path.join(this.dir, `${name}.${ext}`), { force: true });
        rmSync(path.join(this.versionsDir, name), { recursive: true, force: true });
        return this.skills.delete(name);
    }
    setEnabled(name, enabled) {
        const s = this.get(name);
        if (!s) return false;
        this.save({ ...s.meta, enabled }, null);
        return true;
    }

    /** Writes a skill. Throws if its metadata is invalid. Keeps the previous version when the version changes. */
    save(meta, code = null) {
        meta = normalizeMeta({ ...meta, updated_at: new Date().toISOString() });
        const problems = validateMeta(meta);
        if (problems.length) throw new Error(`invalid skill ${meta.name}: ${problems.join('; ')}`);
        const old = this.skills.get(meta.name);
        if (old && old.meta.version !== meta.version) this._archive(old.meta, old.code);
        atomicWrite(path.join(this.dir, `${meta.name}.json`), JSON.stringify(meta, null, 2) + '\n');
        if (code != null) atomicWrite(path.join(this.dir, `${meta.name}.js`), code);
        this.skills.set(meta.name, { meta, code: code ?? old?.code ?? null });
        this.onChange?.();
        return meta;
    }

    _archive(meta, code) {
        const d = path.join(this.versionsDir, meta.name);
        mkdirSync(d, { recursive: true });
        writeFileSync(path.join(d, `v${meta.version}.json`), JSON.stringify(meta, null, 2) + '\n');
        if (code != null) writeFileSync(path.join(d, `v${meta.version}.js`), code);
    }

    versionFile(name, version, ext) { return path.join(this.versionsDir, name, `v${version}.${ext}`); }

    /** Replaces a skill with a rewritten version, keeping the old one for rollback. */
    replaceWithRewrite(name, newMeta, newCode) {
        const old = this.get(name);
        if (!old) throw new Error(`no skill ${name}`);
        return this.save({
            ...newMeta, name, version: old.meta.version + 1, status: 'provisional', created_by: 'rewrite',
            stats: emptyStats(),
            rewrite: { from_version: old.meta.version, prior_rate: successRate(old.meta.stats), runs: 0, successes: 0 },
        }, newCode);
    }

    /** Puts the archived previous version back. */
    rollback(name) {
        const cur = this.get(name);
        const from = cur?.meta.rewrite?.from_version;
        if (!from) return false;
        const metaFile = this.versionFile(name, from, 'json');
        if (!existsSync(metaFile)) return false;
        const meta = JSON.parse(readFileSync(metaFile, 'utf8'));
        const codeFile = this.versionFile(name, from, 'js');
        const code = existsSync(codeFile) ? readFileSync(codeFile, 'utf8') : null;
        this._archive(cur.meta, cur.code);
        // a new version number, so history stays linear; status back to active and the bad rewrite remembered
        this.save({ ...meta, version: cur.meta.version + 1, status: 'active', rewrite: null,
            rolled_back_from: cur.meta.version, stats: { ...meta.stats, recent: [] } }, code);
        if (code != null) copyFileSync(codeFile, path.join(this.dir, `${name}.js`));
        return true;
    }

    /**
     * Records a run and applies the adaptation rules. Returns events: 'activated', 'flagged', 'rolled_back'.
     */
    recordRun(name, { ok, durationMs = 0, reason = null }) {
        const s = this.get(name);
        if (!s) return [];
        const meta = structuredClone(s.meta);
        const st = meta.stats;
        st.runs += 1;
        if (ok) st.successes += 1;
        st.avg_duration_ms = Math.round(st.avg_duration_ms + (durationMs - st.avg_duration_ms) / st.runs);
        st.recent = [...(st.recent || []), ok ? 1 : 0].slice(-10);
        if (!ok) st.last_failure = { at: new Date().toISOString(), reason: String(reason || 'unknown').slice(0, 300) };
        const events = [];
        if (meta.rewrite) {
            meta.rewrite.runs += 1;
            if (ok) meta.rewrite.successes += 1;
        }
        if (ok && meta.status === 'provisional') { meta.status = 'active'; events.push('activated'); }
        const recent = st.recent.slice(-RECENT_WINDOW);
        const recentRate = recent.reduce((a, b) => a + b, 0) / recent.length;
        if (meta.status !== 'retired' && meta.status !== 'flagged' && st.runs >= FLAG_MIN_RUNS && recentRate < FLAG_RATE) {
            meta.status = 'flagged';
            events.push('flagged');
        }
        this.save(meta, null);
        if (meta.rewrite && meta.rewrite.runs >= ROLLBACK_RUNS) {
            const newRate = (meta.rewrite.successes + 1) / (meta.rewrite.runs + 2);
            if (newRate < meta.rewrite.prior_rate && this.rollback(name)) events.push('rolled_back');
            else { const m = structuredClone(this.get(name).meta); m.rewrite = null; this.save(m, null); }
        }
        return events;
    }

    retire(name, aliasOf) {
        const s = this.get(name);
        if (!s) return;
        this.save({ ...s.meta, status: 'retired', alias_of: aliasOf }, null);
    }

    rank(request, opts) { return rankSkills(this.live(), request, opts); }

    /** The compact index for the planner: all live skills when few, else the best matches. */
    index(request, { max = 40, prefilter = 25 } = {}) {
        const live = this.live();
        // the everyday ones are always there: they are what most plans need
        const picked = live.length > max ? this.rank(request, { limit: prefilter }).map(r => r.meta) : live;
        const chosen = live.length > max ? [...new Set([...live.filter(m => BASIC.has(m.name)), ...picked])] : picked;
        return chosen.map(indexLine).join('\n');
    }
}
