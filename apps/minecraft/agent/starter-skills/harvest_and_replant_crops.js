const CROPS = {
  wheat: { block: 'wheat', seed: 'wheat_seeds', drop: 'wheat', max: 7, feed: true },
  carrots: { block: 'carrots', seed: 'carrot', drop: 'carrot', max: 7, feed: true },
  potatoes: { block: 'potatoes', seed: 'potato', drop: 'potato', max: 7, feed: true },
  beetroot: { block: 'beetroots', seed: 'beetroot_seeds', drop: 'beetroot', max: 3, feed: false }
};
const ALIAS = { carrot: 'carrots', potato: 'potatoes', beetroots: 'beetroot' };
let choice = String(params.crop || 'all').toLowerCase();
choice = ALIAS[choice] || choice;
if (choice !== 'all' && !CROPS[choice]) throw new Error('Unknown crop "' + params.crop + '". Use wheat, carrots, potatoes, beetroot or all.');
const keys = choice === 'all' ? Object.keys(CROPS) : [choice];
const whole = (value, fallback) => value === undefined || value === null ? fallback : Math.max(0, Math.floor(Number(value) || 0));
const count = whole(params.count, 0);
const feed = !!params.use_bone_meal;
const radius = Math.min(48, Math.max(4, Math.floor(params.radius || 16)));
const canTill = params.till_if_needed !== false;
const newPlotSize = whole(params.new_plot_size, 9);
const maxSow = whole(params.max_sow, 64);
const maxMeal = whole(params.max_bone_meal_per_plant, 12);
const UP = new Vec3(0, 1, 0);

const pause = ms => skills.wait(bot, ms);
const have = name => bot.inventory.items().filter(i => i.name === name).reduce((s, i) => s + i.count, 0);
const ids = names => names.map(n => bot.registry.blocksByName[n]).filter(Boolean).map(b => b.id);
const find = (names, max, dist) => bot.findBlocks({ matching: ids(names), maxDistance: dist || radius, count: max });
const distTo = pos => bot.entity.position.offset(0, 1.62, 0).distanceTo(pos.offset(0.5, 0.5, 0.5));
const keyOfBlock = name => keys.find(k => CROPS[k].block === name);
const wanted = new Set();
for (const k of keys) { wanted.add(CROPS[k].seed); wanted.add(CROPS[k].drop); }
const before = {};
for (const k of keys) before[k] = have(CROPS[k].drop);

async function walk(pos, range) {
  const Movements = bot.pathfinder.movements.constructor;
  const moves = new Movements(bot);
  moves.canDig = false;
  moves.allow1by1towers = false;
  moves.allowParkour = false;
  moves.allowSprinting = false;
  moves.scafoldingBlocks = [];
  bot.pathfinder.setMovements(moves);
  let timer;
  try {
    await Promise.race([
      bot.pathfinder.goto(new goals.GoalNear(pos.x, pos.y, pos.z, range)),
      new Promise((resolve, reject) => { timer = setTimeout(() => reject(new Error('walk timeout')), 12000); })
    ]);
    return true;
  } catch (e) {
    bot.pathfinder.setGoal(null);
    return false;
  } finally {
    clearTimeout(timer);
  }
}

async function reach(pos) {
  if (distTo(pos) <= 4) return true;
  await walk(pos, 2);
  if (distTo(pos) <= 4.5) return true;
  try { await skills.goToGoal(bot, new goals.GoalNear(pos.x, pos.y, pos.z, 2)); } catch (e) { log(bot, 'Could not walk to ' + pos + ': ' + e.message); }
  return distTo(pos) <= 4.5;
}

const tries = new Map();
async function collect(center, range) {
  for (let i = 0; i < 16; i++) {
    const drop = Object.values(bot.entities)
      .filter(e => e.name === 'item' && e.getDroppedItem && e.getDroppedItem() && wanted.has(e.getDroppedItem().name)
        && e.position.distanceTo(center) <= range && (tries.get(e.id) || 0) < 3)
      .sort((a, b) => a.position.distanceTo(bot.entity.position) - b.position.distanceTo(bot.entity.position))[0];
    if (!drop) return;
    const n = tries.get(drop.id) || 0;
    tries.set(drop.id, n + 1);
    await walk(drop.position.offset(0, 0.1, 0).floored(), n === 0 ? 1 : 0);
    await pause(350);
  }
}

