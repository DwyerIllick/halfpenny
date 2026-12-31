import { DESIGN } from '../schemas.js';
// Blueprint building pipeline: design (Claude) -> site -> gather materials (planner) -> clear/level -> place in
// support-first order with scaffolding -> verify -> repair (2 passes) -> report and remember.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import settings from '../../settings.js';
import { Vec3 } from 'vec3';
import * as skills from '../../body/library/skills.js';
import * as world from '../../body/library/world.js';
import * as mc from '../../utils/mcdata.js';
import { compile, matchRatio, rotate, SCAFFOLD_BLOCK, itemFor } from './compiler.js';
import { validateBlueprint, OPS } from './dsl.js';
import { findSite, facingToward } from './site.js';
import { extractJSON } from '../util/json.js';
import { TooTiredError } from '../model_router.js';

const TEMPLATE_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'templates');
export const MIN_MATCH = 0.9;

const DESIGN_SYSTEM = `You design buildings for a Minecraft survival bot using a JSON blueprint DSL.
Coordinates are relative: x = east, y = up, z = south. y=0 is the ground layer (floors go there), walls start at y=1. The FRONT (door side) must face south (+z, the highest z); the bot rotates it to face the player.
Ops: ${Object.entries(OPS).map(([k, v]) => `${k}: ${v}`).join('\n')}
"mat" is a palette key or a Minecraft block id. Later parts overwrite earlier ones (windows/doors cut walls; use mat "air" for open windows).
Keep it buildable in survival: common materials (planks, logs, cobblestone, stone_bricks, glass_pane, *_stairs, *_door). For an ordinary house stay within 13x13 and 16 high. When asked for something big, impressive or detailed, go up to 48x48 and 48 high.

Reply with ONE JSON object only, either
  {"template": "<name>", "palette": {<overrides, optional>}, "name": "<short name>"}   (reuse a template, e.g. a birch hut = hut with birch palette)
or
  {"blueprint": {"name": "...", "palette": {...}, "parts": [...]}}`;

export class Builder {
    /** Mid-build chatter: kept to the log while a player asked for quiet. */
    progress(text) { (this.d.progress ?? this.d.say).call(this.d, text); }

    constructor(mind) {
        this.d = mind;
        this.designDir = path.join(settings.dataDir, 'designs');
    }

    get bot() { return this.d.agent.bot; }

    templates() {
        const out = {};
        for (const dir of [TEMPLATE_DIR, this.designDir]) {
            if (!existsSync(dir)) continue;
            for (const f of readdirSync(dir).filter(f => f.endsWith('.json'))) {
                try { out[f.replace(/\.json$/, '')] = JSON.parse(readFileSync(path.join(dir, f), 'utf8')); } catch { /* skip broken */ }
            }
        }
        return out;
    }

    /** Turns a description (and optional template) into a validated blueprint. */
    async design({ description, template }) {
        const templates = this.templates();
        const isBlock = (n) => mc.getBlockId(n) != null;
        const byKeyword = () => {
            const t = template && templates[template] ? template
                : Object.keys(templates).find(k => new RegExp(`\\b${k.replace(/_/g, '[ -]?')}`, 'i').test(description))
                ?? (/house|home/i.test(description) ? 'cabin' : 'hut');
            return { bp: templates[t], template: t };
        };
        const direct = plainTemplateRequest(description, templates, template);
        if (direct) return { bp: templates[direct], template: direct };
        const list = Object.entries(templates).map(([k, t]) => `- ${k}: ${t.description || t.name} palette ${JSON.stringify(t.palette)}`).join('\n');
        const turns = [{ role: 'user', content: `Templates:\n${list}\n\nBuild request: "${description}"${template ? ` (suggested template: ${template})` : ''}` }];
        try {
            for (let attempt = 0; attempt < 2; attempt++) {
                const res = await this.d.router.complete('blueprint', { system: DESIGN_SYSTEM, turns, schema: DESIGN });
                const j = res.json ?? extractJSON(res.text);
                let bp = null, t = null;
                if (j?.template && templates[j.template]) {
                    t = j.template;
                    bp = { ...templates[t], name: j.name || templates[t].name, palette: { ...templates[t].palette, ...(j.palette || {}) } };
                } else if (j?.blueprint) bp = j.blueprint;
                const errs = bp ? validateBlueprint(bp, isBlock) : ['reply had neither "template" nor "blueprint"'];
                if (!errs.length) { try { compile(bp); return { bp, template: t }; } catch (err) { errs.push(err.message); } }
                turns.push({ role: 'assistant', content: res.text }, { role: 'user', content: `Problems:\n- ${errs.join('\n- ')}\nReply with corrected JSON only.` });
            }
        } catch (err) {
            if (!(err instanceof TooTiredError)) console.warn('[build] design failed:', err.message);
        }
        return byKeyword(); // tired or unparseable: fall back to the closest template
    }

