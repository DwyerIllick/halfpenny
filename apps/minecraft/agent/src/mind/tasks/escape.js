// Getting free when stuck. Looks at what's around the bot first, then picks the fitting way out:
//   liquid  -> swim up and head for the nearest dry standing spot
//   leaves  -> break the leaves around feet and head (hands are fine), then step off
//   hole    -> walled in at feet level with open sky above: dig a staircase up and out (or pillar if it has blocks)
//   buried  -> blocks overhead and around: dig a staircase toward the surface
//   snagged -> caught on a fence, pane, door or ledge: step back, then try short walks in 8 directions
// Every way ends by checking the bot actually moved; if not, the next one is tried. Each returns a short label
// of what it did, for the log and the lesson.
// skills.js is loaded on first use, so the pure classify() can be imported (and tested) on its own
let _skills = null;
const loadSkills = async () => (_skills ??= await import('../../body/library/skills.js'));
import { Vec3 } from 'vec3';

const SOLID = (b) => !!b && b.boundingBox === 'block' && !/leaves/.test(b.name);
const LEAVES = (b) => !!b && /leaves/.test(b.name);
const LIQUID = (b) => !!b && (b.name === 'water' || b.name === 'lava' || b.name === 'bubble_column');
const SIDES = [[1, 0], [-1, 0], [0, 1], [0, -1]];

/** What kind of stuck this is, from the blocks around feet (y), head (y+1) and above (y+2). Pure over blockAt. */
export function classify(blockAt, pos) {
    const at = (dx, dy, dz) => blockAt(pos.x + dx, pos.y + dy, pos.z + dz);
    if (LIQUID(at(0, 0, 0)) || LIQUID(at(0, 1, 0))) return 'liquid';
    const around = SIDES.flatMap(([dx, dz]) => [at(dx, 0, dz), at(dx, 1, dz)]);
    if ([at(0, 0, 0), at(0, 1, 0), ...around].some(LEAVES)) return 'leaves';
    const wallsFeet = SIDES.filter(([dx, dz]) => SOLID(at(dx, 0, dz)) || SOLID(at(dx, 1, dz))).length;
    const overhead = SOLID(at(0, 2, 0));
    if (wallsFeet === 4 && overhead) return 'buried';
    if (wallsFeet === 4) return 'hole';
    if (overhead && wallsFeet >= 3) return 'buried';
    return 'snagged';
}

export class Escaper {
    constructor(mind) { this.d = mind; }
    get bot() { return this.d.agent.bot; }

    blockAt(x, y, z) { return this.bot.blockAt(new Vec3(Math.floor(x), Math.floor(y), Math.floor(z))); }

    /** Tries the fitting strategies in order until the bot has moved at least 2 blocks. Returns {ok, how, kind}. */
    async escape() {
        const bot = this.bot;
        const start = bot.entity.position.clone();
        const kind = classify((x, y, z) => this.blockAt(x, y, z), start.floored());
        const order = {
            liquid: ['swim', 'walkOut'],
            leaves: ['clearLeaves', 'walkOut', 'staircaseUp'],
            hole: ['pillarUp', 'staircaseUp', 'walkOut'],
            buried: ['staircaseUp', 'walkOut'],
            snagged: ['backOff', 'walkOut', 'staircaseUp'],
        }[kind];
        console.log(`[escape] stuck kind: ${kind}; trying ${order.join(' -> ')}`);
        const tried = [];
        for (const how of order) {
            if (bot.interrupt_code) break;
            tried.push(how);
            try { await this[how](); } catch (err) { console.log(`[escape] ${how} failed: ${err.message}`); }
            if (bot.entity.position.distanceTo(start) >= 2) {
                this.d.constraints?.markTrap?.(start);
                return { ok: true, how, kind, tried };
            }
        }
        this.d.constraints?.markTrap?.(start);
        return { ok: false, how: tried.join(','), kind, tried };
    }

