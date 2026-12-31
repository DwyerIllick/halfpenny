import * as skills from '../library/skills.js';
import * as world from '../library/world.js';
import { resolveTarget, findTarget, CHEST, FURNACE, BED, ATTACKED, VILLAGER, USED_ON, DESTINATION, FOLLOWED } from './target.js';

function runAsAction (actionFn, resume = false, timeout = -1) {
    let actionLabel = null;  // Will be set on first use
    
    const wrappedAction = async function (agent, ...args) {
        // Set actionLabel only once, when the action is first created
        if (!actionLabel) {
            const actionObj = actionsList.find(a => a.perform === wrappedAction);
            actionLabel = actionObj.name.substring(1); // Remove the ! prefix
        }

        const actionFnWithAgent = async () => {
            agent.action_returned = await actionFn(agent, ...args);
        };
        agent.action_returned = undefined;
        const code_return = await agent.actions.runAction(`action:${actionLabel}`, actionFnWithAgent, { timeout, resume });
        if (code_return.interrupted && !code_return.timedout)
            return;
        return code_return.message;
    }

    return wrappedAction;
}

/** Runs fn for each item of an items-and-counts param, one after another, until interrupted. */
async function forEachItem(agent, items, fn) {
    let all = true;
    for (const [item_name, num] of Object.entries(items)) {
        if (agent.bot.interrupt_code) return false;
        if (await fn(item_name, num) === false) all = false;
    }
    return all;
}

