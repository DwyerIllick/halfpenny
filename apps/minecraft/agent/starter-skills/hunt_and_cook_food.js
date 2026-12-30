const count = Math.max(1, Math.floor(params.count ?? 5));
const keep = Math.max(2, Math.floor(params.keep ?? 2));
const radius = Math.min(64, Math.max(8, params.search_radius ?? 48));
const maxExplores = Math.max(0, Math.min(10, params.max_explores ?? 4));
const exploreDistance = Math.min(64, Math.max(8, params.explore_distance ?? 32));
const chaseMs = Math.min(120, Math.max(5, params.chase_seconds ?? 30)) * 1000;
const fuelRadius = Math.min(64, Math.max(0, params.fuel_search_radius ?? 48));
const fuelLogs = Array.isArray(params.fuel_logs) ? params.fuel_logs : ['oak_log', 'birch_log', 'spruce_log', 'jungle_log', 'acacia_log', 'dark_oak_log', 'cherry_log', 'mangrove_log'];
const MEAT = { cow: 'beef', mooshroom: 'beef', pig: 'porkchop', sheep: 'mutton', chicken: 'chicken', rabbit: 'rabbit' };
const species = Array.isArray(params.animals) && params.animals.length ? [...new Set(params.animals)] : ['cow', 'pig', 'sheep', 'chicken'];
const unknown = species.filter(s => !Object.keys(MEAT).includes(s));
if (unknown.length) throw new Error(`Cannot hunt ${unknown.join(', ')} for food; choose from ${Object.keys(MEAT).join(', ')}`);
const COOKED = {};
for (const s of species) COOKED[MEAT[s]] = `cooked_${MEAT[s]}`;

const pause = async ms => { await skills.wait(bot, ms); };
const inv = name => world.getInventoryCounts(bot)[name] || 0;
const rawTotal = () => Object.keys(COOKED).reduce((s, r) => s + inv(r), 0);
const startCooked = {};
for (const c of Object.values(COOKED)) startCooked[c] = inv(c);
const checkInterrupt = () => {
  if (bot.interrupt_code) {
    bot.pathfinder.setGoal(null);
    throw new Error('Hunting and cooking was interrupted');
  }
};

const isBaby = e => {
  const keys = bot.registry?.entitiesByName?.[e.name]?.metadataKeys;
  let i = keys ? keys.indexOf('baby') : -1;
  if (i < 0) i = 16;
  return e.metadata?.[i] === true || e.metadata?.[i] === 1;
};
const skipped = new Set();
const adultsOf = name => Object.values(bot.entities).filter(e =>
  e.name === name && e.position && e.isValid !== false &&
  e.position.distanceTo(bot.entity.position) <= radius && !isBaby(e));
const findTarget = () => {
  let candidates = [];
  for (const name of species) {
    const adults = adultsOf(name);
    if (adults.length > keep) candidates = candidates.concat(adults.filter(e => !skipped.has(e.id) && !e.metadata?.[2]));
  }
  candidates.sort((a, b) => a.position.distanceTo(bot.entity.position) - b.position.distanceTo(bot.entity.position));
  return candidates[0] || null;
};

const equipWeapon = async () => {
  const order = ['netherite_sword', 'diamond_sword', 'iron_sword', 'stone_sword', 'golden_sword', 'wooden_sword', 'netherite_axe', 'diamond_axe', 'iron_axe', 'stone_axe'];
  const weapon = order.find(w => inv(w) > 0);
  if (weapon) await skills.equip(bot, weapon);
};

const hunt = async target => {
  await equipWeapon();
  const deadline = Date.now() + chaseMs;
  let last = target.position.clone();
  while (Date.now() < deadline && bot.entities[target.id] === target) {
    checkInterrupt();
    last = target.position.clone();
    const d = bot.entity.position.distanceTo(target.position);
    if (d > 8) {
      try { await skills.goToGoal(bot, new goals.GoalNear(last.x, last.y, last.z, 3)); }
      catch (err) { log(bot, `Could not path to ${target.name}: ${err.message}`); break; }
      await pause(250);
    } else if (d > 3) {
      bot.pathfinder.setGoal(new goals.GoalFollow(target, 2), true);
      await pause(250);
    } else {
      bot.pathfinder.setGoal(null);
      await bot.lookAt(target.position.offset(0, (target.height || 1) * 0.6, 0), true);
      bot.attack(target);
      await pause(650);
    }
  }
  bot.pathfinder.setGoal(null);
  const killed = bot.entities[target.id] !== target && last.distanceTo(bot.entity.position) < 8;
  return { killed, last };
};

