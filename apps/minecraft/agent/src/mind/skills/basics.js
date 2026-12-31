// The everyday things a player can do, each as one small action that says what really came of it. They are what common
// requests are made of (mind/router/everyday.js uses them without asking Claude) and what plans are built from. Each
// returns {ok, told, error}: `told` is one plain line about what happened, and it is only ever written from what the
// server showed, never from what was meant to happen.
import * as skills from '../../body/library/skills.js';
import * as world from '../../body/library/world.js';
import * as mc from '../../utils/mcdata.js';
import { carried, counts, freshen, inHand, inOffHand, listItems, playerDied, worn } from '../../body/self.js';
import { resolveTarget, ATTACKED, LOOKED_AT } from '../../body/commands/target.js';

const words = (n) => String(n).replace(/_/g, ' ');
const done = (told, more = {}) => ({ ok: true, told, ...more });
const failed = (error, more = {}) => ({ ok: false, error, ...more });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(f, ms, bot) { const end = Date.now() + ms; for (;;) { if (f()) return true; if (Date.now() > end || bot?.interrupt_code) return false; await sleep(50); } }
const ITEMS = { type: 'object', format: 'item_counts', description: 'Item id -> how many, like {"dirt": 5, "bread": -1}. -1 means all of that item.' };
const WHAT = { type: 'string', enum: ['everything', 'in_hands', 'armor', 'listed'], description: '"everything" it carries, what is "in_hands" (both), its "armor", or only the ones "listed" in items.', default: 'listed' };
const EXCEPT = { type: 'array', description: 'With "everything": item ids to keep.' };

/** Which items are meant, as {name: how many}, from what is really carried at this moment. */
export function meant(bot, { what = 'listed', items = {}, except = [] }) {
    const all = counts(bot), keep = new Set(except ?? []);
    if (what === 'everything') return Object.fromEntries(Object.entries(all).filter(([n]) => !keep.has(n)));
    if (what === 'in_hands') return Object.fromEntries([inHand(bot), inOffHand(bot)].filter(Boolean).map((s) => [s.name, s.count]));
    if (what === 'armor') return Object.fromEntries(worn(bot).map((s) => [s.name, s.count]));
    const right = (n) => (all[n] ? n : String(n).toLowerCase().replace(/^minecraft:/, '').trim().replace(/ /g, '_'));
    return Object.fromEntries(Object.entries(items ?? {}).map(([n, k]) => [right(n), k < 0 ? Infinity : Math.floor(Number(k))]).filter(([, k]) => k > 0));
}

/** A target given as a plain word, as the object it stands for. */
export function aim(bot, target, requester = null) {
    if (target && typeof target === 'object') return target;
    const t = String(target ?? '').trim();
    if (t.startsWith('{')) try { return JSON.parse(t); } catch { /* a word after all */ }
    const at = /^\(?(-?\d+)[ ,]+(-?\d+)[ ,]+(-?\d+)\)?$/.exec(t);
    if (at) return { block_loc: at.slice(1).map(Number) };
    if (/^me$/i.test(t) && requester) return { player: requester };
    const player = Object.keys(bot.players ?? {}).find((p) => p.toLowerCase() === t.toLowerCase()), id = t.toLowerCase().replace(/ /g, '_');
    return player ? { player } : bot.registry?.entitiesByName?.[id] ? { entity_type: id } : mc.getBlockId(id) != null ? { block_type: id } : { player: t };
}

async function give({ bot, mind }, { player_name, ...which }) {
    await freshen(bot);
    const want = meant(bot, which), have = counts(bot), missing = Object.keys(want).filter((n) => !have[n]);
    if (!Object.keys(want).length || missing.length === Object.keys(want).length) return failed(which.what && which.what !== 'listed' ? `there is nothing to give: ${which.what === 'armor' ? "i'm not wearing any armor" : which.what === 'in_hands' ? 'my hands are empty' : "i'm not carrying anything"}` : `i don't have any ${missing.map(words).join(' or ')}`, { code: 'MISSING_ITEMS' });
    mind?.executor?.pausePickup(20_000);
    const r = await skills.handOver(bot, player_name, want);
    if (r.error && !r.ok) return failed(plainly(r.error));
    const fewer = Object.entries(want).filter(([n, k]) => Number.isFinite(k) && (r.thrown[n] || 0) < k).map(([n, k]) => `${r.thrown[n] || 0} ${words(n)} instead of ${k}`);
    const short = fewer.length ? `. that was all i had: ${fewer.join(', ')}` : '';
    if (r.lies && Object.keys(r.lies).length) return done(`threw you ${listItems(r.thrown)}, but ${listItems(r.lies)} is still on the ground by ${player_name}${short}`, { partly: true });
    return done(`gave ${player_name} ${listItems(r.thrown)}${short}`);
}

