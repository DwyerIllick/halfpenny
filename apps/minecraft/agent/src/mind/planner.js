import { PLAN } from './schemas.js';
// Turns a request into an ordered plan of skill calls (Claude, the "planner" purpose), inserting prerequisites.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import path from 'path';
import * as world from '../body/library/world.js';
import * as mc from '../utils/mcdata.js';
import { describeCarried } from '../body/self.js';
import { checkParams } from './skills/schema.js';
import { lintCheck, CHECK_OPS } from './skills/checks.js';
import { extractJSON } from './util/json.js';

export const CHECK_DOCS = `Success checks are JSON. Ops (use exactly one key per node):
{"inventory_delta":{"item":"oak_log","min":16}}  gained at least min of item ("*" globs allowed, e.g. "*_log")
{"inventory_gain_from_block":{"block":"stone","min":10}}  gained min of the block's drops (stone -> cobblestone)
{"has_item":{"item":"stone_pickaxe","min":1}}   {"lacks_item":{"item":"dirt"}}
{"near_player":{"player":"\${requester}","max":4}}   {"near_position":{"x":0,"y":64,"z":0,"max":3}}   {"moved":{"min":5}}
{"block_at":{"x":0,"y":-1,"z":0,"relative":true,"block":"cobblestone"}}  (relative = offset from where the bot started)
{"health_above":{"min":5}}   combine with {"all":[...]}, {"any":[...]}, {"not":{...}}. Use \${param} for skill params and \${requester}.`;

const FIGHTING_ON = `- It's a game: fighting players (including the requester) and mobs is allowed whenever asked. "hit me"/"punch X" = attack with {"target":{"player":"<name>"},"hits":1-3}; "fight me"/"kill X" = attack without hits, which goes on until they are dead. "with your fist" = "weapon":"fist".`;
const FIGHTING_OFF = `- Fighting players is switched off and refused by the game code. Never plan to hurt a player, trap one, or place lava, fire or TNT near one: return it as "impossible". Fighting mobs is fine.`;

const plannerSystem = (FIGHTING) => `You are the planner for Companion, a Minecraft Java bot (survival mode, mineflayer). Turn the player's request into an ordered list of skill calls.

Reply with ONE JSON object and nothing else:
{"say": "<short casual chat line acknowledging the task, <120 chars>",
 "steps": [ {"skill": "<skill name from the index>", "params": {...}, "why": "<few words>"}
          | {"new_skill": {"name": "<snake_case>", "description": "<what it does, general, reusable>", "params": {"<name>": <value for this request>}, "param_schema": {"type":"object","properties":{...},"required":[...]}, "success_check": <check or null>}, "why": "<few words>"} ],
 "impossible": null | "<why it cannot be done>",
 "question": null | "<one short question to the player>"}

Rules:
- Use only skills from the index, with params matching their schema. Item and block names are Minecraft ids (oak_log, cobblestone, stone_pickaxe).
- To get, make, craft or smelt ANY item, use ONE obtain_item step ({"item": "<id>", "count": N}): it works out tools, tables, furnaces, raw materials and fuel by itself from the game's recipes. Don't add prerequisite steps for it. Use collect_blocks only when the player wants blocks mined for their own sake (e.g. "clear these trees", "mine this ore vein").
- Prefer skills with a good success record. Avoid FLAGGED skills when another way exists.
- Only when no existing skill (or short combination) can do a needed step, add a new_skill step describing a general, reusable skill; it will be written and tested automatically. Give it a success_check.
- A floor, a straight wall, a pillar, a solid box or clearing one is one fill_blocks step for each box, never a new_skill. Place it near the one who asked, on the ground they stand on, and not where somebody stands.
- If the request needs more than 3 repetitive steps of the same skill with hand-computed coordinates (stairs, rows, patterns, walls of shapes), write one new_skill with params instead: it becomes reusable.
- Keep plans short (usually 1-8 steps). For a pure question or chat, return "steps": [].
- Coordinates: a block placed "on the ground" goes at the ground y + 1 (= feet level). Leave the requester's own block free; "next to me" means 1-2 blocks beside them.
- Make sensible assumptions for small things (e.g. "some" = 8-16, the nearest chest, any wood). Ask only when the request can mean clearly different things and a wrong guess would waste minutes of work, use up something valuable or be hard to undo: then return "question" with "steps": []. Never ask what the state, memory or conversation already tells you, and never ask twice.
- A task is only done when the world shows it. For "all", "every" or "until", plan steps that go on until it is so.
- For handing over, dropping, holding, wearing, eating, storing, riding, opening doors and fighting use the ready skills (give_player, discard, equip, unequip, consume, put_in_chest, mount, use_block, attack). Never write a new skill for these.
- Rules players gave you (in Memory) are binding: plan around them (e.g. "never dig straight down" -> no dig_down step; reach depth with a staircase or mine sideways). If a request would break a rule, follow the newer instruction from the same player, otherwise keep the rule and say so in "say".
${FIGHTING}
- When the request is something to do later or "whenever X happens", it has already been saved as a standing order: return "steps": [] and confirm in "say".

${CHECK_DOCS}`;


