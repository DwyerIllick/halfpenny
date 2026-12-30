// With fighting players turned off, nothing that would hurt a player leaves this process. This looks at the
// packets themselves, so it holds for the companion's own reflexes, for skills and for code it wrote.
const AIMED = /^(bow|crossbow|trident|splash_potion|lingering_potion|fire_charge|wind_charge)$/;
const DANGEROUS_TO_PLACE = /^(lava_bucket|flint_and_steel|fire_charge|tnt|tnt_minecart|end_crystal|respawn_anchor|wither_skeleton_skull|powder_snow_bucket|pufferfish_bucket)$|_bed$/;
const REACH = 6, FLIGHT = 48;

function players(bot) {
    return Object.values(bot.entities ?? {}).filter((e) => e !== bot.entity && e.type === 'player' && e.position);
}

/** Whether a player stands roughly where the companion is looking. */
function aimedAtPlayer(bot) {
    const eye = bot.entity.position.offset(0, 1.62, 0), yaw = bot.entity.yaw;
    return players(bot).some((e) => {
        const away = e.position.minus(eye), flat = Math.hypot(away.x, away.z);
        if (flat > FLIGHT) return false;
        if (flat < 4) return true;
        const off = Math.abs(Math.atan2(-away.x, -away.z) - yaw) % (2 * Math.PI);
        return Math.min(off, 2 * Math.PI - off) < 0.5;
    });
}

const near = (bot, place, reach) => players(bot).some((e) => e.position.distanceTo(place) < reach);

/** @returns {string|null} why this packet may not be sent, or null when it may. */
export function refusePacket(bot, name, data, permissions) {
    if (permissions.fightPlayers || !bot.entity?.position) return null;
    if ((name === 'use_entity' && data.mouse === 1) || name === 'attack') {
        const target = bot.entities[data.target ?? data.entityId];
        // one it knows nothing about could be a player
        if (!target || target.type === 'player') return 'hit a player';
        if (/end_crystal|tnt_minecart/.test(target.name ?? '') && near(bot, target.position, 9)) return 'set off an explosion next to a player';
        return null;
    }
    const held = [bot.heldItem?.name, bot.inventory?.slots?.[45]?.name].filter(Boolean);
    const releases = name === 'block_dig' && data.status === 5;
    if ((releases || name === 'use_item') && held.some((n) => AIMED.test(n)) && !(name === 'use_item' && held.includes('bow') && !held.some((n) => n !== 'bow' && AIMED.test(n))) && aimedAtPlayer(bot))
        return 'shoot at a player';
    if ((name === 'block_place' || name === 'use_item') && held.some((n) => DANGEROUS_TO_PLACE.test(n))) {
        // a bed only explodes away from the overworld
        const risky = held.some((n) => DANGEROUS_TO_PLACE.test(n) && !(/_bed$/.test(n) && /overworld/.test(String(bot.game?.dimension))));
        const place = data.location ? bot.entity.position.clone().set(data.location.x, data.location.y, data.location.z) : bot.entity.position;
        if (risky && near(bot, place, REACH)) return 'put something dangerous next to a player';
    }
    return null;
}

/** Puts the guard in front of everything the companion sends. */
export function guardFights(bot, getPermissions, onRefused) {
    const write = bot._client.write;
    bot._client.write = function (name, data) {
        const why = refusePacket(bot, name, data ?? {}, getPermissions());
        if (why) { onRefused(why); return; }
        return write.call(this, name, data);
    };
}