async function drop({ bot, mind }, which) {
    await freshen(bot);
    const want = meant(bot, which), have = counts(bot);
    if (!Object.keys(want).some((n) => have[n])) return failed(Object.keys(want).length ? `i don't have any ${Object.keys(want).map(words).join(' or ')}` : 'there is nothing to drop', { code: 'MISSING_ITEMS' });
    mind?.executor?.pausePickup(60_000);
    const gone = await skills.dropHere(bot, want);
    if (!Object.keys(gone).length) return failed('the server did not let go of it');
    return done(`dropped ${listItems(gone)}`);
}

async function equip({ bot }, { item_name, hand = 'main' }) {
    await freshen(bot);
    if (item_name !== 'hand' && !counts(bot)[item_name] && bot.game.gameMode !== 'creative') return failed(`i don't have ${article(item_name)}`, { code: 'MISSING_ITEMS' });
    if (hand === 'off') {
        const s = carried(bot).find((x) => x.name === item_name);
        if (s && s.where !== 'off hand') await bot.equip(s.item, 'off-hand');
        return await until(() => inOffHand(bot)?.name === item_name, 1500, bot) ? done(`${words(item_name)} is in my off hand`) : failed(`the ${words(item_name)} did not go into my off hand`);
    }
    if (!await skills.equip(bot, item_name)) return failed(`could not equip ${words(item_name)}`);
    if (item_name === 'hand') return done('my hand is empty');
    const at = () => carried(bot).find((s) => s.name === item_name && s.where !== 'bag');
    return await until(at, 1500, bot) ? done(at().where === 'hand' ? `holding ${article(item_name)}` : `wearing ${article(item_name)}`) : failed(`the ${words(item_name)} did not end up in my hand`);
}

async function unequip({ bot }, { what }) {
    await freshen(bot);
    const places = { hand: ['hand'], off_hand: ['off-hand'], armor: ['head', 'torso', 'legs', 'feet'] }[what], took = [];
    const at = { hand: 'hand', 'off-hand': 'off hand', head: 'head', torso: 'chest', legs: 'legs', feet: 'feet' };
    for (const place of places) {
        const s = carried(bot).find((x) => x.where === at[place]);
        if (!s) continue;
        if (place === 'hand') { if (!await skills.emptyHand(bot)) return failed('there is no free space in my inventory to put it away'); took.push(s.name); continue; }
        if (bot.inventory.emptySlotCount() < 1) return failed('there is no free space in my inventory to put it away');
        await bot.unequip(place); took.push(s.name);
    }
    if (!took.length) return done(what === 'armor' ? "i'm not wearing any armor" : 'my hand was already empty');
    const still = () => carried(bot).some((x) => places.some((p) => at[p] === x.where));
    return await until(() => !still(), 1500, bot) ? done(`${what === 'armor' ? 'took off' : 'put away'} my ${took.map(words).join(', ')}`) : failed('it did not come off');
}