/** Item ids mentioned in a request, with counts: "craft 2 stone pickaxes" -> [{item:'stone_pickaxe', count:2}]. */
export function mentionedItems(request, isItem = (n) => mc.getItemId(n) != null) {
    const words = String(request).toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean);
    const found = [];
    for (let i = 0; i < words.length; i++) {
        for (let n = 3; n >= 1; n--) {
            if (i + n > words.length) continue;
            let name = words.slice(i, i + n).join('_');
            let hit = isItem(name) ? name : (name.endsWith('s') && isItem(name.slice(0, -1)) ? name.slice(0, -1) : null);
            if (hit) {
                const prev = words[i - 1];
                const count = prev && /^\d+$/.test(prev) ? Number(prev) : (prev === 'a' || prev === 'an' ? 1 : 1);
                if (!found.some(f => f.item === hit)) found.push({ item: hit, count });
                i += n - 1;
                break;
            }
        }
    }
    return found.slice(0, 3);
}

const KEEPABLE = new Set(['obtain_item', 'craft_recipe', 'smelt_item', 'collect_blocks', 'go_to_surface', 'go_to_bed', 'build_blueprint']);

export class Planner {
    constructor({ router, library, memory, cacheFile, knowledge = null, permissions = () => ({ fightPlayers: true }) }) {
        this.permissions = permissions;
        this.knowledge = knowledge;
        this.router = router;
        this.library = library;
        this.memory = memory;
        this.cacheFile = cacheFile;
        this.cache = {};
        if (cacheFile && existsSync(cacheFile)) { try { this.cache = JSON.parse(readFileSync(cacheFile, 'utf8')); } catch { this.cache = {}; } }
    }

    system() { return plannerSystem(this.permissions().fightPlayers ? FIGHTING_ON : FIGHTING_OFF); }

    static normalize(request) { return String(request).toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim(); }

    /** Cache key: the request plus which items were held when it was planned (plans assume what's in the inventory). */
    static key(request, invKey = '') { return `${Planner.normalize(request)}|${invKey}`; }

    // a copy: the executor marks steps (retry and recovery counters) and must never change the stored plan
    cached(request, invKey = '') { const c = this.cache[Planner.key(request, invKey)]; return c?.steps?.every?.(s => KEEPABLE.has(s.skill)) ? structuredClone(c) : null; }

    remember(request, plan, invKey = '') {
        // only what would come out the same any other time. Amounts, names and what was carried go stale, and a stale plan
        // is worse than a second's thought
        if (!plan?.steps?.length || !plan.steps.every(s => KEEPABLE.has(s.skill)) || !positionIndependent(plan.steps)) return;
        const clean = plan.steps.map(s => Object.fromEntries(Object.entries(s).filter(([k]) => !k.startsWith('_'))));
        this.cache[Planner.key(request, invKey)] = { steps: clean, say: plan.say, at: new Date().toISOString() };
        const keys = Object.keys(this.cache);
        if (keys.length > 200) delete this.cache[keys.sort((a, b) => this.cache[a].at.localeCompare(this.cache[b].at))[0]];
        if (this.cacheFile) { mkdirSync(path.dirname(this.cacheFile), { recursive: true }); writeFileSync(this.cacheFile, JSON.stringify(this.cache, null, 1)); }
    }

    stateText(bot, requester) {
        const lines = [];
        lines.push(`Carrying (complete and checked with the server): ${describeCarried(bot)}`);
        const p = bot.entity?.position;
        if (p) lines.push(`Position: ${Math.round(p.x)} ${Math.round(p.y)} ${Math.round(p.z)} (${bot.game?.dimension || 'overworld'}), biome ${safe(() => world.getBiomeName(bot))}`);
        lines.push(`Health ${Math.round(bot.health ?? 20)}/20, food ${Math.round(bot.food ?? 20)}/20, time of day ${bot.time?.timeOfDay ?? '?'}`);
        const rq = requester && bot.players[requester]?.entity?.position;
        if (rq) {
            const f = rq.floored();
            const ground = safe(() => bot.blockAt(f.offset(0, -1, 0))?.name);
            lines.push(`Requester ${requester} stands at block ${f.x} ${f.y} ${f.z} (feet level; the ground block under them is ${ground} at y=${f.y - 1}), facing ${facing(bot.players[requester].entity.yaw)}`);
        }
        if (p) { const f = p.floored(); lines.push(`Bot stands at block ${f.x} ${f.y} ${f.z}; ground under it: ${safe(() => bot.blockAt(f.offset(0, -1, 0))?.name)} at y=${f.y - 1}`); }
        lines.push(`Nearby blocks: ${safe(() => world.getNearbyBlockTypes(bot, 16).slice(0, 40).join(', '))}`);
        lines.push(`Nearby entities: ${safe(() => world.getNearbyEntityTypes(bot).join(', ')) || 'none'}`);
        return lines.join('\n');
    }