    /** Full pipeline, run by the executor in place of a plain skill step. */
    async pipeline(task, step, executor) {
        const started = Date.now();
        const bot = this.bot;
        const requester = task.requester;
        const fail = (error) => ({ ok: false, error, durationMs: Date.now() - started, noReplan: true });

        const { bp: rawBp, template } = await this.design(step.params || {});
        const pre = compile(rawBp);
        const size = [pre.bounds.max[0] + 1, pre.bounds.max[1] + 1, pre.bounds.max[2] + 1];
        const side = Math.max(size[0], size[2]);
        const center = bot.players[requester]?.entity?.position || bot.entity.position;
        const site = findSite(bot, { center, width: side, depth: side, avoid: [bot.entity.position] });
        if (!site) return fail('no flat dry spot nearby (within 20 blocks) to build on');
        const facing = facingToward(site, [side, 0, side], center);
        const bp = rotate(rawBp, facing);
        const compiled = compile(bp);
        const origin = { x: site.x, y: site.y, z: site.z };
        // foundation: dirt under the floor where the ground dips
        const foundation = [];
        for (const [k, h] of Object.entries(site.heights)) {
            const [x, z] = k.split(',').map(Number);
            for (let y = h + 1 - site.y; y < 0; y++) foundation.push({ x, y, z, name: SCAFFOLD_BLOCK, foundation: true });
        }
        const need = { ...compiled.bom };
        const dirtNeeded = foundation.length + compiled.scaffold.length;
        if (dirtNeeded) need[SCAFFOLD_BLOCK] = (need[SCAFFOLD_BLOCK] || 0) + dirtNeeded;
        const name = bp.name || compiled.name;
        this.d.say(`building a ${name} at ${origin.x} ${origin.y} ${origin.z}, facing ${facing} (${compiled.solid.length} blocks)`);

        // gather what's missing, via the normal planner + skills
        const missing = this.missingItems(need);
        if (Object.keys(missing).length) {
            this.d.say(`need ${Object.entries(missing).map(([k, n]) => `${n} ${k.replace(/_/g, ' ')}`).join(', ')} first`);
            const r = await this.gather(task, missing, executor);
            if (!r.ok) return fail(`couldn't get the materials: ${r.error}`);
        }
        if (task.cancelled) return { ok: false, cancelled: true };

        // standing near one spot while placing is normal here, not being stuck
        bot.modes.pause('unstuck');
        try {
            for (let attempt = 0; attempt < 4; attempt++) {
                const res = await this.d.agent.actions.runAction('action:build', () => this.construct(task, compiled, origin, foundation), { timeout: 60 });
                if (task.cancelled) return { ok: false, cancelled: true };
                if (!res.interrupted) break;
                // a mode (self-defense, eating...) or come-here took over: wait, then carry on where we left off
                await this.d.queue.waitUntilResumed(task);
                await executor.waitForIdle(task);
                if (task.cancelled) return { ok: false, cancelled: true };
                this.progress('back to building');
            }
        } finally {
            bot.modes.unpause('unstuck');
        }
        const { ratio, missing: stillMissing } = matchRatio(compiled, origin, (x, y, z) => this.blockName(x, y, z));
        const pct = Math.round(ratio * 100);
        const box = { min: compiled.bounds.min.map((v, i) => v + [origin.x, origin.y, origin.z][i]), max: compiled.bounds.max.map((v, i) => v + [origin.x, origin.y, origin.z][i]) };
        this.d.extensions.memory?.addBuild({ name, template, requester, origin, facing, bounds: box, by: 'bot', match: Number(ratio.toFixed(3)), blocks: compiled.solid.length });
        if (ratio >= MIN_MATCH) {
            if (!template) this.saveDesign(bp);
            this.d.extensions.memory?.setPlace(`${requester}'s ${name}`.slice(0, 40), new Vec3(origin.x + 1, origin.y + 1, origin.z + 1), requester);
            this.d.say(`built it! ${pct}% matches the plan`);
            return { ok: true, durationMs: Date.now() - started, ratio, announced: true, told: `built the ${name} at ${origin.x} ${origin.y} ${origin.z}: checked block by block, ${pct}% of it stands as planned${ratio < 1 && stillMissing.length ? ` (not right: ${summarize(stillMissing)})` : ''}` };
        }
        const what = summarize(stillMissing);
        return fail(`only ${pct}% matches the plan (missing: ${what})`);
    }