async function sow(pos, def) {
  for (let i = 0; i < 3; i++) {
    const cell = bot.blockAt(pos);
    if (cell && cell.name === def.block) return true;
    const soil = bot.blockAt(pos.offset(0, -1, 0));
    const seed = bot.inventory.items().find(it => it.name === def.seed);
    if (!soil || soil.name !== 'farmland' || !seed) return false;
    if (!(await reach(pos))) return false;
    try {
      await bot.equip(seed, 'hand');
      await bot.placeBlock(soil, UP);
    } catch (e) { log(bot, 'Sowing attempt at ' + pos + ': ' + e.message); }
    await pause(250);
  }
  const end = bot.blockAt(pos);
  return !!end && end.name === def.block;
}

function scanPlants() {
  return find(keys.map(k => CROPS[k].block), 1024).map(pos => {
    const b = bot.blockAt(pos);
    const key = b && keyOfBlock(b.name);
    return key ? { pos, key, age: Number(b.getProperties().age) } : null;
  }).filter(Boolean);
}

// Sow if there is nothing (or not enough) planted
const existing = scanPlants().length;
let sown = 0;
if (existing === 0 || (count > 0 && existing < count)) {
  const nextSeed = () => keys.find(k => have(CROPS[k].seed) > 0);
  const limit = count > 0 ? count - existing : maxSow;
  const empty = find(['farmland'], 512)
    .filter(p => { const a = bot.blockAt(p.offset(0, 1, 0)); return a && a.name === 'air'; })
    .sort((a, b) => distTo(a) - distTo(b));
  for (const soil of empty) {
    if (sown >= limit) break;
    const k = nextSeed();
    if (!k) break;
    if (await sow(soil.offset(0, 1, 0), CROPS[k])) sown++;
  }

  // Make more farmland if there are still too few plants
  const target = count > 0 ? count : newPlotSize;
  if (existing + sown < target && canTill && nextSeed()) {
    const hoe = bot.inventory.items().find(i => i.name.endsWith('_hoe'));
    if (hoe) {
      const hoeName = hoe.name;
      const plants = ['air', 'short_grass', 'grass', 'fern'];
      const isWet = p => {
        for (let dx = -4; dx <= 4; dx++) for (let dz = -4; dz <= 4; dz++) for (let dy = 0; dy <= 1; dy++) {
          const b = bot.blockAt(p.offset(dx, dy, dz));
          if (b && b.name === 'water') return true;
        }
        return false;
      };
      const occupied = p => Object.values(bot.players).some(pl => pl.username !== bot.username && pl.entity
        && pl.entity.position.distanceTo(p.offset(0.5, 1, 0.5)) < 1.2);
      const spots = find(['dirt', 'grass_block', 'dirt_path'], 3000, Math.min(radius, 24)).filter(p => {
        if (Math.abs(p.y - bot.entity.position.y) > 6) return false;
        const a = bot.blockAt(p.offset(0, 1, 0));
        const a2 = bot.blockAt(p.offset(0, 2, 0));
        return a && a2 && plants.includes(a.name) && a2.name === 'air' && !occupied(p);
      }).map(p => ({ p, wet: isWet(p) }));
      spots.sort((a, b) => (b.wet - a.wet) || (distTo(a.p) - distTo(b.p)));
      if (spots.length) {
        const anchor = spots[0].p;
        spots.sort((a, b) => (b.wet - a.wet) || (a.p.distanceTo(anchor) - b.p.distanceTo(anchor)));
      }
      let failures = 0;
      for (const spot of spots) {
        const k = nextSeed();
        if (existing + sown >= target || !k || failures >= 8) break;
        const p = spot.p;
        if (!(await reach(p))) { failures++; continue; }
        try {
          const above = bot.blockAt(p.offset(0, 1, 0));
          if (above.name !== 'air') await bot.dig(above, true);
          await bot.equip(bot.inventory.items().find(i => i.name === hoeName), 'hand');
          await bot.activateBlock(bot.blockAt(p), UP);
        } catch (e) { log(bot, 'Tilling at ' + p + ': ' + e.message); }
        await pause(300);
        const soil = bot.blockAt(p);
        if (soil && soil.name === 'farmland' && await sow(p.offset(0, 1, 0), CROPS[k])) sown++;
        else failures++;
      }
    }
  }
  if (sown) log(bot, 'Sowed ' + sown + ' new crop cell(s).');
}