const TURN = { nod: [[0, 0.5], [0, -0.3], [0, 0.5], [0, 0]], shake: [[0.6, 0], [-0.6, 0], [0.6, 0], [0, 0]] };
async function gesture({ bot, requester }, { move, times = 1, seconds = 0, player = null }) {
    const n = Math.min(20, Math.max(1, times)), who = player ?? requester, seen = bot.players[who]?.entity;
    if (seen && move !== 'spin') await bot.lookAt(seen.position.offset(0, seen.height ?? 1.62, 0), true);
    if (move === 'jump') {
        let jumped = 0;
        for (let i = 0; i < n && !bot.interrupt_code; i++) {
            const from = bot.entity.position.y; let top = from;
            bot.setControlState('jump', true); await sleep(120); bot.setControlState('jump', false);
            await until(() => { top = Math.max(top, bot.entity.position.y); return bot.entity.onGround && top - from > 0.3; }, 900, bot);
            if (top - from > 0.3) jumped++;
        }
        return jumped ? done(jumped === 1 ? 'jumped' : `jumped ${jumped} times`) : failed("i couldn't get off the ground here");
    }
    if (move === 'sneak') { bot.setControlState('sneak', true); try { await until(() => false, (seconds || 3) * 1000, bot); } finally { bot.setControlState('sneak', false); } return done(`sneaked for ${seconds || 3} seconds`); }
    if (move === 'wave') { for (let i = 0; i < Math.max(3, n) && !bot.interrupt_code; i++) { bot.swingArm('right'); await sleep(280); } return done('waved'); }
    if (move === 'spin') { const yaw = bot.entity.yaw; for (let i = 1; i <= 8 * n && !bot.interrupt_code; i++) { await bot.look(yaw + i * Math.PI / 4, 0, true); await sleep(70); } return done(n === 1 ? 'spun around' : `spun around ${n} times`); }
    const yaw = bot.entity.yaw;
    for (let i = 0; i < n && !bot.interrupt_code; i++) for (const [dy, p] of TURN[move]) { await bot.look(yaw + dy, p, true); await sleep(170); }
    return done(move === 'nod' ? 'nodded' : 'shook my head');
}

async function lookAt({ bot, requester }, { target }) {
    target = aim(bot, target, requester);
    const found = resolveTarget(bot, target, LOOKED_AT);
    if (found.error) return failed(plainly(found.error));
    const at = found.entity ? found.entity.position.offset(0, (found.entity.height ?? 1.6) * 0.9, 0) : found.block.position.offset(0.5, 0.5, 0.5);
    await bot.lookAt(at, true);
    const until_at = Date.now() + 2500; // long enough to be seen, and following whoever moves
    while (Date.now() < until_at && !bot.interrupt_code) { if (found.entity) await bot.lookAt(found.entity.position.offset(0, (found.entity.height ?? 1.6) * 0.9, 0), true); await sleep(100); }
    return done(`looking at ${found.entity?.username ?? words(found.entity?.name ?? found.block.name)}`);
}

async function eat({ bot }, { item_name = null }) {
    await freshen(bot);
    const foods = bot.registry.foodsByName ?? {}, have = Object.keys(counts(bot)), rank = (n) => (/rotten|spider_eye|poison|pufferfish/.test(n) ? -10 : /^golden_|enchanted/.test(n) ? -1 : foods[n]?.foodPoints ?? 0);
    const name = item_name ?? have.filter((n) => foods[n]).sort((a, b) => rank(b) - rank(a))[0];
    if (!name || !counts(bot)[name]) return failed(item_name ? `i don't have any ${words(item_name)}` : "i don't have any food", { code: 'MISSING_ITEMS' });
    if (foods[name] && bot.food >= 20 && !/golden_apple|chorus|honey|milk/.test(name) && bot.game.gameMode !== 'creative') return failed("i'm not hungry, and the game doesn't let me eat when i'm full");
    const before = counts(bot)[name], food = bot.food, off = inOffHand(bot);
    if (off?.name === name && inHand(bot)?.name !== name) await bot.unequip('off-hand');
    if (!await skills.consume(bot, name)) return failed(`didn't manage to eat the ${words(name)}`);
    await until(() => (counts(bot)[name] || 0) < before || bot.food > food, 1500, bot);
    return (counts(bot)[name] || 0) < before || bot.food > food ? done(`${/potion|milk|honey/.test(name) ? 'drank' : 'ate'} ${article(name)}, food is ${Math.round(bot.food)}/20`) : failed(`the ${words(name)} was not eaten`);
}