    missingItems(need) {
        const inv = world.getInventoryCounts(this.bot);
        const out = {};
        for (const [item, n] of Object.entries(need)) {
            const short = n - (inv[item] || 0);
            if (short > 0) out[item] = short;
        }
        return out;
    }

    /** Plans and runs gathering steps (top-level, through the executor) until the inventory covers `missing`. */
    async gather(task, missing, executor) {
        for (let round = 0; round < 2; round++) {
            const list = Object.entries(missing).map(([k, n]) => `${n} ${k}`).join(', ');
            const req = `Get these items into your inventory, gathering raw materials and crafting as needed: ${list}`;
            let plan;
            try {
                const r = await this.d.planner.plan({ request: req, requester: task.requester, bot: this.bot });
                if (r.errors.length) return { ok: false, error: r.errors[0] };
                plan = r.plan;
            } catch (err) { return { ok: false, error: err.message }; }
            if (plan.impossible) return { ok: false, error: plan.impossible };
            for (const s of plan.steps) {
                if (task.cancelled) return { ok: false, error: 'stopped' };
                const res = await executor.runStep(task, s);
                if (!res.ok) { await executor.writeLesson(req, s.skill || 'new skill', res); break; }
            }
            missing = this.missingItems(missing);
            if (!Object.keys(missing).length) return { ok: true };
            this.progress(`still short on ${Object.entries(missing).map(([k, n]) => `${n} ${k.replace(/_/g, ' ')}`).join(', ')}, going again`);
        }
        return { ok: false, error: `still missing ${Object.entries(missing).map(([k, n]) => `${n} ${k}`).join(', ')}` };
    }

    blockName(x, y, z) {
        try { return this.bot.blockAt(new Vec3(x, y, z))?.name ?? null; } catch { return null; }
    }

