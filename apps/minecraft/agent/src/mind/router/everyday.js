// Everyday requests, understood without asking Claude: what it carries and how it is, handing things over, holding and
// wearing them, small movements, chests, doors, rides, eating, sleeping, fighting. The phrases are taken apart into what to
// do, with which things and to whom, so one rule covers many ways of saying it. Anything it is not sure of gives null,
// and then Claude reads the message. What comes out is a plan of ordinary skills, or an answer made from the real state.
import { listItems } from '../../body/self.js';
import { normalizeItem } from '../skills/builtins.js';
import { simplePlan } from './simple_tasks.js';

const NUMBERS = { a: 1, an: 1, one: 1, once: 1, two: 2, twice: 2, both: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, dozen: 12, twenty: 20 };
const number = (w) => (/^\d+$/.test(w ?? '') ? Number(w) : NUMBERS[w]);
const words = (n) => String(n).replace(/_/g, ' ');

const LEAD = /^(?:hey|ok(?:ay)?|yo|so|now|alright|cool|nice|and|then|also|please|pls|just|quickly|(?:can|could|would|will) (?:you|u)(?: please| just)?|i (?:want|need|'d like|would like) (?:you|u) to|go ahead and|you (?:can|should|have to|need to)|try to|try and|lets|let's)[\s,]+/;
const TAIL = /[\s,]+(?:please|pls|plz|now|right now|real quick|quickly|thanks|thank you|thx|ok(?:ay)?|for me|bro|dude|man|buddy|then|already|lol|a sec(?:ond)?|again)$/;

/** Lower case, without the words that only make it polite. */
export function core(text) {
    let t = String(text ?? '').toLowerCase().replace(/[’‘]/g, "'").replace(/[“”"]/g, '').replace(/\b(what|that|where|how)s\b/g, "$1's").replace(/\b(you|we|they)re\b/g, "$1're").replace(/\b(don|doesn|didn|isn|can)t\b/g, "$1't").replace(/\s+/g, ' ').trim().replace(/[\s.!?~]+$/, '');
    for (let i = 0; i < 5; i++) { const was = t; t = t.replace(LEAD, '').replace(TAIL, '').replace(/[\s.!?,]+$/, ''); if (t === was) break; }
    return t;
}

const FAMILIES = [
    [/^(?:wood|logs?|tree trunks?)$/, /_(?:log|stem|wood)$/], [/^planks?$/, /_planks$/], [/^(?:food|snacks?)$/, 'food'],
    [/^tools?$/, /_(?:pickaxe|axe|shovel|hoe)$|^shears$|^flint_and_steel$|^fishing_rod$/], [/^weapons?$/, /_(?:sword|axe)$|^bow$|^crossbow$|^trident$|^mace$/],
    [/^armou?r$/, /_(?:helmet|chestplate|leggings|boots)$|^elytra$/], [/^(?:picks?|pickaxes?)$/, /_pickaxe$/], [/^axes?$/, /_axe$/], [/^seeds?$/, /_seeds$/], [/^cobble$/, /^cobblestone$/],
    [/^ores?$/, /_ore$|^raw_/], [/^(?:meat|raw meat)$/, /beef|porkchop|mutton|chicken|rabbit$/],
];
const singular = (n) => [n, n.replace(/ves$/, 'f'), n.replace(/(ch|sh|s|x)es$/, '$1'), n.replace(/ies$/, 'y'), n.replace(/s$/, '')];

/** The names among `have` that a word like "planks", "sword" or "iron pickaxe" means. */
export function matching(word, have, isFood = () => false) {
    const w = word.trim().replace(/^(?:of |the |your |my |any |some )+/, '').replace(/ (?:blocks?|items?)$/, '').trim();
    if (!w) return [];
    const family = FAMILIES.find(([re]) => re.test(w))?.[1];
    if (family) return have.filter((n) => (family === 'food' ? isFood(n) : family.test(n)));
    const forms = [...new Set([...singular(w.replace(/ /g, '_')), normalizeItem(w)])];
    const exact = have.filter((n) => forms.includes(n));
    return exact.length ? exact : have.filter((n) => forms.some((f) => f.length > 2 && n.endsWith(`_${f}`)));
}

const ALL = /^(?:everything|every(?:thing)? (?:single )?(?:item|thing)|all|it all|all of it|literally everything|(?:all (?:of )?)?(?:your|the|ur) (?:whole |entire )?(?:stuff|items?|things|inventory|inv|loot|belongings|possessions)|all (?:the )?(?:stuff|items|things)|(?:everything|whatever|what|anything|all|all the (?:stuff|items|things))(?: that)? (?:you|u)(?:'ve| have|'re| are)?(?: got)?(?: (?:have|carry|own|carrying|holding on to|on you))?)(?: on (?:you|u)| in your inventory| you(?:'ve| have)(?: got)?)?$/;
const HANDS = /^(?:(?:what|whatever|everything|anything|that|the (?:thing|item|stuff|block|blocks|items|things)|stuff|all)?(?:'s| is| you have| you've got| that's| that is)? ?(?:in|from) (?:your|ur|both) (?:main |bare )?hands?|(?:what|whatever|everything|that|the (?:thing|item|stuff|block|one))(?: that)? (?:you're|you are|ur|youre|u r|u are) holding(?: (?:right now|in your hands?))?|what you hold|it|that|this)$/;

/**
 * Which of its things a phrase means: {what: 'everything'|'in_hands'|'armor'|'listed', items?, except?, missing?}, or null when it
 * can't be told. Counts of -1 mean all of it.
 */
export function things(phrase, { counts, isFood, hand = null, isItem = () => false }) {
    let p = phrase.trim(); const have = Object.keys(counts);
    const but = /^(.*?)[, ]+(?:except|but not|but keep|apart from|besides|other than|and keep)(?: for)? (.+)$/.exec(p);
    let except = [];
    if (but) {
        p = but[1].trim();
        for (const part of but[2].split(/,| and /)) except.push(...matching(part, have, isFood));
        if (!except.length && !but[2].split(/,| and /).every((x) => isItem(normalizeItem(singular(x.trim().replace(/^(?:the|your|my) /, '').replace(/ /g, '_')).at(-1))))) return null;
    }
    // "even its dirt", "including your armor": already in everything
    p = p.replace(/[, ]+(?:even|including|incl)(?: the| your| ur)? [a-z ]+$/, '').trim();
    if (ALL.test(p)) return { what: 'everything', ...(except.length ? { except: [...new Set(except)] } : {}) };
    if (but) return null;
    if (HANDS.test(p)) return { what: 'in_hands' };
    if (/^(?:all )?(?:of )?(?:your|the|ur) armou?r(?: you're wearing| you are wearing)?$/.test(p)) return have.some((n) => FAMILIES[5][1].test(n)) ? { what: 'listed', items: Object.fromEntries(have.filter((n) => FAMILIES[5][1].test(n)).map((n) => [n, -1])) } : { what: 'armor' };
    const items = {}, missing = [];
    for (const part of p.split(/\s*(?:,| and | & |\+)\s*/).filter(Boolean)) {
        const m = /^(?:(all|half|the rest|some|a few|a couple|a bunch|a stack|\d+(?: stacks?)?|(?!(?:your|the|my|ur|those|these|that) )[a-z]+)(?: more)?(?: of)? )?(?:(your|the|my|ur|those|these|that) )?(.+)$/.exec(part);
        let [, amount = '', own = '', name] = m;
        // "oak planks" is not an amount of planks
        if (amount && number(amount.split(' ')[0]) === undefined && !/^(?:all|half|the rest|some|a few|a couple|a bunch|a stack)$/.test(amount)) { name = `${amount} ${own ? `${own} ` : ''}${name}`; amount = ''; own = ''; }
        const names = matching(name, have, isFood);
        const count = /^\d+ stack/.test(amount) ? Number(amount.split(' ')[0]) * 64 : amount === 'a stack' ? 64 : amount === 'a few' ? 4 : amount === 'a couple' ? 2 : amount === 'some' || amount === 'a bunch' ? 8 : number(amount);
        if (!names.length) {
            const id = [normalizeItem(name), ...singular(name.replace(/ /g, '_'))].find(isItem);
            if (!id) return null; // not a thing it knows: Claude should look at this
            missing.push({ item: id, said: name, count: count ?? 1, own: !!own || amount === 'all' });
            continue;
        }
        const vague = /^(?:some|a few|a couple|a bunch)$/.test(amount), one = count === undefined && !amount && own && !/s$/.test(name) && names.length > 1 && !FAMILIES.some(([re]) => re.test(name) && !/^(?:pick|axe)/.test(name));
        const total = names.reduce((a, n) => a + counts[n], 0);
        if (amount === 'half') { let left = Math.max(1, Math.floor(total / 2)); for (const n of names) { const k = Math.min(left, counts[n]); if (k) items[n] = k; left -= k; } }
        // "your sword" is one sword: the one in its hand, else the best
        else if (one) items[names.includes(hand?.name) ? hand.name : best(names)] = -1;
        else if (count === undefined) for (const n of names) items[n] = -1;
        else {
            // "a pickaxe" is one of them, not one of each; "5 planks" are made up from the kinds there are
            let left = count; for (const n of names.sort((a, b) => counts[b] - counts[a])) { const k = Math.min(left, counts[n]); if (k > 0) items[n] = (items[n] ?? 0) + k; left -= k; }
            if (left > 0 && !vague) missing.push({ item: names[0], count, short: count - left, own: !!own });
        }
    }
    return { what: 'listed', items, ...(missing.length ? { missing } : {}) };
}

const TIER = ['netherite', 'diamond', 'iron', 'stone', 'golden', 'chainmail', 'leather', 'wooden'];
const best = (names) => [...names].sort((a, b) => { const t = (n) => { const i = TIER.findIndex((x) => n.startsWith(x)); return i < 0 ? 99 : i; }; return t(a) - t(b); })[0];
const act = (skill, params = {}, why = '') => ({ skill, params, why: why || words(skill) });
const STOPPABLE = 'fighting|attacking|hitting|killing|punching|following|moving|walking|running|jumping|digging|mining|building|chopping|chasing|crouching|sneaking|spinning|dancing|swimming|farming|collecting|working|looking|everything|that|it|this|doing that|doing this|what you(?:\'re| are) doing|what you are doing|all';
const STOP = new RegExp(`^(?:(?:stop|cancel|halt|abort|freeze|never ?mind|nvm|quit it|enough|that's enough|thats enough|cut it out|knock it off|truce|peace)(?: (?:it|now|please))?|(?:stop|quit|cancel|no more|cut out) (?:${STOPPABLE})(?: (?:me|us|it|that|them|him|her|around))?)$`);
const RIDE = 'boat|raft|minecart|cart|horse|donkey|mule|pig|camel|strider|llama|ghast';
const PRESSED = { door: 'door', 'front door': 'door', 'back door': 'door', gate: 'fence_gate', 'fence gate': 'fence_gate', trapdoor: 'trapdoor', 'trap door': 'trapdoor', button: 'button', lever: 'lever', switch: 'lever', bell: 'bell', 'note block': 'note_block' };

/**
 * @param {object} w - what it knows at this moment: {requester, players: names, counts, hand, off, worn: names, isItem, isBlock, isMob, isFood,
 *   places: names, fightPlayers, status(): one line about what it is doing, health, food, position}
 * @returns {{fast: 'stop'|'come'|'follow'|'stay'} | {answer: string} | {say: string, steps: object[], impossible?: string} | null}
 */
export function everyday(text, w) {
    if (/\n/.test(text)) return null;
    const t = core(text);
    if (!t || t.length > 160) return null;
    const one = clause(t, w);
    if (one) return one;
    // several everyday things in one message, each understood on its own
    const parts = t.split(/\s*(?:,? and then|,? then|;|,? and|,)\s+/).map((p) => core(p)).filter(Boolean);
    // a list belongs to one verb: "give me the dirt, the bread and the torches"
    if (parts.length < 2 || parts.length > 5) return null;
    const steps = []; let say = '', then = w, last = null;
    for (const p of parts) {
        // "make a chest and hand it to me": "it" is the chest, not what happens to be in the hand now
        const refers = steps.length > 0 && /\b(?:it|them|that|those|this|these|one|ones)\b/.test(p);
        if (refers && !last) return null;
        let r = clause(p, refers ? { ...then, hand: { name: last.item, count: last.count }, off: null } : then);
        if (r?.fast === 'come') r = { say: '', steps: [act('go_to', { target: { player: w.requester }, closeness: 2 }, 'come over')] };
        if (!r?.steps?.length || r.impossible) return null;
        for (const step of r.steps) {
            if (refers && step.params?.what === 'in_hands') step.params = { ...step.params, what: 'listed', items: { [last.item]: last.count } };
            const { item, item_name, count, num, items, what } = step.params ?? {}, named = item ?? item_name, several = Object.entries(items ?? {});
            if (named && named !== 'hand') last = { item: named, count: count ?? num ?? w.counts[named] ?? 1 };
            else if (several.length === 1) last = { item: several[0][0], count: several[0][1] };
            else if (several.length || what === 'everything' || step.params?.target?.entity_type) last = null;
            // what a step brings can be handed over or worn by the next
            if (named && /^(?:obtain_item|take_from_chest)$/.test(step.skill)) then = { ...then, counts: { ...then.counts, [named]: Math.max(then.counts[named] ?? 0, last.count > 0 ? last.count : 1) } };
        }
        steps.push(...r.steps); say ||= r.say;
    }
    return { say, steps };
}

function clause(t, w) {
    let m;
    // "put it all in the chest except your pickaxe": what stays belongs to the things, not to the chest
    if ((m = /^((?:put|store|stash|drop|dump|give|throw|hand|bring) (?:me |us )?)(everything|all your (?:stuff|items|things)|it all)((?: .+?)?)[, ]+(except|but not|but keep|apart from|besides|other than|and keep) (.+)$/.exec(t)) && m[3]) t = `${m[1]}${m[2]} ${m[4]} ${m[5]}${m[3]}`;
    const at = w.position ? `${Math.floor(w.position.x)} ${Math.floor(w.position.y)} ${Math.floor(w.position.z)}` : 'nowhere yet';
    // ---- fast ones ----
    if (STOP.test(t)) return { fast: 'stop' };
    if (/^(?:come(?: over)?(?: here| to me| back| back here| back to me| over here)?|(?:get|hurry) (?:over )?here|over here|tp to me|get back here)$/.test(t)) return { fast: 'come' };
    if (/^(?:follow(?: me| along)?|come with me|come along|keep following me|tag along)$/.test(t)) return { fast: 'follow' };
    if (/^(?:stay|stay (?:here|there|put|still|where you are)|wait|wait here|wait there|hold on|hold still|sit(?: still| down| tight| there| here)?|stand still|stand there|don'?t move|do not move|do nothing)$/.test(t)) return { fast: 'stay' };
    // ---- questions about itself ----
    if (/^(?:what(?:'s| is|s) in (?:your|ur) (?:inventory|inv|bag|pockets|backpack)|what (?:do|did) (?:you|u) (?:have|got|carry)(?: on (?:you|u)| right now| with you| in your inventory)?|what (?:items|stuff|things) do (?:you|u) have(?: on (?:you|u))?|what(?:'ve| have) (?:you|u) got(?: on (?:you|u))?|(?:show|tell) me (?:your inventory|what you have|what you've got)|what are you carrying|inv(?:entory)?|do you have anything|are you carrying anything)$/.test(t)) return { answer: ownThings(w) };
    if (/^(?:what(?:'s| is|s) (?:that )?in (?:your|ur) (?:main |off ?)?hands?|what (?:are|r) (?:you|u) holding|what(?:'s| is) that you're holding|(?:is|do you have) (?:there )?anything in your hands?|are you holding anything)$/.test(t)) {
        const held = [w.hand && listItems({ [w.hand.name]: w.hand.count }), w.off && `${listItems({ [w.off.name]: w.off.count })} in my off hand`].filter(Boolean);
        return { answer: held.length ? held.join(', and ') : 'nothing, my hands are empty' };
    }
    if (/^what (?:are|r) (?:you|u) wearing$|^are you wearing any armou?r$/.test(t)) return { answer: w.worn?.length ? `i'm wearing ${w.worn.map(words).join(', ')}` : "no armor, i'm not wearing anything" };
    if ((m = /^(?:how (?:many|much) (.+?) (?:do|have) (?:you|u) (?:have|got|carry)(?: left| on you)?|(?:do|have) (?:you|u) (?:have|got|carry) (?:any |some |a |an |the )?(.+?)(?: on you| left| with you)?)$/.exec(t))) {
        const name = m[1] ?? m[2], names = matching(name, Object.keys(w.counts), w.isFood);
        if (names.length) return { answer: `${m[2] ? 'yes, ' : ''}${listItems(Object.fromEntries(names.map((n) => [n, w.counts[n]])))}` };
        if ([normalizeItem(name), ...singular(name.replace(/ /g, '_'))].some(w.isItem) || FAMILIES.some(([re]) => re.test(name))) return { answer: `${m[2] ? 'no, ' : ''}i don't have any ${words(name)}` };
        return null;
    }
    if (/^(?:where (?:are|r) (?:you|u)(?: at| now)?|where you at|what(?:'s| are) your (?:coords|coordinates|position|location)|(?:your )?coords)$/.test(t)) return { answer: `i'm at ${at}${w.dimension && w.dimension !== 'overworld' ? ` in the ${w.dimension.replace('the_', '')}` : ''}` };
    if (/^(?:how(?:'s| is) your health|what(?:'s| is) your (?:health|hp|hunger|food)|how much (?:health|hp|food) do you have|hp|health|are you (?:hungry|hurt|ok|okay|alright))$/.test(t)) return { answer: `health ${Math.round(w.health)}/20, food ${Math.round(w.food)}/20` };
    if (/^(?:status|stats|wyd|what (?:are|r) (?:you|u) (?:doing|up to)(?: right now)?)$/.test(t)) return { answer: w.status() };
    // ---- fighting ----
    // "hit me twice with your sword": how often goes last
    t = t.replace(/^((?:hit|punch|slap|smack|poke) .+?) (once|twice|(?:\d+|two|three|four|five) times) ((?:with|using) .+)$/, '$1 $3 $2');
    const f = /^(?:(?:come|go)(?: over)?(?: here)?(?: and| to)? )?(hit|punch|slap|smack|poke|fight|attack|kill|murder|slay|beat(?: up)?|duel|fight with)(?: up)? (?:(\d+|an?|one|two|three|four|five|all (?:of )?the|all|the nearest|nearest|the|that|those|this|any|some)\s)?(me|@?[\w. ]{2,30}?)(?: (?:until (?:i|he|she|they|it) (?:die|dies|is dead)|to (?:the )?death))?(?:[, ]+\(?(?:just |only )?(?:with|using) (?:just |only )?(?:your |ur |a |an |the |my )?(?:own |bare )?([a-z _]+?)\)?)?(?: (once|twice|\d+ times|(?:two|three|four|five) times))?$/.exec(t.replace(/[()]/g, ' ').replace(/\s+/g, ' ').trim());
    if (f) {
        const [, verb, many, who, tool, times] = f;
        const name = who.replace(/^@/, '').trim(), player = name === 'me' ? w.requester : w.players.find((p) => p.toLowerCase() === name);
        const few = /hit|punch|slap|smack|poke/.test(verb), hits = times ? number(times.split(' ')[0]) : few ? 1 : null;
        let weapon = null;
        if (tool) { if (/^(?:fists?|hands?|knuckles)$/.test(tool)) weapon = 'fist'; else { weapon = best(matching(tool, Object.keys(w.counts), w.isFood)) ?? null; if (!weapon) return / (?:and|then) /.test(tool) ? null : { answer: `i don't have a ${tool}` }; } }
        else if (verb === 'punch' || verb === 'slap') weapon = 'fist';
        if (player && !many) {
            if (!w.fightPlayers) return { say: '', steps: [], impossible: "i don't fight players here, that's switched off" };
            return { say: few ? 'ok, here it comes' : name === 'me' ? "alright, you asked for it" : `ok, going after ${player}`, steps: [act('attack', { target: { player }, ...(hits ? { hits } : {}), ...(weapon ? { weapon } : {}) }, few ? `hit ${player}` : `fight ${player} until they are dead`)] };
        }
        if (/ (?:and|then) /.test(name)) return null;
        const mob = [name.replace(/ /g, '_'), ...singular(name.replace(/ /g, '_'))].find(w.isMob);
        const num = many && /^all/.test(many) ? 12 : number(many) ?? 1;
        if (mob) return { say: '', steps: [act('attack', { target: { entity_type: mob }, ...(few && hits ? { hits } : { num }), ...(weapon ? { weapon } : {}) }, `${few ? 'hit' : 'kill'} ${num > 1 ? `${num} ${words(mob)}s` : `the ${words(mob)}`}`)] };
    }
    // ---- chests, before handing over: "put", "drop" and "take" also go with them ----
    const box = '(?:the|that|this|a|your|my|our|nearest|the nearest)? ?(?:nearby )?(?:chest|barrel|box|crate|storage)s?(?: over there| nearby| here)?';
    if ((m = new RegExp(`^(?:put|store|stash|deposit|dump|drop|place|throw|stick) (.+?) (?:in|into|inside|in to) ${box}$`).exec(t))) {
        const x = things(m[1], w); if (!x) return null;
        if (x.missing && !Object.keys(x.items).length) return { answer: `i don't have any ${x.missing.map((y) => words(y.item)).join(' or ')}` };
        const { missing, ...which } = x; return { say: '', steps: [act('put_in_chest', which, 'put it in the chest')] };
    }
    if ((m = new RegExp(`^(?:take|get|grab|fetch|bring me|get me|give me) (.+?) (?:from|out of|in) ${box}$`).exec(t))) {
        const mine = /^(?:bring|get|give) me/.test(t), part = /^(?:(all|\d+|[a-z]+) (?:of )?)?(?:the |your |my )?(.+)$/.exec(m[1]);
        let n = part[1] === 'all' ? -1 : number(part[1]), name = part[1] && part[1] !== 'all' && n === undefined ? `${part[1]} ${part[2]}` : part[2];
        const id = [normalizeItem(name), ...singular(name.replace(/ /g, '_'))].find(w.isItem);
        if (!id) return null;
        const steps = [act('take_from_chest', { items: { [id]: n ?? -1 } }, `take ${words(id)} from the chest`)];
        if (mine) steps.push(act('give_player', { player_name: w.requester, what: 'listed', items: { [id]: n ?? -1 } }, `hand it to ${w.requester}`));
        return { say: '', steps };
    }
    if (new RegExp(`^(?:what(?:'s| is|s) in ${box}|(?:open|check|look in|look inside|look into|view|search) ${box})$`).test(t)) return { say: '', steps: [act('view_chest', {}, 'look in the chest')] };
    // ---- holding, wearing ----
    if (/^(?:take off|remove|unequip) (?:all )?(?:your |the )?(?:armou?r|clothes|gear)$/.test(t)) return { say: '', steps: [act('unequip', { what: 'armor' }, 'take the armor off')] };
    if (/^(?:put (?:that|it|this|your (?:weapon|sword|tool|hand)|the (?:weapon|sword|tool)|what you're holding) away|empty your hands?|unequip(?: (?:that|it|your hand))?|free your hands?)$/.test(t)) return { say: '', steps: [act('unequip', { what: 'hand' }, 'put it away')] };
    if (/^(?:put on|wear|equip) (?:all )?(?:your |the |some )?armou?r$/.test(t)) {
        const have = Object.keys(w.counts), pieces = ['helmet', 'chestplate', 'leggings', 'boots'].map((k) => best(have.filter((n) => n.endsWith(k)))).filter(Boolean);
        return pieces.length ? { say: '', steps: pieces.map((n) => act('equip', { item_name: n }, `put on the ${words(n)}`)) } : { answer: "i don't have any armor" };
    }
    if ((m = /^(?:hold|equip|wield|take out|pull out|get out|bring out|switch to|put on|wear)(?: up)? (?:your |the |a |an |my |some )?(.+?)(?: in (?:your |the )?((?:off|other|left|main|right)?[- ]?hand)s?)?$/.exec(t)) && !/^(?:my|your) hand$/.test(m[1])) {
        const names = matching(m[1], Object.keys(w.counts), w.isFood), name = best(names);
        if (name) return { say: '', steps: [act('equip', { item_name: name, ...(/off|other|left/.test(m[2] ?? '') ? { hand: 'off' } : {}) }, `take the ${words(name)}`)] };
        const known = [normalizeItem(m[1]), ...singular(m[1].replace(/ /g, '_'))].some(w.isItem) || FAMILIES.some(([re]) => re.test(m[1]));
        return known ? { answer: `i don't have any ${words(m[1])}` } : null;
    }
    // ---- handing over and dropping ----
    const others = w.players.map((p) => p.toLowerCase().replace(/[^\w]/g, '\\$&')).join('|') || '\0';
    let to = null, phrase = null;
    if ((m = new RegExp(`^(?:give|hand|toss|throw|pass|drop|bring|share) (?:me|us)(?: back)? (.+?)$`).exec(t)) || (m = /^(?:give|hand|toss|throw|pass|drop|bring|share)(?: over)? (.+?) (?:to|for|with|in front of|by|at|near) (?:me|us)$/.exec(t)) || (m = /^(?:hand over|give back|gimme|lemme have|let me have|can i have|could i have|may i have|i want|i need) (.+?)$/.exec(t))) { to = w.requester; phrase = m[1]; }
    else if ((m = new RegExp(`^(?:give|hand|toss|throw|pass|bring) (${others}) (.+?)$`).exec(t))) { to = w.players.find((p) => p.toLowerCase() === m[1]); phrase = m[2]; }
    else if ((m = new RegExp(`^(?:give|hand|toss|throw|pass|bring) (.+?) to (${others})$`).exec(t))) { to = w.players.find((p) => p.toLowerCase() === m[2]); phrase = m[1]; }
    if (to && phrase) {
        const x = things(phrase.replace(/ (?:back|here|over here|on the (?:ground|floor))$/, ''), w);
        if (!x) return null;
        const wanting = /^(?:can|could|may) i|^i (?:want|need)|^bring|^let me|^lemme/.test(t);
        if (!Object.keys(w.counts).length && x.what === 'everything') return { answer: "i'm not carrying anything" };
        if (x.what === 'in_hands' && !w.hand && !w.off) return { answer: 'my hands are empty' };
        if (x.what === 'armor' && !w.worn?.length) return { answer: "i don't have any armor" };
        const { missing = [], ...which } = x;
        if (missing.some((y) => y.own && !y.short)) return { answer: `i don't have any ${missing.filter((y) => !y.short).map((y) => y.said ?? words(y.item)).join(' or ')}` };
        if (missing.length) {
            if (missing.length > 1 || Object.keys(which.items).length > 1) return null;
            const [y] = missing;
            if (y.count > 64 && !wanting) return null;
            return { say: `ok, getting ${y.count} ${words(y.item)} for ${to === w.requester ? 'you' : to}`, steps: [act('obtain_item', { item: y.item, count: y.count }, `get ${y.count} ${words(y.item)}`), act('give_player', { player_name: to, what: 'listed', items: { [y.item]: y.count } }, `hand it to ${to}`)] };
        }
        return { say: '', steps: [act('give_player', { player_name: to, ...which }, `hand it to ${to}`)] };
    }
    if ((m = /^(?:drop|discard|throw(?: away| out)?|toss(?: out| away)?|dump|get rid of|empty) (.+?)(?: (?:on the (?:ground|floor)|here|out|away|down|right here|there))?$/.exec(t))) {
        const x = things(m[1], w); if (!x) return null;
        const { missing = [], ...which } = x;
        if (which.what === 'listed' && !Object.keys(which.items).length) return { answer: `i don't have any ${missing.map((y) => words(y.item)).join(' or ')}` };
        if (which.what === 'everything' && !Object.keys(w.counts).length) return { answer: "i'm not carrying anything" };
        if (which.what === 'in_hands' && !w.hand && !w.off) return { answer: 'my hands are empty' };
        return { say: '', steps: [act('discard', which, 'drop it')] };
    }
    // ---- small movements ----
    if ((m = /^(?:do a |do some |start )?(jump|hop|crouch|sneak|squat|wave|nod|spin|twirl|turn around|shake your head|nod your head|dance)(?:ing|s)?(?: (?:up and down|around|at me|to me|hello|your head|down|for me|in a circle))?(?: (?:for )?(\d+|once|twice|[a-z]+)(?: (times|seconds?|secs?|minutes?))?)?$/.exec(t))) {
        const move = { jump: 'jump', hop: 'jump', crouch: 'sneak', sneak: 'sneak', squat: 'sneak', wave: 'wave', nod: 'nod', 'nod your head': 'nod', 'shake your head': 'shake', spin: 'spin', twirl: 'spin', 'turn around': 'spin' }[m[1]], n = number(m[2]);
        if (m[2] && n === undefined) return null;
        if (m[1] === 'dance') return { say: '', steps: [act('gesture', { move: 'spin' }), act('gesture', { move: 'jump', times: 2 }), act('gesture', { move: 'sneak', seconds: 0.4 }), act('gesture', { move: 'spin' })].map((s) => ({ ...s, why: 'dance' })) };
        return { say: '', steps: [act('gesture', { move, ...(move === 'sneak' ? { seconds: n ? Math.min(120, /min/.test(m[3] ?? '') ? n * 60 : n) : 3 } : n ? { times: Math.min(20, n) } : {}) }, move)] };
    }
    if ((m = /^(?:look|stare|face|turn)(?: (?:at|to|towards?|over at))? (me|.+)$/.exec(t))) {
        const name = m[1].replace(/^(?:the|that|this|a|an|my|your) /, ''), id = name.replace(/ /g, '_'), player = name === 'me' ? w.requester : w.players.find((p) => p.toLowerCase() === name);
        const target = player ? { player } : w.isMob(id) ? { entity_type: id } : w.isBlock(id) ? { block_type: id } : null;
        return target && { say: '', steps: [act('look_at', { target }, `look at ${player ?? name}`)] };
    }
    if ((m = /^(?:stay|wait|stand still|stay put|stay here|wait here|hold still|sit still)(?: here| there)? (?:for )?(\d+|a|one|two|three|five|ten) (seconds?|secs?|minutes?|mins?)$/.exec(t))) { const s = number(m[1]) * (/min/.test(m[2]) ? 60 : 1); return { say: 'ok, staying put', steps: [act('stay', { seconds: Math.min(3600, s) }, `stay for ${m[1]} ${m[2]}`)] }; }
    if (/^(?:move|move away|move over|back up|back off|step back|get out of (?:the|my) way|get away(?: from me)?|make room|scoot(?: over)?)$/.test(t)) return { say: '', steps: [act('move_away', { distance: 5 }, 'make room')] };
    // ---- body ----
    if ((m = /^(?:eat|drink|have|consume)(?: (?:some|a|an|your|the|that)(?= ))? ?(something|food|a snack|snack|it|.+)?$/.exec(t))) {
        if (!m[1] ? /^(?:eat|drink)$/.test(t) : /^(?:something|food|a snack|snack|it)$/.test(m[1])) return { say: '', steps: [act('consume', {}, 'eat')] };
        const names = matching(m[1] ?? '', Object.keys(w.counts), w.isFood);
        return names.length && !/^have/.test(t) ? { say: '', steps: [act('consume', { item_name: names[0] }, `eat ${words(names[0])}`)] } : null;
    }
    if (/^(?:go to (?:bed|sleep)|sleep|get in (?:the |your |that )?bed|sleep in (?:the|that|your|a) bed|take a nap|time (?:to|for) (?:sleep|bed))$/.test(t)) return { say: '', steps: [act('go_to_bed', {}, 'sleep')] };
    if (/^(?:wake up|get up|get out of bed)$/.test(t)) return { fast: 'stop' };
    if (/^(?:pick(?: (?:that|it|those|them|this|these|everything|all that|the (?:items?|stuff|drops?|things?)))? up(?: (?:that|it|those|them|this|these|everything|all that|the (?:items?|stuff|drops?|loot|things?)))?|(?:grab|get|collect|take) (?:those|the) (?:items?|stuff|drops?|loot|things?)|pick up (?:what|everything) (?:i|you) dropped)(?: (?:off|on|from) the (?:ground|floor))?$/.test(t)) return { say: '', steps: [act('pick_up_items', {}, 'pick up what lies here')] };
    if ((m = new RegExp(`^(?:(?:get|hop|jump|climb|sit|go) (?:in|on|into|onto|inside)|ride|mount)(?: on)? ?(?:the |that |a |my |this |your )?(${RIDE})$`).exec(t))) return { say: '', steps: [act('mount', { on: m[1] === 'cart' ? 'minecart' : m[1] }, `get on the ${m[1]}`)] };
    if ((w.riding || !/^get out$/.test(t)) && new RegExp(`^(?:dismount|(?:get|hop|jump|climb) (?:out|off|down)(?: of)?(?: (?:the|that|my|your|it))?(?: ?(?:${RIDE}))?)$`).test(t)) return { say: '', steps: [act('dismount', {}, 'get off')] };
    if ((m = new RegExp(`^(open|close|shut|press|push|pull|flip|hit|ring|use|toggle|click)(?: on)? (?:the |that |this |a |my |your )?(${Object.keys(PRESSED).join('|')})$`).exec(t))) return { say: '', steps: [act('use_block', { block: PRESSED[m[2]], want: m[1] === 'open' ? 'open' : /close|shut/.test(m[1]) ? 'close' : 'use' }, `${m[1]} the ${m[2]}`)] };
    // ---- places ----
    if ((m = /^(?:go|head|walk|run|come|get|travel|return)(?: back)?(?: to)? (?:the |your |my |our )?(.+)$/.exec(t))) {
        const place = w.places?.find((p) => p === m[1] || p === `the ${m[1]}`);
        if (place) return { say: `ok, heading to ${place}`, steps: [act('go_to_place', { place }, `go to ${place}`)] };
        const player = w.players.find((p) => p.toLowerCase() === m[1]);
        if (player) return { say: '', steps: [act('go_to', { target: { player }, closeness: 2 }, `go to ${player}`)] };
    }
    if ((m = /^(?:remember|save|mark) (?:this|here)(?: (?:place|spot|location|position))? as (?:the |my |our |your )?([a-z0-9][a-z0-9 '_-]{1,30})$/.exec(t))) return { say: '', steps: [act('remember_place', { place: m[1] }, `remember ${m[1]}`)] };
    if (/^(?:go|get|head)(?: back)?(?: up)? to the surface$/.test(t)) return { say: '', steps: [act('go_to_surface', {}, 'go up to the surface')] };
    if ((m = /^(?:place|put down|set down|put|lay)(?: down)? (?:a |an |the |your |one )?(.+?)(?: (?:here|down|on the (?:ground|floor)|right here))$|^(?:place|put down|set down) (?:a |an |the |your |one )?(.+)$/.exec(t))) {
        const names = matching(m[1] ?? m[2], Object.keys(w.counts), w.isFood).filter((n) => w.isBlock(n) || /torch|bed|door/.test(n));
        return names.length ? { say: '', steps: [act('place_here', { type: names[0] }, `place the ${words(names[0])}`)] } : null;
    }
    const plain = simplePlan(t, w);
    return plain?.steps?.length ? plain : null;
}

/** Everything it carries, as it would say it. */
export function ownThings(w) {
    if (!Object.keys(w.counts).length) return "nothing at all, i'm not carrying anything";
    const hand = w.hand ? `holding ${words(w.hand.name)}` : 'nothing in my hand';
    return `i have ${listItems(w.counts)} (${hand}${w.worn?.length ? `, wearing ${w.worn.map(words).join(', ')}` : ''})`;
}

/** Whether a rule a player gave has to do with this request, so Claude should weigh the two. Rules held to in code need no weighing. */
export function ruleTouches(rule, request, requester, steps = []) {
    if (rule.constraint) return false;
    const r = ` ${rule.text.toLowerCase()} `, q = `${request} ${steps.map((s) => `${s.skill} ${JSON.stringify(s.params)}`).join(' ')}`.toLowerCase();
    if (requester && r.includes(requester.toLowerCase()) && rule.about !== requester) return true;
    const GROUPS = [/give|drop|hand|share|throw|toss|discard|trade/, /attack|fight|hit|kill|hurt|punch|pvp/, /chest|barrel|storage/, /door|gate/, /sleep|bed/, /\beat|food|drink/, /armou?r|wear|helmet/, /follow|come|go to|walk/, /place|build|put down/, /obey|listen|do what|orders?|requests?|asks?/];
    if (GROUPS.at(-1).test(r)) return true;
    if (GROUPS.some((g) => g.test(r) && g.test(q))) return true;
    const nouns = (r.match(/[a-z]{4,}/g) ?? []).filter((x) => !/^(?:never|always|dont|don't|when|with|that|this|from|your|only|unless|bot|players?|should|must)$/.test(x));
    return nouns.some((n) => new RegExp(`\\b${n.replace(/s$/, '')}`).test(q));
}