let harvested = 0;
let halfway = false;
const unplanted = [];
const skipped = new Set();
const harvestedCells = [];
const enough = () => count > 0 && harvested >= count;
for (let round = 0; round < 5 && !enough(); round++) {
  const start = harvested;
  const queue = scanPlants().filter(c => !skipped.has(c.pos.toString())
    && (c.age >= CROPS[c.key].max || (feed && CROPS[c.key].feed && have('bone_meal') > 0)));
  for (let guard = queue.length; guard > 0 && queue.length && !enough(); guard--) {
    const rank = c => (c.age >= CROPS[c.key].max ? 0 : 1000) + distTo(c.pos);
    queue.sort((a, b) => rank(a) - rank(b));
    const c = queue.shift();
    const def = CROPS[c.key];
    const ageNow = () => {
      const b = bot.blockAt(c.pos);
      return b && b.name === def.block ? Number(b.getProperties().age) : -1;
    };
    if (ageNow() < 0) continue;
    if (ageNow() < def.max && !(feed && def.feed && have('bone_meal') > 0)) continue;
    if (!(await reach(c.pos))) { skipped.add(c.pos.toString()); continue; }
    for (let use = 0; use < maxMeal && feed && def.feed; use++) {
      const age = ageNow();
      const meal = bot.inventory.items().find(i => i.name === 'bone_meal');
      if (age < 0 || age >= def.max || !meal) break;
      try {
        await bot.equip(meal, 'hand');
        await bot.activateBlock(bot.blockAt(c.pos));
      } catch (e) { log(bot, 'Bone meal at ' + c.pos + ': ' + e.message); }
      await pause(250);
    }
    if (ageNow() < def.max) continue;
    try { await bot.dig(bot.blockAt(c.pos), true); } catch (e) { log(bot, 'Harvest at ' + c.pos + ': ' + e.message); }
    await pause(150);
    if (ageNow() >= def.max) { skipped.add(c.pos.toString()); continue; }
    harvested++;
    harvestedCells.push(c.pos);
    let planted = have(def.seed) > 0 && await sow(c.pos, def);
    await pause(450);
    await collect(c.pos, 4);
    if (!planted) planted = await sow(c.pos, def);
    if (!planted) unplanted.push({ pos: c.pos, def });
    if (!halfway && count > 1 && harvested >= count / 2) { halfway = true; progress('Harvested ' + harvested + '/' + count + ' crops.'); }
  }
  if (count === 0 || harvested === start) break;
}

// Final sweep for stray drops, then retry any cells still unsown
for (const pos of harvestedCells) await collect(pos, 5);
const stillBare = [];
for (const u of unplanted) {
  if (!(await sow(u.pos, u.def))) stillBare.push(u.pos.toString());
}

const gains = keys.map(k => CROPS[k].drop + ' ' + (have(CROPS[k].drop) - before[k])).join(', ');
log(bot, 'Harvested ' + harvested + ' mature plant(s). Net gain: ' + gains + '.');
if (harvested === 0) {
  const left = scanPlants().length;
  if (!left) throw new Error('No ' + choice + ' crops within ' + radius + ' blocks and none could be planted (need seeds plus farmland, or a hoe and tillable ground).');
  throw new Error('Found ' + left + ' planted crop(s) but none were harvested' + (feed ? ' and bone meal could not finish any (bone meal left: ' + have('bone_meal') + ').' : '; wait for them to mature or enable use_bone_meal.'));
}
if (count > 0 && harvested < count) throw new Error('Only harvested ' + harvested + ' of ' + count + ' mature plants (bone meal left: ' + have('bone_meal') + ').');
if (stillBare.length) throw new Error('Harvested ' + harvested + ' plants but could not replant: ' + stillBare.join('; '));
if (count > 0 && choice !== 'all' && have(CROPS[choice].drop) - before[choice] < count) {
  throw new Error('Harvested ' + harvested + ' plants but some drops were not picked up (net gain: ' + gains + ').');
}