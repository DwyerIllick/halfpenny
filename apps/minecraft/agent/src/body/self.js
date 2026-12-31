// What the companion has and how it is, from one place. Chat, plans, skills, checks and the app all read it here, so
// no two of them can say different things. Everything a player carries is counted: both hands, worn armour, the
// cursor and the crafting squares. The square that only shows what could be crafted is not.

const WORN = [[5, 'head'], [6, 'chest'], [7, 'legs'], [8, 'feet']];
const words = (name) => String(name).replace(/_/g, ' ');

/**
 * Every stack it carries: [{slot, where, name, count}]. While a chest or a furnace is open the server counts the
 * bag as part of that window, so it is read from there.
 */
export function carried(bot) {
    const inv = bot?.inventory;
    if (!inv?.slots) return [];
    const out = [], add = (slot, where, item) => { if (item?.name && item.name !== 'air' && item.count > 0) out.push({ slot, where, name: item.name, count: item.count, item }); };
    const win = bot.currentWindow && bot.currentWindow !== inv && Number.isInteger(bot.currentWindow.inventoryStart) ? bot.currentWindow : null;
    const start = inv.inventoryStart ?? 9, bar = inv.hotbarStart ?? 36, held = bar + (bot.quickBarSlot ?? 0);
    for (let slot = start; slot < bar + 9; slot++) add(slot, slot === held ? 'hand' : 'bag', win ? win.slots[win.inventoryStart + slot - start] : inv.slots[slot]);
    for (const [slot, where] of WORN) add(slot, where, inv.slots[slot]);
    add(45, 'off hand', inv.slots[45]);
    if (!win) for (let slot = 1; slot <= 4; slot++) add(slot, 'crafting', inv.slots[slot]);
    add(-1, 'cursor', (win ?? inv).selectedItem);
    return out;
}

/** Item name -> how many, over everything it carries. */
export function counts(bot) {
    const out = {};
    for (const s of carried(bot)) out[s.name] = (out[s.name] || 0) + s.count;
    return out;
}

export const inHand = (bot) => carried(bot).find((s) => s.where === 'hand') ?? null;
export const inOffHand = (bot) => carried(bot).find((s) => s.where === 'off hand') ?? null;
export const worn = (bot) => carried(bot).filter((s) => WORN.some(([, w]) => w === s.where));

/** "12 dirt, 3 oak planks", most first. */
const NO_PLURAL = /(?:s|dirt|sand|gravel|bread|coal|charcoal|wool|glass|ice|snow|stone|slate|granite|diorite|andesite|tuff|beef|porkchop|mutton|chicken|rabbit|salmon|cod|leather|wheat|string|gunpowder|dust|netherrack|obsidian|clay|flesh|kelp|bamboo|cane|paper|meal|lapis_lazuli|quartz|armor|debris|dripstone|basalt|concrete|terracotta|powder|moss|mud|flint|sugar)$/;
/** "1 torch", "4 torches", "6 oak logs", "9 dirt" */
export const howMany = (name, n) => `${n} ${words(name)}${n === 1 || NO_PLURAL.test(name) ? '' : /(?:ch|sh|x|potato|tomato)$/.test(name) ? 'es' : ''}${n === 1 || NO_PLURAL.test(name) || /(?:ch|sh|x|potato|tomato)$/.test(name) ? '' : 's'}`;

export function listItems(all, { max = Infinity } = {}) {
    const e = Object.entries(all).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
    return e.slice(0, max).map(([k, n]) => howMany(k, n)).join(', ') + (e.length > max ? ` and ${e.length - max} other kinds of things` : '');
}

/** Everything it carries, in words. Nothing is ever left out. */
export function describeCarried(bot) {
    const all = counts(bot), hand = inHand(bot), off = inOffHand(bot), on = worn(bot);
    if (!Object.keys(all).length) return 'In your main hand: nothing. You carry nothing at all: no items, no armor.';
    return [`In your main hand: ${hand ? `${hand.count} ${words(hand.name)}` : 'nothing'}.`,
        off ? `In your off hand: ${off.count} ${words(off.name)}.` : '',
        `Wearing: ${on.length ? on.map((s) => words(s.name)).join(', ') : 'no armor'}.`,
        `Everything you carry, hands and armor included (complete list): ${listItems(all)}.`].filter(Boolean).join(' ');
}

const syncing = new WeakMap(), synced = new WeakMap();

/**
 * Asks the server what it really carries, so that what is said or decided next is true. Its own copy can drift after
 * a death, a failed craft or a slow connection. Not while a window is open or something works with the items:
 * then the copy is being kept up by that.
 */
export async function freshen(bot, { maxAge = 1500, busy = false } = {}) {
    if (!bot?._syncWindow || !bot.supportFeature?.('stateIdUsed') || bot.currentWindow || busy) return false;
    if (Date.now() - (synced.get(bot) ?? 0) < maxAge) return true;
    if (syncing.has(bot)) return syncing.get(bot);
    let timer;
    const work = (async () => {
        const answer = bot._syncWindow(bot.inventory); answer.catch(() => {});
        const ok = await Promise.race([answer.then(() => true, () => false), new Promise((r) => { timer = setTimeout(() => r(false), 1500); })]);
        if (ok) synced.set(bot, Date.now());
        return ok;
    })().finally(() => { clearTimeout(timer); syncing.delete(bot); });
    syncing.set(bot, work);
    return work;
}

// ---- who has died ----

const dead = new WeakMap();

/** Keeps note of every death the server tells of. A mob that only goes out of sight has not died. */
export function watchDeaths(bot) {
    if (dead.has(bot)) return;
    const seen = { entities: new WeakSet(), players: new Map() };
    dead.set(bot, seen);
    // the death and the server's words about it come separately, in either order
    const died = (name, text = '') => { const key = name.toLowerCase(), was = seen.players.get(key), now = Date.now(); seen.players.set(key, was && now - was.at < 1500 ? { at: was.at, text: text || was.text } : { at: now, text }); };
    bot.on('entityDead', (e) => { if (!e) return; seen.entities.add(e); if (e.username) died(e.username); });
    bot.on('messagestr', (text, _, json) => {
        const key = json?.translate ?? '';
        // The server writes these itself. The first part is always the one who died
        if (/^death\./.test(key) && json.with?.[0]) { const who = plain(json.with[0]); if (who && bot.players?.[who]) died(who, text); return; }
        // newer versions, seen through the library, carry the English sentence instead of its key
        const m = /^(\w{1,16}) (?:was|died|drowned|fell|burned|went up|blew|hit|froze|starved|suffocated|tried to swim|walked into|experienced|withered|discovered|left the confines|didn't want)/.exec(text);
        if (m && bot.players?.[m[1]] && /%1\$s/.test(key)) died(m[1], text);
    });
}
const plain = (part) => (typeof part === 'string' ? part : part?.text || part?.toString?.() || '').trim();

const healthOf = (bot, e) => { const at = bot.registry?.entitiesByName?.[e.name]?.metadataKeys?.indexOf('health') ?? -1; return e.metadata?.[at >= 0 ? at : 9]; };

/** Whether this very entity is known to have died. */
export function hasDied(bot, entity) {
    if (!entity) return false;
    if (dead.get(bot)?.entities.has(entity)) return true;
    const health = healthOf(bot, entity);
    return typeof health === 'number' && health <= 0;
}

/** The death of a player since a moment, as {at, text}, or null. */
export function playerDied(bot, name, since) {
    const d = dead.get(bot)?.players.get(String(name).toLowerCase());
    return d && d.at >= since ? d : null;
}