async function pickUp({ bot }) {
    bot.modes.hold('item_collecting', 0);
    const near = () => Object.values(bot.entities).filter((e) => e.name === 'item' && e.position.distanceTo(bot.entity.position) < 12);
    if (!near().length) return failed("i don't see anything lying around here");
    const before = counts(bot);
    await skills.pickupNearbyItems(bot);
    await sleep(250); await freshen(bot, { maxAge: 0 });
    const after = counts(bot), got = Object.fromEntries(Object.entries(after).map(([k, n]) => [k, n - (before[k] || 0)]).filter(([, n]) => n > 0));
    return Object.keys(got).length ? done(`picked up ${listItems(got)}`) : failed(bot.inventory.emptySlotCount() ? "i couldn't get to what is lying there" : 'my inventory is full');
}

async function putAway({ bot }, { chest = null, ...which }) {
    await freshen(bot);
    const want = meant(bot, which), have = counts(bot);
    const names = Object.keys(want).filter((n) => have[n]);
    if (!names.length) return failed(Object.keys(want).length ? `i don't have any ${Object.keys(want).map(words).join(' or ')}` : 'i have nothing to put away', { code: 'MISSING_ITEMS' });
    const found = chest ? resolveTarget(bot, aim(bot, chest), { blocks: ['chest', 'trapped_chest', 'barrel'], wanted: 'a chest' }) : {};
    if (found.error) return failed(plainly(found.error));
    // what is worn or in the off hand first goes into the bag, where a chest can take it from
    for (const s of carried(bot)) if (want[s.name] && ['off hand', 'head', 'chest', 'legs', 'feet'].includes(s.where)) { try { await bot.unequip({ 'off hand': 'off-hand', chest: 'torso' }[s.where] ?? s.where); } catch { /* no room */ } }
    const before = counts(bot), from = String(bot.output ?? '').length;
    for (const n of names) { if (bot.interrupt_code) break; await skills.putInChest(bot, n, Number.isFinite(want[n]) ? want[n] : -1, found.block ?? null); if (/Could not find a chest|Could not get to the chest/.test(String(bot.output).slice(from))) break; }
    await freshen(bot, { maxAge: 0 });
    const after = counts(bot), put = Object.fromEntries(names.map((n) => [n, before[n] - (after[n] || 0)]).filter(([, k]) => k > 0));
    const why = String(bot.output).slice(from).split('\n').filter((l) => /could not|full|cannot|did not/i.test(l)).at(-1);
    if (!Object.keys(put).length) return failed(why ? plainly(why) : 'nothing went into the chest');
    const kept = names.filter((n) => (after[n] || 0) > (Number.isFinite(want[n]) ? before[n] - want[n] : 0));
    return kept.length ? done(`put ${listItems(put)} in the chest, but not all of it: ${plainly(why ?? 'the rest did not fit')}`, { partly: true }) : done(`put ${listItems(put)} in the chest`);
}

async function viewChest({ bot, mind }, { chest = null }) {
    const found = chest ? resolveTarget(bot, aim(bot, chest), { blocks: ['chest', 'trapped_chest', 'barrel'], wanted: 'a chest' }) : {};
    if (found.error) return failed(plainly(found.error));
    let seen = null; const from = String(bot.output ?? '').length, onSeen = (c) => { seen = c; };
    bot.on('chest_seen', onSeen);
    try { await skills.viewChest(bot, found.block ?? null); } finally { bot.removeListener('chest_seen', onSeen); }
    if (!seen) return failed(plainly(String(bot.output).slice(from).split('\n').filter(Boolean).at(-1) ?? "couldn't open the chest"));
    return done(Object.keys(seen.items).length ? `there's ${listItems(seen.items)} in it` : 'the chest is empty');
}

const RIDES = /(boat|raft|minecart|^horse|donkey|mule|^pig|camel|strider|llama|happy_ghast|skeleton_horse)$/;
async function mount({ bot }, { on = null }) {
    if (bot.vehicle) return done("i'm already riding");
    const fits = (e) => e !== bot.entity && RIDES.test(e.name ?? '') && (!on || e.name === on || e.name.endsWith(`_${on}`)) && !(e.passengers?.length > (/boat|raft|camel|ghast/.test(e.name) ? 1 : 0));
    const e = world.getNearestEntityWhere(bot, fits, 32);
    if (!e) return failed(`i don't see ${on ? article(on) : 'anything to ride'} around here`);
    await skills.goToPosition(bot, e.position.x, e.position.y, e.position.z, 2);
    if (bot.entity.position.distanceTo(e.position) > 5) return failed(`couldn't get to the ${words(e.name)}`);
    await bot.lookAt(e.position.offset(0, 0.4, 0), true);
    if (bot.heldItem) await skills.emptyHand(bot);
    bot.mount(e);
    if (await until(() => bot.vehicle, 2000, bot)) return done(`riding the ${words(e.name)}`);
    return failed(`the ${words(e.name)} didn't let me on${/horse|donkey|mule|llama/.test(e.name) ? ', it may need taming first' : ''}`);
}
async function dismount({ bot }) {
    if (!bot.vehicle) return done("i'm not riding anything");
    return await skills.getOff(bot) ? done('got off') : failed("couldn't get off");
}

