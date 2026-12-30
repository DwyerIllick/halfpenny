// What generated code is given to work with: the bot, the skills, and a few packages. All of it goes through one
// membrane (membrane.js), so none of it is a bare host object. The SES compartment (lockdown.js) keeps generated
// code away from process, fs and the network, and this keeps what it is handed from being a way round that.
//
// The bot is handed over nearly whole. newAction exists to do things we did not think of, so this is a DENY list:
// only properties with no benign use for generated code are blocked.
//
//   _client, socket, session, options - the raw protocol client: arbitrary packets,
//       the connection socket, and the account's session/access token
//   loadPlugin, loadPlugins            - loading host code as a "plugin"
//   end, quit, connect                 - connection control
//   emit, _events, _eventsCount        - faking lifecycle events like 'kicked' or 'idle'
//       confuses the agent; listening with on/once still works
//
// test/unit.test.ts tries the known ways out, and test/escape.mjs walks everything reachable from the bot on a
// real server. Run both after adding a plugin or a package.

import { createRequire } from 'module';
import { Stream } from 'stream';
import { Vec3 } from 'vec3';
import { makeMembrane } from './membrane.js';
import * as skills from './skills.js';
import * as world from './world.js';

const hostRequire = createRequire(import.meta.url);

export const BLOCKED = [
    '_client', 'socket', 'session', 'options',
    'loadPlugin', 'loadPlugins',
    'end', 'quit', 'connect',
    'emit', '_events', '_eventsCount',
];

/**
 * The packages generated code can ask for with require(). Each is here because it only computes: it holds game
 * data or builds plain objects, and opens no file, socket or process. A package that can do more than that must
 * not be added, the membrane does not make it safe. Models know these from mineflayer code, and write
 * `require('minecraft-data')(bot.version)` without being asked to.
 * Each entry is given the membrane and the bot, and returns what require() answers with.
 */
const PACKAGES = {
    // game data: blocks, items, recipes, foods, entities... Shared with mineflayer, so it is read-only
    'minecraft-data': ({ readOnly }, bot) => (version) => readOnly(hostRequire('minecraft-data')(version ?? bot.version)),
    'vec3': () => hostRequire('vec3'),
    // the goals to give bot.pathfinder, and Movements to configure it. Not the plugin itself
    'mineflayer-pathfinder': () => {
        const { goals, Movements } = hostRequire('mineflayer-pathfinder');
        return { goals, Movements };
    },
    'prismarine-item': () => hostRequire('prismarine-item'),
    'prismarine-block': () => hostRequire('prismarine-block'),
    'prismarine-entity': () => hostRequire('prismarine-entity'),
    'prismarine-recipe': () => hostRequire('prismarine-recipe'),
};
export const PACKAGE_NAMES = Object.keys(PACKAGES);

/**
 * @param {import('mineflayer').Bot} bot the real mineflayer bot.
 * @returns {{ bot: object, endowments: object, unwrap: Function }} the `bot` to call generated code with, the
 *   globals for its compartment, and unwrap(value) to get the host's own object back from something it threw.
 */
export function makeSandbox(bot) {
    // the connection is also held by other objects than the bot, so it is kept back by what it is, not only by name
    const client = bot._client;
    const hidden = (value) => value === client || value === process || value === globalThis || (value instanceof Stream && value !== bot);
    const membrane = makeMembrane({ guarded: bot, blocked: BLOCKED, hidden });
    const loaded = new Map();
    const load = (name) => {
        if (!Object.hasOwn(PACKAGES, name))
            throw new Error(`Can not require '${name}'. Available in generated code: ${PACKAGE_NAMES.join(', ')}.`);
        if (!loaded.has(name)) loaded.set(name, PACKAGES[name](membrane, bot));
        return loaded.get(name);
    };
    if (bot.registry) membrane.readOnly(bot.registry);

    const endowments = {
        skills: membrane.wrap(skills),
        world: membrane.wrap(world),
        log: membrane.wrap(skills.log),
        Vec3: membrane.wrap(Vec3),
        require: membrane.wrap((name) => load(String(name))),
        // Companion: generated code almost always writes `await new Promise(r => setTimeout(r, ms))`; give it timers
        // capped at 30 s, plus sleep(ms), instead of failing the whole skill on a missing global
        setTimeout: membrane.wrap((fn, ms = 0, ...args) => setTimeout(fn, Math.min(Math.max(0, Number(ms) || 0), 30_000), ...args)),
        clearTimeout: membrane.wrap((t) => clearTimeout(t)),
        sleep: membrane.wrap((ms = 0) => new Promise(r => setTimeout(r, Math.min(Math.max(0, Number(ms) || 0), 30_000)))),
    };
    // the two things nearly all mineflayer code starts by requiring, ready to use
    endowments.goals = membrane.wrap(load('mineflayer-pathfinder').goals);
    if (bot.version) endowments.mcData = membrane.wrap(load('minecraft-data')());

    // wrap: for the companion's skill runner, which hands generated code a few more host values (params, lib, progress)
    return { bot: membrane.wrap(bot), endowments, unwrap: membrane.unwrap, wrap: membrane.wrap };
}

/** Just the wrapped bot, for tests. */
export function makeBotFacade(bot) {
    return makeSandbox(bot).bot;
}
