// The live view's own look: every block gets a flat color and a simple pattern worked out from its name.
// No Minecraft artwork is used or shipped.

const WOODS = { oak: 0xb08d57, spruce: 0x7a5632, birch: 0xd3c48e, jungle: 0xab7a55, acacia: 0xb4623a, dark_oak: 0x4b3219, mangrove: 0x7b3a35, cherry: 0xe0aea6, bamboo: 0xc9b454, crimson: 0x7a3a57, warped: 0x3a8a83, pale_oak: 0xdcd3cc };
const BARKS = { oak: 0x6d5534, spruce: 0x3f2b17, birch: 0xdadad2, jungle: 0x5a4a20, acacia: 0x6b645a, dark_oak: 0x3a2a16, mangrove: 0x56442b, cherry: 0x3c222e, bamboo: 0x8a9a3a, crimson: 0x5c2134, warped: 0x3b3c52, pale_oak: 0x8b837c };
const LEAVES = { oak: 0x4d8a2e, spruce: 0x3c6440, birch: 0x6f9445, jungle: 0x3f9a24, acacia: 0x6b9a2c, dark_oak: 0x3f7a22, mangrove: 0x4f8f2c, cherry: 0xeeaed0, azalea: 0x5f8a34, flowering_azalea: 0x8a8550, pale_oak: 0x7c8578 };
const DYES = { white: 0xe9ecec, orange: 0xf07613, magenta: 0xbd44b3, light_blue: 0x3aafd9, yellow: 0xf8c627, lime: 0x70b919, pink: 0xed8dac, gray: 0x3e4447, light_gray: 0x8e8e86, cyan: 0x158991, purple: 0x792aac, blue: 0x35399d, brown: 0x724728, green: 0x546d1b, red: 0xa12722, black: 0x141519 };
const ORES = { coal: 0x2a2a2a, iron: 0xd8af93, copper: 0xd1754f, gold: 0xf7d64a, redstone: 0xd01a1a, lapis: 0x2f55c8, diamond: 0x5cebe6, emerald: 0x2ed266, quartz: 0xe8e0d6 };

// first match wins
const RULES = [
    [/^grass_block$/, 0x6fa544, 'grass'], [/^(short_grass|tall_grass|fern|large_fern|vine|seagrass|tall_seagrass|kelp|sugar_cane|lily_pad|.*_vines.*)$/, 0x5f9a3a],
    [/^(dirt|rooted_dirt|coarse_dirt|dirt_path|farmland)$/, 0x86603f], [/^(podzol|mycelium)$/, 0x6b4a2c], [/^mud/, 0x3e3a3d],
    [/^(moss_block|moss_carpet)$/, 0x5c7230], [/water|bubble_column/, 0x3563c9], [/lava|magma/, 0xe06a18], [/fire/, 0xf5a329],
    [/^bedrock$/, 0x3b3b3b], [/deepslate|blackstone|basalt|tuff/, 0x515156], [/^(gravel)$/, 0x837e7c], [/clay$/, 0xa0a6b3],
    [/red_sand/, 0xbd6a24], [/sand/, 0xdccfa2], [/packed_ice|blue_ice/, 0x86aef5], [/ice/, 0x9dbdf7], [/snow/, 0xf3f8f8],
    [/netherrack|nether_brick|crimson_nylium/, 0x6d3030], [/warped_nylium/, 0x2b7265], [/soul_/, 0x51402f], [/glowstone|shroomlight|sea_lantern|lantern|torch|froglight|lamp|end_rod/, 0xffd98a],
    [/end_stone|purpur/, 0xdcdfa0], [/obsidian/, 0x1a1226], [/quartz|calcite|diorite|bone/, 0xdedbd4], [/granite|terracotta|brick(?!.*stone)/, 0x976253],
    [/iron_block|iron_/, 0xd2d2d2], [/gold/, 0xf3cf45], [/diamond/, 0x62e8df], [/emerald/, 0x2fc65b], [/lapis/, 0x2a4fa8], [/redstone/, 0xb01a0c], [/copper/, 0xc06b4f], [/amethyst/, 0x8a62c0],
    [/glass/, 0xc6e2e8, 'glass'], [/wheat|hay/, 0xd0b440], [/carrot|pumpkin|jack_o/, 0xd98322], [/potato|melon|cactus|bamboo|sapling|bush|azalea|crop|stem/, 0x5f8f34], [/beetroot|poppy|rose|tulip|nether_wart|mushroom/, 0xb23a34],
    [/dandelion|sunflower/, 0xf2d32f], [/orchid|cornflower|allium|lilac|peony|petals/, 0x9a80d8], [/bluet|daisy|lily|flower/, 0xe8e6dc],
    [/chest|barrel|bookshelf|crafting_table|lectern|composter|loom|table|ladder|scaffolding|bee|note_block|jukebox/, 0x9b7340, 'planks'],
    [/furnace|smoker|dispenser|dropper|observer|stone|cobble|andesite|anvil|cauldron|hopper|piston|rail|grindstone|stonecutter/, 0x7f7f7f], [/coral|sponge/, 0xc8a24a], [/slime|honey/, 0x79c05a], [/web/, 0xe6e6e6],
];

