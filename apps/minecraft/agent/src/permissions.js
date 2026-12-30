// Who may tell the companion what to do, and what it may do to other players. This is decided here, in code:
// a message from somebody who may not command it is dropped before Claude or any skill sees it, and with
// fighting off the packets that would hurt a player are not sent, whoever asks and whatever code runs.

export const EVERYONE = 'anyone', BLOCK_LIST = 'blocked', ALLOW_LIST = 'allowed';

/** Minecraft names are not case-sensitive. */
export const plainName = (name) => String(name ?? '').trim().replace(/^@/, '').toLowerCase();

export function readPermissions(given = {}) {
    const list = (value) => [...new Set((Array.isArray(value) ? value : []).map(plainName).filter(Boolean))];
    return {
        who: [EVERYONE, BLOCK_LIST, ALLOW_LIST].includes(given.who) ? given.who : EVERYONE,
        blocked: list(given.blocked),
        allowed: list(given.allowed),
        fightPlayers: given.fightPlayers !== false,
    };
}

/** Only the list that is switched on counts. The other one is kept for when it is switched on again. */
export function canCommand(permissions, name) {
    const p = readPermissions(permissions), who = plainName(name);
    if (!who) return false;
    if (p.who === BLOCK_LIST) return !p.blocked.includes(who);
    if (p.who === ALLOW_LIST) return p.allowed.includes(who);
    return true;
}
