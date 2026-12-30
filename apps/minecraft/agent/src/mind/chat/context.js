// The situation text for chat replies: where the bot is and what's around it, in plain words.
import { Vec3 } from 'vec3';

const HOSTILE = new Set(['zombie', 'husk', 'drowned', 'skeleton', 'stray', 'bogged', 'creeper', 'spider', 'cave_spider', 'enderman', 'witch',
    'slime', 'magma_cube', 'phantom', 'pillager', 'vindicator', 'evoker', 'ravager', 'blaze', 'ghast', 'piglin_brute', 'hoglin', 'zoglin',
    'wither_skeleton', 'guardian', 'elder_guardian', 'silverfish', 'endermite', 'warden', 'breeze', 'vex', 'shulker', 'zombie_villager']);
const NOTABLE = ['diamond_ore', 'deepslate_diamond_ore', 'iron_ore', 'deepslate_iron_ore', 'gold_ore', 'deepslate_gold_ore', 'coal_ore',
    'deepslate_coal_ore', 'copper_ore', 'emerald_ore', 'lapis_ore', 'redstone_ore', 'ancient_debris', 'chest', 'crafting_table', 'furnace',
    'water', 'lava', 'spawner', 'bed', 'red_bed', 'white_bed', 'nether_portal', 'village_bell', 'bell'];

/** "north-east" etc. from a dx, dz (Minecraft: -z is north, +x is east). Pure, for tests. */
export function compass(dx, dz) {
    if (Math.hypot(dx, dz) < 1.5) return 'here';
    const a = (Math.atan2(dx, -dz) * 180 / Math.PI + 360) % 360;
    return ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'][Math.round(a / 45) % 8];
}

export function timeOfDayText(t) {
    if (t == null) return 'unknown';
    if (t < 1000) return 'early morning';
    if (t < 6000) return 'morning';
    if (t < 11000) return 'afternoon';
    if (t < 12500) return 'evening (sunset soon)';
    if (t < 23000) return 'night (mobs spawn)';
    return 'dawn';
}

/**
 * Plain-language world context. Every part is best-effort: a missing piece is left out, never thrown.
 * @param bot mineflayer bot
 * @param {{places?: object, builds?: object[]}} known memory places {name: {x,y,z}} and builds
 */
export function worldContext(bot, { places = {}, builds = [] } = {}) {
    const out = [];
    const safe = (fn) => { try { return fn(); } catch { return null; } };
    const p = bot?.entity?.position;
    if (!p) return '';
    const dim = String(bot.game?.dimension || 'overworld').replace('minecraft:', '').replace('the_', '');
    const biome = safe(() => {
        const b = bot.blockAt(p);
        const id = b?.biome?.id;
        return b?.biome?.name || (id != null ? bot.registry?.biomes?.[id]?.name : null);
    });
    const sky = safe(() => bot.blockAt(p.offset(0, 1, 0))?.skyLight);
    const underground = sky != null ? sky < 4 && p.y < 62 : p.y < 50;
    out.push(`Position: x ${Math.round(p.x)}, y ${Math.round(p.y)}, z ${Math.round(p.z)} in the ${dim}${biome ? `, ${biome.replace(/_/g, ' ')} biome` : ''}${underground ? ', underground' : ''}.`);
    const t = bot.time?.timeOfDay;
    out.push(`Time: ${timeOfDayText(t)}${bot.isRaining ? ', raining' : ''}. Health ${Math.round(bot.health ?? 20)}/20, food ${Math.round(bot.food ?? 20)}/20.`);
    const held = bot.heldItem?.name;
    if (held) out.push(`Holding: ${held.replace(/_/g, ' ')}.`);

    const players = safe(() => Object.values(bot.players || {}).filter(pl => pl.entity && pl.username !== bot.username)
        .map(pl => ({ name: pl.username, d: pl.entity.position.distanceTo(p), dx: pl.entity.position.x - p.x, dz: pl.entity.position.z - p.z })).sort((a, b) => a.d - b.d)) || [];
    const online = safe(() => Object.keys(bot.players || {}).filter(n => n !== bot.username)) || [];
    if (players.length) out.push(`Players you can see: ${players.slice(0, 6).map(x => `${x.name} ${Math.round(x.d)} blocks ${compass(x.dx, x.dz)}`).join(', ')}.`);
    const far = online.filter(n => !players.some(x => x.name === n));
    if (far.length) out.push(`Online but out of sight: ${far.slice(0, 8).join(', ')}.`);

    const mobs = safe(() => Object.values(bot.entities || {}).filter(e => e.type !== 'player' && e.position && e.position.distanceTo(p) < 24 && e.name)
        .map(e => e.name)) || [];
    const hostile = mobs.filter(n => HOSTILE.has(n));
    const passive = mobs.filter(n => !HOSTILE.has(n) && !['item', 'experience_orb', 'arrow'].includes(n));
    const count = (list) => Object.entries(list.reduce((a, n) => (a[n] = (a[n] || 0) + 1, a), {})).map(([n, c]) => `${c > 1 ? c + ' ' : ''}${n.replace(/_/g, ' ')}`).join(', ');
    if (hostile.length) out.push(`Hostile mobs nearby: ${count(hostile)}.`);
    if (passive.length) out.push(`Animals/other nearby: ${count(passive).slice(0, 160)}.`);

    const notable = safe(() => {
        const ids = NOTABLE.map(n => bot.registry.blocksByName[n]?.id).filter(id => id != null);
        const found = bot.findBlocks({ matching: ids, maxDistance: 16, count: 40 });
        const names = {};
        for (const v of found) { const b = bot.blockAt(new Vec3(v.x, v.y, v.z)); if (b) names[b.name] = (names[b.name] || 0) + 1; }
        return Object.entries(names).map(([n, c]) => `${n.replace(/_/g, ' ')}${c > 1 ? ` x${c}` : ''}`).join(', ');
    });
    if (notable) out.push(`Notable blocks within 16: ${notable}.`);

    const near = (x, z) => Math.hypot(x - p.x, z - p.z);
    const placeList = Object.entries(places || {}).map(([k, v]) => ({ k, v, d: near(v.x, v.z) })).sort((a, b) => a.d - b.d);
    if (placeList.length) out.push(`Saved places, nearest first: ${placeList.slice(0, 5).map(({ k, v, d }) => `${k} ${Math.round(d)} blocks ${compass(v.x - p.x, v.z - p.z)}`).join(', ')}.`);
    const buildList = (builds || []).filter(b => b.origin).map(b => ({ b, d: near(b.origin.x, b.origin.z) })).sort((a, b) => a.d - b.d);
    if (buildList.length) out.push(`Things you built, nearest first: ${buildList.slice(0, 4).map(({ b, d }) => `${b.name || 'build'}${b.requester ? ` for ${b.requester}` : ''} ${Math.round(d)} blocks ${compass(b.origin.x - p.x, b.origin.z - p.z)}`).join(', ')}.`);
    return out.join('\n');
}