/** @returns {{color: number, side?: number, pattern: string, speck?: number, glow?: boolean}} */
export function lookOf(name) {
    const glow = /torch|lantern|glowstone|lava|fire|shroomlight|froglight|lamp|end_rod|magma/.test(name) && !/redstone_lamp/.test(name);
    if (name.endsWith('_ore') || name === 'ancient_debris') {
        const kind = Object.keys(ORES).find((o) => name.includes(o));
        return { color: name.startsWith('deepslate') ? 0x505055 : name.startsWith('nether') ? 0x6d3030 : 0x7d7d7d, pattern: 'ore', speck: ORES[kind] ?? 0x6a4a3a };
    }
    const wood = Object.keys(WOODS).sort((a, b) => b.length - a.length).find((w) => name.startsWith(`${w}_`) || name.startsWith(`stripped_${w}_`) || name.startsWith(`flowering_${w}`));
    if (/leaves/.test(name)) return { color: LEAVES[name.replace('_leaves', '')] ?? 0x4d8a2e, pattern: 'leaves' };
    if (wood) {
        if (/(_log|_wood|_stem|_hyphae)$/.test(name)) return name.startsWith('stripped') ? { color: WOODS[wood], pattern: 'bark' } : { color: WOODS[wood], side: BARKS[wood], pattern: 'bark' };
        if (/planks|slab|stairs|fence|door|sign|button|plate|mosaic/.test(name)) return { color: WOODS[wood], pattern: 'planks' };
    }
    const dye = Object.keys(DYES).sort((a, b) => b.length - a.length).find((d) => name.startsWith(`${d}_`));
    if (dye && /wool|carpet|concrete|terracotta|bed|glass|banner|shulker|candle|glazed/.test(name)) return { color: DYES[dye], pattern: /glass/.test(name) ? 'glass' : 'noise' };
    if (/brick/.test(name)) { const c = /stone|deepslate|blackstone|tuff|mossy|cracked/.test(name) ? (/deepslate|blackstone/.test(name) ? 0x4a4a50 : 0x7a7a7a) : /nether/.test(name) ? 0x3a1a20 : /mud/.test(name) ? 0x8b6b50 : 0x976253; return { color: c, pattern: 'bricks' }; }
    if (name === 'grass_block') return { color: 0x6fa544, side: 0x86603f, pattern: 'grass' };
    for (const [match, color, pattern] of RULES) if (match.test(name)) return { color, pattern: pattern ?? (/cobble/.test(name) ? 'cobble' : 'noise'), glow };
    return { color: 0x8c8c8c, pattern: 'noise', glow };
}

const MOBS = { cow: 0x4a3526, pig: 0xf0a5a2, sheep: 0xe8e8e8, chicken: 0xf2f2f2, zombie: 0x4f7a41, husk: 0xa08a5b, drowned: 0x5aa39a, skeleton: 0xc4c4c4, stray: 0x9fb3b5, creeper: 0x5fb04e, spider: 0x342d28, cave_spider: 0x0f4a50, enderman: 0x161616, villager: 0x7a5a48, iron_golem: 0xd4cfc8, wolf: 0xd8d2cf, cat: 0xe0b070, horse: 0x8a5a34, squid: 0x2f4a66, slime: 0x70c05a, witch: 0x4a2f63, blaze: 0xf0b02a, ghast: 0xf0f0f0, piglin: 0xe0a080 };
const SHIRTS = [0x3a7bbd, 0xb04a3a, 0x7a53a8, 0xc48a2c, 0x3f8f63, 0xb1507f, 0x4c6f8f];

/** The boxes an entity is drawn as: [half width, bottom, top, color, forward shift]. */
export function bodyOf(entity) {
    const w = (entity.width || 0.6) / 2, h = entity.height || 1.8;
    if (entity.type === 'player') {
        let sum = 0; for (const c of entity.username ?? '') sum += c.charCodeAt(0);
        const shirt = SHIRTS[sum % SHIRTS.length];
        return [[0.2, 0, h * 0.4, 0x35425e, 0], [0.27, h * 0.4, h * 0.77, shirt, 0], [0.23, h * 0.77, h, 0xd6a37c, 0]];
    }
    if (/item|orb|arrow/.test(entity.name ?? '')) return [[0.13, 0.05, 0.3, 0xf4e6a0, 0]];
    const color = MOBS[entity.name] ?? (entity.hostile ? 0x8a4a3a : 0xa9977f);
    if (h > w * 4) return [[w * 0.8, 0, h * 0.75, color, 0], [w * 0.75, h * 0.75, h, color, 0]];
    return [[w, h * 0.3, h * 0.85, color, 0], [w * 0.45, 0, h * 0.35, color, 0], [w * 0.55, h * 0.55, h, color, w]];
}
