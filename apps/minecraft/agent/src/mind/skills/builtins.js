// the companion's own builtin skills (not Mindcraft commands). Each runs inside one action:
// impl({agent, bot, requester, mind, runner}, params)
import * as skills from '../../body/library/skills.js';
import * as world from '../../body/library/world.js';
import { gameData, obtain } from './obtain.js';
import { BASIC_IMPLS } from './basics.js';
import { counts, freshen, listItems } from '../../body/self.js';

let dataCache = null;
const dataFor = (bot) => (dataCache?.version === bot.version ? dataCache : (dataCache = Object.assign(gameData(bot.version), { version: bot.version })));
/** Accepts "oak planks", "Oak_Planks", "planks" (-> oak_planks), "logs" (-> oak_log). */
export function normalizeItem(name) {
    let n = String(name || '').trim().toLowerCase().replace(/\s+/g, '_');
    const alias = { wood: 'oak_log', log: 'oak_log', logs: 'oak_log', planks: 'oak_planks', plank: 'oak_planks', sticks: 'stick',
        cobble: 'cobblestone', iron: 'iron_ingot', gold: 'gold_ingot', copper: 'copper_ingot', table: 'crafting_table', workbench: 'crafting_table' };
    if (alias[n]) return alias[n];
    return n;
}

export const BUILTIN_IMPLS = {
    ...BASIC_IMPLS,

    async remember_place({ bot, requester, mind }, { place, at_requester = true }) {
        const memory = mind?.extensions.memory;
        if (!memory) throw new Error('memory is not available');
        const who = at_requester && requester ? bot.players[requester]?.entity : null;
        const pos = (who || bot.entity).position;
        const key = memory.setPlace(place, pos, requester, bot.game?.dimension);
        return { ok: true, told: `i'll remember ${key} at ${Math.round(pos.x)} ${Math.round(pos.y)} ${Math.round(pos.z)}` };
    },

    async go_to_place({ bot, mind }, { place }) {
        const p = mind?.extensions.memory?.getPlace(place);
        if (!p) return { ok: false, error: `i don't know a place called ${place}. i know ${mind?.extensions.memory?.placeNames().join(', ') || 'none yet'}` };
        const here = String(bot.game?.dimension ?? ''), dim = (d) => String(d ?? 'overworld').replace('minecraft:', '').replace('the_', '');
        if (p.dimension && dim(p.dimension) !== dim(here)) return { ok: false, error: `${place} is in the ${dim(p.dimension)} and i'm in the ${dim(here)}` };
        await skills.goToPosition(bot, p.x + 0.5, p.y, p.z + 0.5, 2);
        const away = Math.hypot(p.x + 0.5 - bot.entity.position.x, p.y - bot.entity.position.y, p.z + 0.5 - bot.entity.position.z);
        return away <= 5 ? { ok: true, told: `i'm at ${place}` } : { ok: false, error: `couldn't get to ${place}: still ${Math.round(away)} blocks away`, code: 'NO_PATH' };
    },

    async note_player({ bot, mind }, { player, note }) {
        const memory = mind?.extensions.memory;
        if (!memory) throw new Error('memory is not available');
        memory.addNote(player, note);
        memory.addMemory?.({ kind: 'preference', text: note, about: player, scope: 'player', by: player });
        return { ok: true, told: `i'll remember that about ${player}` };
    },

    async obtain_item({ bot }, { item, count = 1 }) {
        const name = normalizeItem(item);
        await freshen(bot);
        const had = counts(bot)[name] || 0;
        const res = await obtain(name, Math.max(1, Math.round(Number(count) || 1)), { bot, skills, world, data: dataFor(bot),
            log: (m) => skills.log(bot, m), interrupted: () => !!bot.interrupt_code });
        if (res.interrupted) return;
        await freshen(bot, { maxAge: 0 });
        const have = counts(bot)[name] || 0;
        skills.log(bot, `Have ${have} ${name}.`);
        if (have < count) return { ok: false, error: `only have ${have} of ${count} ${name.replace(/_/g, ' ')}` };
        return { ok: true, told: have > had ? `got ${listItems({ [name]: have - had })}` : `i already had ${listItems({ [name]: have })}` };
    },

    async build_blueprint(ctx, params) {
        const builder = ctx.mind?.extensions.builder;
        if (!builder) throw new Error('building is not available yet');
        return builder.build(ctx, params);
    },
};