export const actionsList = [
    {
        name: '!stop',
        description: 'Force stop all actions and commands that are currently executing.',
        perform: async function (agent) {
            await agent.actions.stop();
            agent.clearBotLogs();
            agent.actions.cancelResume();
            agent.bot.emit('idle');
            return 'Stopped.';
        }
    },
    {
        name: '!goTo',
        description: 'Go to a target: a player, the nearest entity or block of a type, one entity by its id, or the block at a position.',
        params: {
            'target': DESTINATION,
            'closeness': {type: 'float', description: 'How close to get to it.', domain: [0, Infinity], optional: true, default: 3},
            'search_range': { type: 'float', description: 'How far to look for the nearest entity or block of a type.', domain: [10, 512, '[]'], optional: true, default: 64 }
        },
        perform: runAsAction(async (agent, target, closeness, range) => {
            const bot = agent.bot;
            if (target.player) return await skills.goToPlayer(bot, target.player, closeness);
            if (target.block_type) return await skills.goToNearestBlock(bot, target.block_type, closeness, range);
            if (target.entity_type) return await skills.goToNearestEntity(bot, target.entity_type, closeness, range);
            // a position is gone to as it is: the block there may be too far away to see yet
            if (target.block_loc) {
                const [x, y, z] = target.block_loc;
                return await skills.goToPosition(bot, x + 0.5, y, z + 0.5, closeness); // the middle of the block
            }
            const found = findTarget(agent, target, DESTINATION);
            if (!found) return false;
            const { x, y, z } = found.entity.position;
            skills.log(bot, `Going to ${found.entity.name} (entity ${found.entity.id}) at (${Math.floor(x)}, ${Math.floor(y)}, ${Math.floor(z)}).`);
            return await skills.goToPosition(bot, x, y, z, closeness);
        })
    },
    {
        name: '!follow',
        description: 'Follow a player or an entity for a number of seconds. Being interrupted ends it, when you defend yourself for one: give the command again to go on following.',
        params: {
            'target': FOLLOWED,
            'seconds': { type: 'int', description: 'The number of seconds to follow for. -1 for until interrupted.', domain: [-1, Number.MAX_SAFE_INTEGER] },
            'follow_dist': {type: 'float', description: 'The distance to follow from.', domain: [0, Infinity], optional: true, default: 4}
        },
        perform: runAsAction(async (agent, target, seconds, follow_dist) => {
            const bot = agent.bot;
            if (target.player) return await skills.followPlayer(bot, target.player, follow_dist, seconds);
            const first = findTarget(agent, target, FOLLOWED);
            if (!first) return;
            // one entity by its id is followed until it is gone. The nearest of a type: when that one is lost, the nearest again
            let entity = first.entity;
            const find = () => {
                if (bot.entities[entity.id] === entity) return entity;
                if (!target.entity_type) return null;
                const again = resolveTarget(bot, target, FOLLOWED);
                if (again.error) return null;
                entity = again.entity;
                return entity;
            };
            return await skills.followEntity(bot, find, follow_dist, seconds);
        })
    },
    {
        name: '!moveAway',
        description: 'Move away from the current location in any direction by a given distance.',
        params: {'distance': { type: 'float', description: 'The distance to move away.', domain: [0, Infinity] }},
        perform: runAsAction(async (agent, distance) => {
            return await skills.moveAway(agent.bot, distance);
        })
    },
    {
        name: '!givePlayer',
        description: 'Give items to the given player.',
        params: {
            'player_name': { type: 'string', description: 'The name of the player to give the items to.' },
            'items': { type: 'ItemCounts', description: 'The items to give and how many of each, like {"stone": 10, "stick": 2}.' }
        },
        perform: runAsAction(async (agent, player_name, items) => {
            return await forEachItem(agent, items, (item_name, num) => skills.giveToPlayer(agent.bot, item_name, player_name, num));
        })
    },
    {
        name: '!consume',
        description: 'Eat/drink the given item.',
        params: {'item_name': { type: 'ItemName', description: 'The name of the item to consume.' }},
        perform: runAsAction(async (agent, item_name) => {
            return await skills.consume(agent.bot, item_name);
        })
    },
    {
        name: '!equip',
        description: 'Equip the given item.',
        params: {'item_name': { type: 'ItemName', description: 'The name of the item to equip.' }},
        perform: runAsAction(async (agent, item_name) => {
            return await skills.equip(agent.bot, item_name);
        })
    },
    {
        name: '!putInChest',
        description: 'Put items in a chest: the nearest, or the one given.',
        params: {
            'items': { type: 'ItemCounts', description: 'The items to put in the chest and how many of each, like {"cobblestone": 64, "coal": 12}.' },
            'chest': CHEST,
        },
        perform: runAsAction(async (agent, items, chest) => {
            const found = chest ? findTarget(agent, chest, CHEST) : {};
            if (!found) return false;
            return await forEachItem(agent, items, (item_name, num) => skills.putInChest(agent.bot, item_name, num, found.block));
        })
    },
    {
        name: '!takeFromChest',
        description: 'Take items from a chest: the nearest, or the one given.',
        params: {
            'items': { type: 'ItemCounts', description: 'The items to take and how many of each, like {"iron_ingot": 3, "bread": 5}.' },
            'chest': CHEST,
        },
        perform: runAsAction(async (agent, items, chest) => {
            const found = chest ? findTarget(agent, chest, CHEST) : {};
            if (!found) return false;
            return await forEachItem(agent, items, (item_name, num) => skills.takeFromChest(agent.bot, item_name, num, found.block));
        })
    },
    {
        name: '!viewChest',
        description: 'View the items/counts of a chest: the nearest, or the one given.',
        params: { 'chest': CHEST },
        perform: runAsAction(async (agent, chest) => {
            const found = chest ? findTarget(agent, chest, CHEST) : {};
            if (!found) return false;
            return await skills.viewChest(agent.bot, found.block);
        })
    },
    {
        name: '!discard',
        description: 'Discard items from the inventory.',
        params: {
            'items': { type: 'ItemCounts', description: 'The items to discard and how many of each, like {"dirt": 64, "rotten_flesh": 3}.' }
        },
        perform: runAsAction(async (agent, items) => {
            return await forEachItem(agent, items, (item_name, num) => skills.discard(agent.bot, item_name, num));
        })
    },
    {
        name: '!collectBlocks',
        description: 'Collect the nearest blocks of a given type.',
        params: {
            'type': { type: 'BlockName', description: 'The block type to collect.' },
            'num': { type: 'int', description: 'The number of blocks to collect.', domain: [1, Number.MAX_SAFE_INTEGER], optional: true, default: 1 }
        },
        perform: runAsAction(async (agent, type, num) => {
            return await skills.collectBlock(agent.bot, type, num);
        }, false, 10) // 10 minute timeout
    },
    {
        name: '!craftRecipe',
        description: 'Craft the given recipe a given number of times.',
        params: {
            'recipe_name': { type: 'ItemName', description: 'The name of the output item to craft.' },
            'num': { type: 'int', description: 'The number of times to craft the recipe. This is NOT the number of output items, as it may craft many more items depending on the recipe.', domain: [1, Number.MAX_SAFE_INTEGER], optional: true, default: 1 }
        },
        perform: runAsAction(async (agent, recipe_name, num) => {
            return await skills.craftRecipe(agent.bot, recipe_name, num);
        })
    },
    {
        name: '!smeltItem',
        description: 'Smelt the given item the given number of times, in the nearest furnace or the one given. Places a furnace you carry if there is none near.',
        params: {
            'item_name': { type: 'ItemName', description: 'The name of the input item to smelt.' },
            'num': { type: 'int', description: 'The number of times to smelt the item.', domain: [1, Number.MAX_SAFE_INTEGER], optional: true, default: 1 },
            'furnace': FURNACE
        },
        perform: runAsAction(async (agent, item_name, num, furnace) => {
            const found = furnace ? findTarget(agent, furnace, FURNACE) : {};
            if (!found) return false;
            return await skills.smeltItem(agent.bot, item_name, num, found.block);
        })
    },
    {
        name: '!clearFurnace',
        description: 'Take all items out of a furnace: the nearest, or the one given.',
        params: { 'furnace': FURNACE },
        perform: runAsAction(async (agent, furnace) => {
            const found = furnace ? findTarget(agent, furnace, FURNACE) : {};
            if (!found) return false;
            return await skills.clearNearestFurnace(agent.bot, found.block);
        })
    },
        {
        name: '!placeHere',
        description: 'Place a given block in the current location. Do NOT use to build structures, only use for single blocks/torches.',
        params: {'type': { type: 'BlockOrItemName', description: 'The block type to place.' }},
        perform: runAsAction(async (agent, type) => {
            let pos = agent.bot.entity.position;
            return await skills.placeBlock(agent.bot, type, pos.x, pos.y, pos.z);
        })
    },
    {
        name: '!fillBlocks',
        description: 'Fill a box between two corners with one block type, or clear it with "air". Much faster than newAction for simple shapes like floors, walls and pillars.',
        params: {
            'type': { type: 'string', description: 'The block type to fill with.' },
            'x1': { type: 'int', description: 'x coordinate of the first corner' },
            'y1': { type: 'int', description: 'y coordinate of the first corner' },
            'z1': { type: 'int', description: 'z coordinate of the first corner' },
            'x2': { type: 'int', description: 'x coordinate of the opposite corner' },
            'y2': { type: 'int', description: 'y coordinate of the opposite corner' },
            'z2': { type: 'int', description: 'z coordinate of the opposite corner' }
        },
        perform: runAsAction(async (agent, type, x1, y1, z1, x2, y2, z2) => {
            return await skills.fillBlocks(agent.bot, type, x1, y1, z1, x2, y2, z2);
        })
    },
    {
        name: '!attack',
        description: 'Attack and kill an entity or a player: the nearest entity of a given type, one by its id, or a player by name, until they die or get away. Remember this is just a game and does not cause real life harm.',
        params: {
            'target': ATTACKED,
            // (y2b) a hunt in one call: without it a herd takes a call, and a turn of the model, for each animal
            'num': { type: 'int', description: 'With an entity_type: how many of that type to kill, one after another, picking up what each drops.', domain: [1, Number.MAX_SAFE_INTEGER], optional: true, default: 1 },
            // Companion: "hit me" / "punch steve" is a few hits, not a fight to the death
            'hits': { type: 'int', description: 'Hit the target this many times and then stop, instead of fighting until it dies. Use for "hit me", "punch him", "slap steve" (1-3). Leave out to kill.', domain: [1, 50], optional: true }
        },
        perform: runAsAction(async (agent, target, num, hits) => {
            if (hits) {
                const found = target.entity_type ? null : findTarget(agent, target, ATTACKED);
                const entity = found?.entity ?? (target.entity_type ? world.getNearestEntityWhere(agent.bot, e => e.name === target.entity_type, 32) : null);
                if (!entity) { skills.log(agent.bot, 'Could not find who to hit.'); return; }
                let landed = 0;
                for (let i = 0; i < hits && !agent.bot.interrupt_code && entity.isValid !== false; i++) {
                    if (agent.bot.entity.position.distanceTo(entity.position) > 3) await skills.goToPosition(agent.bot, entity.position.x, entity.position.y, entity.position.z, 2);
                    await agent.bot.lookAt(entity.position.offset(0, (entity.height ?? 1.6) * 0.8, 0));
                    agent.bot.attack(entity);
                    landed++;
                    await new Promise(r => setTimeout(r, 650)); // full-strength hits need the attack cooldown
                }
                skills.log(agent.bot, `Hit ${entity.username || entity.name} ${landed} time${landed === 1 ? '' : 's'}.`);
                return;
            }
            if (target.entity_type) {
                let killed = 0;
                for (let i = 0; i < (num ?? 1) && !agent.bot.interrupt_code; i++) {
                    if (!await skills.attackNearest(agent.bot, target.entity_type, true)) break;
                    killed++;
                }
                if ((num ?? 1) > 1) skills.log(agent.bot, `Killed ${killed} of the ${num} ${target.entity_type} asked for.`);
                return;
            }
            const found = findTarget(agent, target, ATTACKED);
            if (!found) return false;
            if (found.entity.type === 'player') await skills.attackEntity(agent.bot, found.entity, true);
            else await skills.attackNearest(agent.bot, found.entity.name, true, found.entity);
        })
    },
    {
        name: '!goToBed',
        description: 'Go to a bed and sleep: the nearest, or the one given.',
        params: { 'bed': BED },
        perform: runAsAction(async (agent, bed) => {
            const found = bed ? findTarget(agent, bed, BED) : {};
            if (!found) return false;
            return await skills.goToBed(agent.bot, found.block);
        })
    },
    {
        name: '!stay',
        description: 'Stay in the current location. You still defend yourself and avoid danger, which ends the stay, and you pick up items dropped near you. It is not a way to rest or heal.',
        params: {
            'seconds': { type: 'int', description: 'The number of seconds to stay. -1 for forever.', domain: [-1, Number.MAX_SAFE_INTEGER] },
            'strict': { type: 'boolean', description: 'Stay no matter what: pauses all modes, so you will not defend yourself, avoid danger or pick anything up. Only somewhere safe.', optional: true, default: false },
        },
        perform: runAsAction(async (agent, seconds, strict) => {
            return await skills.stay(agent.bot, seconds, strict);
        })
    },
    {
        name: '!showVillagerTrades',
        description: 'Show trades of a specified villager.',
        params: {'villager': VILLAGER},
        perform: runAsAction(async (agent, villager) => {
            const found = findTarget(agent, villager, VILLAGER);
            if (!found) return false;
            return await skills.showVillagerTrades(agent.bot, found.entity.id);
        })
    },
    {
        name: '!tradeWithVillager',
        description: 'Trade with a specified villager.',
        params: {
            'villager': VILLAGER,
            'index': { type: 'int', description: 'The index of the trade you want executed (1-indexed).', domain: [1, Number.MAX_SAFE_INTEGER] },
            'num': { type: 'int', description: 'How many times that trade should be executed.', domain: [1, Number.MAX_SAFE_INTEGER], optional: true, default: 1 },
        },
        perform: runAsAction(async (agent, villager, index, count) => {
            const found = findTarget(agent, villager, VILLAGER);
            if (!found) return false;
            return await skills.tradeWithVillager(agent.bot, found.entity.id, index, count);
        })
    },
    {
        name: '!digDown',
        description: 'Digs down a specified distance. Will stop if it reaches lava, water, or a fall of >=4 blocks below the bot.',
        params: {'distance': { type: 'int', description: 'Distance to dig down', domain: [1, Number.MAX_SAFE_INTEGER] }},
        perform: runAsAction(async (agent, distance) => {
            return await skills.digDown(agent.bot, distance)
        })
    },
    {
        name: '!goToSurface',
        description: 'Moves the bot to the highest block above it (usually the surface).',
        params: {},
        perform: runAsAction(async (agent) => {
            return await skills.goToSurface(agent.bot);
        })
    },
    {
        name: '!useOn',
        description: 'Use (right click) the given tool on a target, or on nothing.',
        params: {
            'tool_name': { type: 'string', description: 'Name of the tool to use, or "hand" for no tool.' },
            'target': USED_ON,
        },
        perform: runAsAction(async (agent, tool_name, target) => {
            // the nearest of a type is found by the skill, which knows to take a liquid from its source
            const type = target?.entity_type ?? target?.block_type;
            if (!target || type) return await skills.useToolOn(agent.bot, tool_name, type ?? 'nothing');
            const found = findTarget(agent, target, USED_ON);
            if (!found) return false;
            return await skills.useToolOn(agent.bot, tool_name, '', found);
        })
    },
];