const USABLE = /(door|trapdoor|fence_gate|button|lever|bell|note_block|cake)$/;
async function useBlock({ bot }, { block, want = 'use' }) {
    const by_hand = (n) => USABLE.test(n) && !/^iron_/.test(n), fits = (b) => by_hand(b.name) && (b.name === block || b.name.endsWith(`_${block}`) || (block === 'door' && b.name.endsWith('_door')));
    const at = bot.findBlocks({ matching: fits, maxDistance: 24, count: 1 })[0];
    if (!at) return failed(bot.findBlocks({ matching: (b) => /^iron_(trap)?door$/.test(b.name), maxDistance: 24, count: 1 }).length && /door/.test(block) ? "that's an iron door: it only opens with a button, a lever or redstone" : `i don't see ${article(block)} around here`);
    if (bot.entity.position.distanceTo(at) > 3.5) await skills.goToPosition(bot, at.x + 0.5, at.y, at.z + 0.5, 2);
    if (bot.entity.position.distanceTo(at) > 5) return failed(`couldn't get to the ${words(block)}`);
    const state = () => { const b = bot.blockAt(at), p = b?.getProperties?.() ?? {}; return { name: b?.name, open: p.open, powered: p.powered }; }, was = state();
    if (want === 'open' && was.open === true) return done(`the ${words(was.name)} is already open`);
    if (want === 'close' && was.open === false) return done(`the ${words(was.name)} is already closed`);
    await bot.lookAt(at.offset(0.5, 0.5, 0.5), true);
    // the habit of shutting doors that stand open would undo it
    bot.modes.hold('door_closing', 5 * 60_000);
    await (bot._activateBlock ?? bot.activateBlock)(bot.blockAt(at));
    if (was.open === undefined && was.powered === undefined) return done(`used the ${words(was.name)}`);
    if (!await until(() => { const s = state(); return s.open !== was.open || s.powered !== was.powered; }, 1500, bot)) return failed(`the ${words(was.name)} didn't move`);
    const now = state();
    return done(now.open !== was.open ? `${now.open ? 'opened' : 'closed'} the ${words(was.name)}` : `used the ${words(was.name)}`);
}