// Hunt until enough raw meat is carried
let explores = 0;
let kills = 0;
let reported = false;
for (let i = 0; i < count * 2 + 20 && rawTotal() < count; i++) {
  checkInterrupt();
  const target = findTarget();
  if (!target) {
    if (explores >= maxExplores) break;
    explores++;
    await skills.moveAway(bot, exploreDistance);
    continue;
  }
  const { killed, last } = await hunt(target);
  if (!killed) {
    skipped.add(target.id);
    continue;
  }
  kills++;
  await pause(600);
  try { await skills.goToPosition(bot, last.x, last.y, last.z, 1); }
  catch (err) { log(bot, `Could not walk to the drops: ${err.message}`); }
  await pause(500);
  await skills.pickupNearbyItems(bot);
  if (!reported && rawTotal() >= count / 2 && rawTotal() < count) {
    reported = true;
    progress(`Hunting: ${rawTotal()}/${count} raw meat so far.`);
  }
}
if (rawTotal() === 0) throw new Error(`Got no raw meat (${kills} kills). Not enough surplus adult ${species.join('/')} reachable while leaving ${keep} of each species.`);

// Fuel
const fuelPer = name => (name === 'coal' || name === 'charcoal') ? 8 : name === 'blaze_rod' ? 12 : (name.includes('log') || name.includes('planks')) ? 1.5 : 0;
const fuelCapacity = () => bot.inventory.items().reduce((s, it) => s + it.count * fuelPer(it.name), 0);
const nextFuel = () => bot.inventory.items().find(i => i.name === 'coal' || i.name === 'charcoal' || i.name === 'blaze_rod')
  || bot.inventory.items().find(i => i.name.includes('log') || i.name.includes('planks'));

if (fuelCapacity() < rawTotal()) {
  for (const type of fuelLogs) {
    checkInterrupt();
    const missing = Math.ceil((rawTotal() - fuelCapacity()) / 1.5);
    if (missing <= 0) break;
    if (fuelRadius > 0 && world.getNearestBlock(bot, type, fuelRadius)) await skills.collectBlock(bot, type, missing);
  }
}

if (inv('furnace') === 0 && !world.getNearestBlock(bot, 'furnace', 16)) {
  const got = await lib.call('obtain_item', { item: 'furnace', count: 1 });
  if (!got.ok) log(bot, `Could not obtain a furnace: ${got.error}`);
}

// Cook every kind of raw meat, in batches that match the fuel stack
progress(`Cooking ${rawTotal()} raw meat.`);
for (const [raw, cooked] of Object.entries(COOKED)) {
  let failures = 0;
  for (let t = 0; t < 12 && inv(raw) > 0 && failures < 2; t++) {
    checkInterrupt();
    const fuel = nextFuel();
    const cap = fuel ? Math.floor(fuel.count * fuelPer(fuel.name)) : 0;
    const batch = cap > 0 ? Math.min(inv(raw), cap) : inv(raw);
    const before = inv(cooked);
    await skills.smeltItem(bot, raw, batch);
    if (inv(cooked) <= before) failures++;
  }
}

const made = {};
let total = 0;
for (const c of Object.values(COOKED)) {
  const n = inv(c) - startCooked[c];
  if (n > 0) { made[c] = n; total += n; }
}
const summary = Object.entries(made).map(([k, v]) => `${v} ${k}`).join(', ') || 'nothing';
log(bot, `Made ${total} cooked food: ${summary}.`);
progress(`Made ${total} cooked food: ${summary}.`);
if (total === 0) throw new Error(`Cooking failed; still carrying ${rawTotal()} raw meat (check fuel and furnace).`);

if (params.give_to) {
  for (const [item, n] of Object.entries(made)) {
    checkInterrupt();
    const ok = await skills.giveToPlayer(bot, item, params.give_to, n);
    if (!ok) throw new Error(`Cooked the food but could not hand ${item} to ${params.give_to}`);
  }
}
if (total < count) throw new Error(`Only made ${total}/${count} cooked food (${summary}); ${rawTotal()} raw meat left. Animals or fuel ran short.`);