    async construct(task, compiled, origin, foundation) {
        const bot = this.bot;
        const abs = (b) => ({ x: origin.x + b.x, y: origin.y + b.y, z: origin.z + b.z });
        const stop = () => bot.interrupt_code || task.cancelled;
        // 1. clear: everything in the footprint above the ground that the plan doesn't want, plus planned clears
        const want = new Map(compiled.solid.map(b => [`${b.x},${b.y},${b.z}`, b.name]));
        const [mx, my, mz] = compiled.bounds.max;
        const toClear = [];
        for (let y = Math.max(my + 1, 1); y >= 0; y--) for (let x = 0; x <= mx; x++) for (let z = 0; z <= mz; z++) {
            const name = this.blockName(origin.x + x, origin.y + y, origin.z + z);
            const w = want.get(`${x},${y},${z}`);
            if (!name || name === 'air' || name === 'cave_air' || name === w) continue;
            if (y === 0 && !w) continue; // ground outside the floor plan stays
            toClear.push({ x, y, z });
        }
        if (toClear.length) this.progress(`clearing ${toClear.length} blocks`);
        for (const c of toClear) {
            if (stop()) return;
            const p = abs(c);
            await skills.breakBlockAt(bot, p.x, p.y, p.z);
        }
        // 2. place: foundation, scaffolding, then the building in support order (doors last)
        const queue = [...foundation, ...compiled.scaffold, ...compiled.order];
        let done = 0, lastPct = 0;
        const placeAll = async (blocks) => {
            for (const b of blocks) {
                if (stop()) return;
                const p = abs(b);
                const cur = this.blockName(p.x, p.y, p.z);
                if (cur === b.name) { done++; continue; }
                const item = itemFor(b.name, b.state) || b.name;
                if (!(world.getInventoryCounts(bot)[item] > 0)) continue; // ran out: repair pass reports it
                if (cur && cur !== 'air' && cur !== 'cave_air' && cur !== 'water') await skills.breakBlockAt(bot, p.x, p.y, p.z);
                await skills.placeBlock(bot, b.name, p.x, p.y, p.z, 'bottom', true);
                done++;
                const pct = Math.floor((done / queue.length) * 4) * 25;
                if (pct > lastPct && pct < 100) { lastPct = pct; this.progress(`build ${pct}% done`); }
            }
        };
        await placeAll(queue);
        // 3. repair passes for whatever didn't land
        for (let pass = 0; pass < 2 && !stop(); pass++) {
            const { missing } = matchRatio(compiled, origin, (x, y, z) => this.blockName(x, y, z));
            if (!missing.length) break;
            for (const m of missing.filter(m => m.name === 'air')) { const p = abs(m); await skills.breakBlockAt(bot, p.x, p.y, p.z); }
            const order = compiled.order.filter(b => missing.some(m => m.x === b.x && m.y === b.y && m.z === b.z));
            await placeAll(order);
        }
        // 4. take the scaffolding down, top first
        for (const s of [...compiled.scaffold].reverse()) {
            if (stop()) return;
            const p = abs(s);
            if (this.blockName(p.x, p.y, p.z) === SCAFFOLD_BLOCK) await skills.breakBlockAt(bot, p.x, p.y, p.z);
        }
    }

    saveDesign(bp) {
        try {
            mkdirSync(this.designDir, { recursive: true });
            const slug = String(bp.name || 'design').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40) || 'design';
            writeFileSync(path.join(this.designDir, `user_${slug}.json`), JSON.stringify({ ...bp, description: bp.description || `custom design: ${bp.name}` }, null, 2));
        } catch (err) { console.warn('[build] could not save design:', err.message); }
    }
}

const FILLER = new Set(['a', 'an', 'the', 'me', 'us', 'my', 'our', 'small', 'little', 'tiny', 'simple', 'basic', 'quick', 'cozy', 'nice', 'please', 'build', 'make', 'some', 'kind', 'of', 'one', 'here', 'there', 'near', 'next', 'to', 'by', 'for']);

/** The template to use without asking Claude: the request names it and adds nothing its palette doesn't already have. */
export function plainTemplateRequest(description, templates, suggested = null) {
    const words = String(description || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(w => w && !FILLER.has(w));
    const names = Object.keys(templates).filter(k => !k.startsWith('user_') || suggested === k);
    const hit = (suggested && templates[suggested]) ? suggested
        : names.find(k => k.split('_').every(part => words.some(w => w === part || w === part + 's' || (part === 'two' && w === '2'))));
    if (!hit) return null;
    const own = new Set([...hit.split('_'), 'story', 'storey', '2', 'house', 'home']);
    const palette = Object.values(templates[hit].palette || {}).join(' ').replace(/_/g, ' ').split(' ');
    return words.every(w => own.has(w) || palette.includes(w)) ? hit : null;
}

function summarize(missing) {
    const c = {};
    for (const m of missing) c[m.name] = (c[m.name] || 0) + 1;
    return Object.entries(c).slice(0, 4).map(([k, n]) => `${n} ${k}`).join(', ') || 'nothing';
}