    async swim() {
        const skills = await loadSkills();
        const bot = this.bot;
        bot.setControlState('jump', true);
        try {
            const p = bot.entity.position.floored();
            let best = null;
            for (let r = 1; r <= 10 && !best; r++) for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) {
                if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
                for (let dy = -2; dy <= 3; dy++) {
                    const g = this.blockAt(p.x + dx, p.y + dy - 1, p.z + dz), f = this.blockAt(p.x + dx, p.y + dy, p.z + dz), h = this.blockAt(p.x + dx, p.y + dy + 1, p.z + dz);
                    if (SOLID(g) && f && !SOLID(f) && !LIQUID(f) && h && !SOLID(h)) { best = new Vec3(p.x + dx, p.y + dy, p.z + dz); break; }
                }
            }
            if (best) await skills.goToPosition(bot, best.x, best.y, best.z, 1);
        } finally { bot.setControlState('jump', false); }
    }

    async clearLeaves() {
        const skills = await loadSkills();
        const p = this.bot.entity.position.floored();
        for (const [dx, dy, dz] of [[0, 0, 0], [0, 1, 0], [0, 2, 0], ...SIDES.flatMap(([x, z]) => [[x, 0, z], [x, 1, z]])]) {
            if (this.bot.interrupt_code) return;
            const b = this.blockAt(p.x + dx, p.y + dy, p.z + dz);
            if (LEAVES(b)) await skills.breakBlockAt(this.bot, b.position.x, b.position.y, b.position.z);
        }
        await skills.moveAway(this.bot, 4);
    }

    /** Places a block under itself while jumping, until open ground is beside it. Needs a placeable block. */
    async pillarUp(maxBlocks = 8) {
        const skills = await loadSkills();
        const bot = this.bot;
        const filler = bot.inventory.items().find(i => /^(dirt|cobblestone|cobbled_deepslate|netherrack|stone|andesite|diorite|granite|.*_planks)$/.test(i.name));
        if (!filler) throw new Error('nothing to pillar with');
        for (let i = 0; i < maxBlocks && !bot.interrupt_code; i++) {
            const p = bot.entity.position.floored();
            const exit = SIDES.find(([dx, dz]) => !SOLID(this.blockAt(p.x + dx, p.y, p.z + dz)) && !SOLID(this.blockAt(p.x + dx, p.y + 1, p.z + dz)) && SOLID(this.blockAt(p.x + dx, p.y - 1, p.z + dz)));
            if (exit) { await skills.goToPosition(bot, p.x + exit[0], p.y, p.z + exit[1], 0); return; }
            if (SOLID(this.blockAt(p.x, p.y + 2, p.z))) throw new Error('blocked overhead');
            await bot.equip(bot.inventory.items().find(it => it.name === filler.name), 'hand');
            await bot.look(bot.entity.yaw, -Math.PI / 2, true);
            bot.setControlState('jump', true);
            await new Promise(r => setTimeout(r, 380));
            try {
                const below = this.blockAt(p.x, p.y - 1, p.z);
                if (below) await bot.placeBlock(below, new Vec3(0, 1, 0));
            } catch { /* timing: try again */ }
            bot.setControlState('jump', false);
            await new Promise(r => setTimeout(r, 250));
        }
    }

    /** Digs a staircase: forward-up one block at a time, toward open sky or up to maxSteps. */
    async staircaseUp(maxSteps = 30) {
        const skills = await loadSkills();
        const bot = this.bot;
        for (let step = 0; step < maxSteps && !bot.interrupt_code; step++) {
            const p = bot.entity.position.floored();
            const sky = this.blockAt(p.x, p.y + 1, p.z)?.skyLight;
            if (sky >= 13 && step > 0) return;
            // the side with the least to dig, preferring one that isn't a rule-protected block
            let best = null;
            for (const [dx, dz] of SIDES) {
                const cells = [this.blockAt(p.x + dx, p.y + 1, p.z + dz), this.blockAt(p.x + dx, p.y + 2, p.z + dz), this.blockAt(p.x, p.y + 2, p.z)];
                if (cells.some(c => LIQUID(c) || c?.name === 'bedrock')) continue;
                const cost = cells.filter(SOLID).length + (cells.some(c => c && this.d.constraints?.isProtected?.(c.position)) ? 10 : 0);
                if (!best || cost < best.cost) best = { dx, dz, cost };
            }
            if (!best) throw new Error('no safe way up (liquid or bedrock)');
            for (const [x, y, z] of [[p.x, p.y + 2, p.z], [p.x + best.dx, p.y + 1, p.z + best.dz], [p.x + best.dx, p.y + 2, p.z + best.dz]]) {
                const b = this.blockAt(x, y, z);
                if (SOLID(b) || LEAVES(b)) await skills.breakBlockAt(bot, x, y, z);
            }
            if (!SOLID(this.blockAt(p.x + best.dx, p.y, p.z + best.dz))) {
                // a step to stand on: place one if there's a hole
                const filler = bot.inventory.items().find(i => /^(dirt|cobblestone|cobbled_deepslate|netherrack)$/.test(i.name));
                if (filler) await skills.placeBlock(bot, filler.name, p.x + best.dx, p.y, p.z + best.dz, 'bottom', true).catch(() => {});
            }
            await skills.goToPosition(bot, p.x + best.dx, p.y + 1, p.z + best.dz, 0);
        }
    }

    async backOff() {
        const skills = await loadSkills();
        const bot = this.bot;
        bot.setControlState('back', true); bot.setControlState('jump', true);
        await new Promise(r => setTimeout(r, 700));
        bot.setControlState('back', false); bot.setControlState('jump', false);
        await skills.moveAway(bot, 3);
    }

    /** Short walks in 8 directions (digging allowed), nearest-open first, 10 s each at most. */
    async walkOut() {
        const skills = await loadSkills();
        const bot = this.bot;
        const p = bot.entity.position;
        const dirs = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]]
            .map(([dx, dz]) => ({ dx, dz, open: [1, 2, 3].filter(r => !SOLID(this.blockAt(p.x + dx * r, p.y, p.z + dz * r))).length }))
            .sort((a, b) => b.open - a.open);
        for (const { dx, dz } of dirs.slice(0, 5)) {
            if (bot.interrupt_code) return;
            const t = p.offset(dx * 6, 0, dz * 6);
            const done = await Promise.race([
                skills.goToPosition(bot, t.x, t.y, t.z, 2).then(() => true).catch(() => false),
                new Promise(r => setTimeout(() => r(false), 10_000)),
            ]);
            try { bot.pathfinder.stop(); } catch { /* not moving */ }
            if (done || bot.entity.position.distanceTo(p) >= 3) return;
        }
    }
}
