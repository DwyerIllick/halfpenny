// Common requests that need no planning: they become a plan here, without asking Claude.
import { howMany } from '../../body/self.js';
import { normalizeItem } from '../skills/builtins.js';

const COUNTS = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, ten: 10, some: 8, 'a few': 4, 'a stack of': 64, 'a couple of': 2 };
const FETCH = /^(?:can you |could you |please |go )*(get|mine|collect|gather|bring|chop|fetch|craft|make|grab)( me| us)?(?: (\d{1,3}|a stack of|a couple of|a few|some|an|a|one|two|three|four|five|ten))?(?: more)? ([a-z][a-z _]{1,30}?)(?: for me| please| pls)?[.! ]*$/i;
const FIGHT = /^(?:please |go )*(hit|punch|slap|fight|attack|kill) (me|@?\w{1,16})(?: please| pls)?[.! ]*$/i;
const GO = /^(?:please )*(?:go|walk|run|head) to (?:x ?)?(-?\d{1,7})[ ,]+(?:y ?)?(-?\d{1,3})[ ,]+(?:z ?)?(-?\d{1,7})[.! ]*$/i;

/**
 * @param {{requester: string, isItem: (name) => boolean, players: string[], fightPlayers: boolean}} world
 * @returns {{say: string, steps: object[], impossible?: string} | null}
 */
export function simplePlan(request, { requester, isItem, players, fightPlayers }) {
    const text = String(request ?? '').replace(/\s+/g, ' ').trim();
    const go = GO.exec(text);
    if (go) return { say: 'on my way', steps: [{ skill: 'go_to', params: { target: { block_loc: go.slice(1, 4).map(Number) } }, why: 'walk there' }] };
    const fight = FIGHT.exec(text);
    if (fight) {
        const wanted = fight[2].replace(/^@/, '').toLowerCase();
        const player = wanted === 'me' ? requester : players.find((p) => p.toLowerCase() === wanted);
        if (!player) return null;
        if (!fightPlayers) return { say: '', steps: [], impossible: "i don't fight players here, that's switched off" };
        const few = /hit|punch|slap/i.test(fight[1]);
        return { say: few ? 'ok, here it comes' : 'ok, let\'s fight', steps: [{ skill: 'attack', params: { target: { player }, ...(few ? { hits: 1 } : {}) }, why: `${requester} asked for it` }] };
    }
    const fetch = FETCH.exec(text);
    if (!fetch) return null;
    const [, verb, forMe, amount, thing] = fetch;
    const count = amount ? COUNTS[amount.toLowerCase()] ?? Number(amount) : 1;
    const name = thing.trim().toLowerCase().replace(/ /g, '_');
    const item = [normalizeItem(name), name, name.replace(/s$/, ''), name.replace(/es$/, ''), name.replace(/ves$/, 'f')].find(isItem);
    if (!item || !count) return null;
    const steps = [{ skill: 'obtain_item', params: { item, count }, why: `get ${count} ${item.replace(/_/g, ' ')}` }];
    if (forMe || /bring|fetch/i.test(verb) || /for me/i.test(text)) steps.push({ skill: 'give_player', params: { player_name: requester, items: { [item]: count } }, why: `hand it to ${requester}` });
    return { say: `ok, getting ${howMany(item, count)}`, steps };
}