async function attack({ bot, mind, requester }, { target, num = 1, hits = null, weapon = null }) {
    target = aim(bot, target, requester);
    if (target.player) {
        const name = Object.keys(bot.players).find((p) => p.toLowerCase() === String(target.player).toLowerCase()) ?? target.player, there = bot.players[name];
        if (name === bot.username) return failed("i'm not going to hit myself");
        if (!there) return failed(`there is nobody called ${name} here`);
        if (mind && !mind.mayFightPlayers()) return failed("fighting players is switched off for me", { refused: true });
        if (!there.entity) return failed(`i can't see ${name}. they have to come closer, or tell me where they are`);
        if (there.gamemode === 1 || there.gamemode === 3) return failed(`${name} is in ${there.gamemode === 1 ? 'creative' : 'spectator'} mode, so nothing i do can hurt them`);
        if (weapon && weapon !== 'fist' && !counts(bot)[weapon]) return failed(`i don't have ${article(weapon)}`, { code: 'MISSING_ITEMS' });
        const r = await skills.fightPlayer(bot, name, { hits, weapon });
        const blows = r.landed === 1 ? 'one hit' : `${r.landed} hits`;
        switch (r.outcome) {
            case 'died': return done(r.text ? `got ${name}: "${r.text}"` : `${name} is dead`);
            case 'hits': return done(`hit ${name}${r.landed > 1 ? ` ${r.landed} times` : ''}`);
            case 'no effect': return r.landed ? done(`hit ${name} ${r.landed} of ${hits} times`) : failed(`my hits do nothing to ${name}: fighting between players is probably off on this server, or this place is protected`);
            case 'left': return failed(`${name} left the game after ${blows}`);
            case 'lost': return failed(`lost sight of ${name} after ${blows}, and they didn't come back`);
            case 'time': return failed(`fought ${name} for 4 minutes and landed ${blows}, but they are still alive`);
            case 'interrupted': return failed('interrupted');
            default: return failed(`something went wrong in the fight after ${blows}`);
        }
    }
    const start = Date.now();
    let killed = 0, last = '', type = target.entity_type;
    bot.fight_with = weapon ?? undefined;
    try {
        if (type) for (let i = 0; i < num && !bot.interrupt_code; i++) {
            if (hits) { last = await hitMob(bot, resolveTarget(bot, target, ATTACKED), hits); break; }
            if (!world.getNearestEntityWhere(bot, (e) => e.name === type, 48)) break;
            if (!await skills.attackNearest(bot, type, true)) break;
            killed++;
        } else {
            const found = resolveTarget(bot, target, ATTACKED);
            if (found.error) return failed(plainly(found.error));
            type = found.entity.name;
            if (hits) last = await hitMob(bot, found, hits); else if (await skills.attackNearest(bot, type, true, found.entity)) killed = 1;
        }
    } finally { bot.fight_with = undefined; }
    if (hits) return typeof last === 'number' ? (last ? done(`hit the ${words(type)}${last > 1 ? ` ${last} times` : ''}`) : failed(`didn't manage to hit the ${words(type)}`)) : failed(last);
    if (killed >= num) return done(killed === 1 ? `killed the ${words(type)}` : `killed ${killed} ${words(type)}s`);
    const why = String(bot.output ?? '').split('\n').filter((l) => /did not|could not|no way|has not/i.test(l)).at(-1);
    return failed(`${killed ? `killed ${killed} of ${num}, then ` : ''}${why ? plainly(why) : `didn't find ${killed ? 'another' : 'a'} ${words(type)}`}`, { secs: Math.round((Date.now() - start) / 1000) });
}
async function hitMob(bot, found, hits) {
    if (found.error) return plainly(found.error);
    const e = found.entity; let landed = 0;
    const onHurt = (x) => { if (x === e) landed++; };
    bot.on('entityHurt', onHurt);
    try {
        for (let i = 0; i < hits * 4 && landed < hits && !bot.interrupt_code && bot.entities[e.id] === e; i++) {
            if (bot.entity.position.distanceTo(e.position) > 3) await skills.goToPosition(bot, e.position.x, e.position.y, e.position.z, 2);
            await bot.lookAt(e.position.offset(0, (e.height ?? 1.6) * 0.8, 0), true);
            bot.attack(e); await sleep(650);
        }
    } finally { bot.removeListener('entityHurt', onHurt); }
    return landed;
}

async function goTo({ bot, requester }, { target, closeness = 3 }) {
    target = aim(bot, target, requester);
    if (target.player) {
        const name = Object.keys(bot.players).find((p) => p.toLowerCase() === target.player.toLowerCase()) ?? target.player;
        if (!bot.players[name]?.entity) return failed(bot.players[name] ? `i can't see ${name} from here, they are too far away` : `there is nobody called ${name} here`);
        if (await skills.goToPlayer(bot, name, Math.min(closeness, 3))) return done(`i'm next to ${name}`);
        const e = bot.players[name]?.entity;
        return failed(e ? `couldn't get to ${name}: i'm still ${Math.round(e.position.distanceTo(bot.entity.position))} blocks away` : `lost sight of ${name} on the way`);
    }
    const found = target.block_loc ? null : resolveTarget(bot, target, {});
    if (found?.error) return failed(plainly(found.error), { code: 'NO_BLOCK_NEARBY' });
    const p = target.block_loc ? { x: target.block_loc[0] + 0.5, y: target.block_loc[1], z: target.block_loc[2] + 0.5 } : (found.entity ?? found.block).position;
    await skills.goToPosition(bot, p.x, p.y, p.z, closeness);
    const now = found?.entity?.position ?? p, away = Math.hypot(now.x - bot.entity.position.x, now.y - bot.entity.position.y, now.z - bot.entity.position.z);
    const what = target.block_loc ? target.block_loc.join(' ') : `the ${words(target.entity_type ?? target.block_type ?? found.entity?.name ?? 'spot')}`;
    return away <= closeness + 2.5 ? done(`i'm at ${what}`) : failed(`couldn't get to ${what}: still ${Math.round(away)} blocks away`, { code: 'NO_PATH' });
}

/** The words of an older skill's report ("You do not have any dirt to give.") as the companion would say them. */
export function plainly(text) {
    return String(text ?? '').trim().replace(/\.$/, '').replace(/^You do not have/i, "i don't have").replace(/^Could not/i, "couldn't").replace(/^You /, 'i ').replace(/\b[Yy]our\b/g, 'my').replace(/\byou\b/g, 'i').replace(/^([A-Z])(?=[a-z' ])/, (m) => m.toLowerCase());
}
export function article(name) {
    const n = words(name);
    if (/(boots|leggings|shears|pants|dirt|sand|gravel|wool|bread|coal|wheat|leather|string|seeds|glass|ice|snow|beef|porkchop|planks|cobblestone|stone|netherrack|obsidian)$/.test(n)) return n;
    return `${/^[aeiou]/.test(n) ? 'an' : 'a'} ${n}`;
}

export const BASIC_IMPLS = { basic_give: give, basic_drop: drop, basic_equip: equip, unequip, gesture, look_at: lookAt, basic_eat: eat, pick_up_items: pickUp, basic_store: putAway, basic_view: viewChest, mount, dismount, use_block: useBlock, basic_attack: attack, basic_go_to: goTo };

const O = (properties, required = []) => ({ type: 'object', properties, required });
const TARGET = { type: 'object', format: 'target', description: 'Object with exactly one field: player | entity_type | entity_id | block_type | block_loc ([x,y,z]).' };
const ENEMY = { type: 'object', format: 'target', description: 'Object with exactly one field: player (a name) | entity_type | entity_id.' };
export const BASICS = [
    { name: 'give_player', impl: 'basic_give', description: 'Walk to a player and hand them things: listed items, everything, what is in its hands, or its armor. All in one go.', params: O({ player_name: { type: 'string', description: 'Who gets them.' }, what: WHAT, items: ITEMS, except: EXCEPT }, ['player_name']), examples: ['give me 5 bread', 'give me everything you have', 'drop me all your items', 'hand me what you are holding', 'give Ann your armor'], timeout_s: 120 },
    { name: 'discard', impl: 'basic_drop', description: 'Drop things on the ground where it stands: listed items, everything, what is in its hands, or its armor.', params: O({ what: WHAT, items: ITEMS, except: EXCEPT }), examples: ['drop the dirt', 'throw away the rotten flesh', 'drop whatever is in your hands', 'empty your inventory'], stationary: true, timeout_s: 30 },
    { name: 'equip', impl: 'basic_equip', description: 'Hold an item, or put armor on, or put something in the off hand. "hand" empties the hand.', params: O({ item_name: { type: 'string', format: 'item_name', description: 'The item to hold or wear.' }, hand: { type: 'string', enum: ['main', 'off'], default: 'main', description: 'Which hand.' } }, ['item_name']), examples: ['hold your sword', 'equip the iron pickaxe', 'put the shield in your off hand', 'put on your helmet'], stationary: true, timeout_s: 20 },
    { name: 'unequip', impl: 'unequip', description: 'Put away what is in the main hand or off hand, or take the armor off. Keeps it in the inventory.', params: O({ what: { type: 'string', enum: ['hand', 'off_hand', 'armor'], description: 'What to take off.' } }, ['what']), examples: ['put that away', 'take off your armor', 'empty your hand'], stationary: true, timeout_s: 20 },
    { name: 'gesture', impl: 'gesture', description: 'A small movement: jump, sneak, wave, nod, shake the head or spin around.', params: O({ move: { type: 'string', enum: ['jump', 'sneak', 'wave', 'nod', 'shake', 'spin'] }, times: { type: 'integer', minimum: 1, maximum: 20, default: 1 }, seconds: { type: 'number', minimum: 0, maximum: 120, default: 0, description: 'sneak: how long' }, player: { type: 'string', description: 'Whom to face. The one who asked if left out.' } }, ['move']), examples: ['jump', 'jump three times', 'wave at me', 'crouch', 'say yes by nodding'], stationary: true, timeout_s: 150 },
    { name: 'look_at', impl: 'look_at', description: 'Turn to look at a player, a creature or a block.', params: O({ target: TARGET }, ['target']), examples: ['look at me', 'look at that cow', 'face the chest'], stationary: true, timeout_s: 20 },
    { name: 'consume', impl: 'basic_eat', description: 'Eat or drink something it carries. The best food if no item is named.', params: O({ item_name: { type: 'string', format: 'item_name', description: 'What to eat.' } }), examples: ['eat something', 'eat some bread', 'drink the milk'], stationary: true, timeout_s: 30 },
    { name: 'pick_up_items', impl: 'pick_up_items', description: 'Pick up everything lying on the ground nearby.', params: O({}), examples: ['pick that up', 'grab the items on the ground', 'collect the drops'], timeout_s: 90 },
    { name: 'put_in_chest', impl: 'basic_store', description: 'Put things in a chest: the nearest or the one given. Listed items, everything, what is in its hands, or its armor.', params: O({ what: WHAT, items: ITEMS, except: EXCEPT, chest: { type: 'object', format: 'target', description: 'Which chest, as {"block_loc": [x,y,z]}. The nearest if left out.' } }), examples: ['put the cobblestone in the chest', 'store all your stuff', 'put everything except your tools away'], timeout_s: 240 },
    { name: 'view_chest', impl: 'basic_view', description: 'Open a chest and see what is in it: the nearest or the one given.', params: O({ chest: { type: 'object', format: 'target', description: 'Which chest, as {"block_loc": [x,y,z]}. The nearest if left out.' } }), examples: ['look in the chest', "what's in that chest"], timeout_s: 60 },
    { name: 'mount', impl: 'mount', description: 'Get in or on the nearest boat, minecart, horse or other thing to ride.', params: O({ on: { type: 'string', description: 'What to ride, like boat, minecart or horse. The nearest of any kind if left out.' } }), examples: ['get in the boat', 'ride that horse', 'hop in the minecart'], timeout_s: 60 },
    { name: 'dismount', impl: 'dismount', description: 'Get off or out of what it rides.', params: O({}), examples: ['get out of the boat', 'get off'], stationary: true, timeout_s: 10 },
    { name: 'use_block', impl: 'use_block', description: 'Open, close or use a door, trapdoor, gate, button, lever, bell or note block nearby.', params: O({ block: { type: 'string', description: 'The kind of block: door, trapdoor, fence_gate, button, lever, bell, note_block, or an exact block id.' }, want: { type: 'string', enum: ['open', 'close', 'use'], default: 'use' } }, ['block']), examples: ['open the door', 'close the gate', 'press the button', 'flip the lever', 'ring the bell'], timeout_s: 60 },
    { name: 'attack', impl: 'basic_attack', description: 'Fight a creature or a player until it is dead, following it when it runs. With hits, only that many hits. It is only done when the server says the target died.', params: O({ target: ENEMY, num: { type: 'integer', minimum: 1, maximum: 64, default: 1, description: 'With entity_type: how many to kill.' }, hits: { type: 'integer', minimum: 1, maximum: 50, description: 'Stop after this many hits: "hit me", "slap him" (1-3). Leave out to fight to the death.' }, weapon: { type: 'string', description: '"fist" for bare hands, or an item id it carries. Its best weapon if left out.' } }, ['target']), examples: ['kill that zombie', 'fight me', 'kill me with your fist', 'hit steve', 'kill 3 cows'], timeout_s: 600 },
    { name: 'go_to', impl: 'basic_go_to', description: 'Walk to a player, the nearest creature or block of a kind, or a position.', params: O({ target: TARGET, closeness: { type: 'number', minimum: 0, maximum: 64, default: 3, description: 'How close to get.' } }, ['target']), examples: ['go to Alex', 'walk to the nearest oak log', 'go to 100 64 -20'], timeout_s: 600 },
];