    craftingHints(bot, request) {
        const inv = world.getInventoryCounts(bot);
        const out = [];
        for (const { item, count } of mentionedItems(request)) {
            try {
                const plan = mc.getDetailedCraftingPlan(item, count, inv);
                if (plan && !/not craftable|no recipe/i.test(plan)) out.push(plan.slice(0, 900));
            } catch { /* not craftable */ }
        }
        return out.join('\n');
    }

    /**
     * @returns {Promise<{plan, errors}>} plan = {say, steps, impossible}
     */
    async plan({ request, requester, bot, extraContext = '', conversation = '' }) {
        const context = [
            `Skill index (name(params) — description [record]):\n${this.library.index(request)}`,
            `Current state:\n${this.stateText(bot, requester)}`,
        ];
        const hints = this.craftingHints(bot, request);
        if (hints) context.push(`Crafting plan from the game data:\n${hints}`);
        const mem = this.memory?.promptFor(requester, request, { lessons: 5, pos: bot.entity?.position });
        if (mem) context.push(`Memory:\n${mem}`);
        const limits = bot._mindConstraints?.describe();
        if (limits) context.push(`Enforced limits (the game will refuse these actions, so plan around them):\n${limits}`);
        const kn = this.knowledge?.promptFor(`${request} ${extraContext}`, 4);
        if (kn) context.push(`Minecraft knowledge (researched; trust it over guesses):\n${kn}`);
        if (conversation) context.push(`Conversation before this, for what "it" and "that" mean:\n<chat>\n${conversation}\n</chat>`);
        if (extraContext) context.push(extraContext);
        const turns = [{ role: 'user', content: `${context.join('\n\n')}\n\nRequest from ${requester}: "${request}"` }];

        let plan = null, errors = [];
        for (let attempt = 0; attempt < 2; attempt++) {
            const res = await this.router.complete('planner', { system: this.system(), turns, schema: PLAN });
            plan = res.json ?? extractJSON(res.text);
            errors = this.validate(plan);
            if (!errors.length) return { plan, errors };
            turns.push({ role: 'assistant', content: JSON.stringify(plan ?? res.text) }, { role: 'user', content: `That plan has problems:\n- ${errors.join('\n- ')}\nReply with the corrected JSON only.` });
        }
        return { plan, errors };
    }

    validate(plan) {
        const errs = [];
        if (!plan || typeof plan !== 'object') return ['reply was not a JSON object'];
        if (!Array.isArray(plan.steps)) return ['"steps" must be an array'];
        plan.steps.forEach((s, i) => {
            const n = i + 1;
            if (s.new_skill) {
                const ns = s.new_skill;
                if (!ns.description) errs.push(`step ${n}: new_skill needs a description`);
                if (ns.name && !/^[a-z][a-z0-9_]{1,47}$/.test(ns.name)) errs.push(`step ${n}: new_skill name must be snake_case`);
                if (ns.success_check) { const p = lintCheck(ns.success_check); if (p.length) errs.push(`step ${n}: success_check: ${p.join(', ')} (ops: ${CHECK_OPS.join(', ')})`); }
                return;
            }
            const entry = this.library.usable(s.skill);
            if (!entry) { errs.push(`step ${n}: unknown skill "${s.skill}"`); return; }
            const pc = checkParams(entry.meta.params, s.params || {});
            if (!pc.ok) errs.push(`step ${n} (${s.skill}): ${pc.errors.join('; ')}`);
        });
        return errs;
    }
}

/** Which items the bot holds (names only, sorted): plans made with different holdings are not interchangeable. */
export function inventoryKey(counts) {
    return Object.entries(counts || {}).filter(([, n]) => n > 0).map(([k]) => k).sort().join(',');
}

/** A cached plan is only safe to replay when no step depends on where things were at the time. */
export function positionIndependent(steps) {
    const POS_KEYS = /^(x|y|z|pos|position|block_loc|coords?|start|end|from|to|origin)$/i;
    const walk = (v) => {
        if (Array.isArray(v)) return v.every(walk);
        if (v && typeof v === 'object') return Object.entries(v).every(([k, x]) => !POS_KEYS.test(k) && walk(x));
        return true;
    };
    return steps.every(st => walk(st.params || {}));
}

function facing(yaw = 0) {
    // mineflayer yaw: 0 = north (-z), increases counter-clockwise
    const dirs = ['north (-z)', 'west (-x)', 'south (+z)', 'east (+x)'];
    return dirs[((Math.round(yaw / (Math.PI / 2)) % 4) + 4) % 4];
}

function safe(fn) { try { return fn(); } catch { return '?'; } }
