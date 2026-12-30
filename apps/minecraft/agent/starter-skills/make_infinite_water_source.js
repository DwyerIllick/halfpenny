const R = Math.min(32, Math.max(3, params.search_radius ?? 12));
const goal = Math.min(16, Math.max(1, params.water_buckets ?? 2));
const pause = ms => skills.wait(bot, ms);
const who = params.player || params.requester;
const target = who ? bot.players[who]?.entity : null;
if (params.player && !target) throw new Error(`Cannot see player ${params.player}`);
const center = (target ? target.position : bot.entity.position).floored();
if (bot.game?.dimension && String(bot.game.dimension).includes('nether')) throw new Error('Water cannot be placed in the Nether');

const PLANTS = new Set(['short_grass', 'grass', 'tall_grass', 'fern', 'large_fern', 'dead_bush', 'dandelion', 'poppy', 'azure_bluet', 'oxeye_daisy', 'cornflower', 'allium', 'red_tulip', 'orange_tulip', 'white_tulip', 'pink_tulip', 'lily_of_the_valley', 'sunflower', 'lilac', 'rose_bush', 'peony', 'bush', 'short_dry_grass', 'tall_dry_grass', 'leaf_litter', 'wildflowers', 'pink_petals', 'firefly_bush']);
const DIGGABLE = new Set(['grass_block', 'dirt', 'coarse_dirt', 'podzol', 'mycelium', 'rooted_dirt', 'mud', 'clay', 'moss_block']);
const isAir = b => !!b && (b.name === 'air' || b.name === 'cave_air');
const open = b => isAir(b) || (!!b && PLANTS.has(b.name));
const full = b => !!b && !b.name.endsWith('_leaves') && b.shapes?.length === 1 && b.shapes[0].join(',') === '0,0,0,1,1,1';
const isSource = p => {
  const b = bot.blockAt(p);
  return !!b && b.name === 'water' && Number(b.getProperties?.().level ?? b.metadata) === 0;
};
const count = name => world.getInventoryCounts(bot)[name] || 0;

const carried = count('water_bucket') + count('bucket');
if (carried < goal) throw new Error(`Need ${goal} buckets to end with ${goal} water buckets, only carrying ${carried}`);

// Find a 2x2 spot with a solid floor and a solid, level rim. A pool or hole already started wins.
const players = Object.values(bot.players).map(p => p.entity).filter(e => e && e !== bot.entity).map(e => e.position.floored());
let best = null;
for (let x = center.x - R; x <= center.x + R; x++) {
  for (let z = center.z - R; z <= center.z + R; z++) {
    for (let y = center.y - 4; y <= center.y + 2; y++) {
      let ok = true;
      let water = 0;
      let dug = 0;
      for (let dx = -1; dx <= 2 && ok; dx++) {
        for (let dz = -1; dz <= 2 && ok; dz++) {
          const p = new Vec3(x + dx, y, z + dz);
          const b = bot.blockAt(p);
          const inner = dx >= 0 && dx <= 1 && dz >= 0 && dz <= 1;
          if (inner) {
            if (!b || !(DIGGABLE.has(b.name) || isAir(b) || b.name === 'water')) ok = false;
            else if (!full(bot.blockAt(p.offset(0, -1, 0)))) ok = false;
            if (ok && !DIGGABLE.has(b.name)) dug++;
            if (ok && isSource(p)) water++;
          } else if (!full(b)) ok = false;
          if (ok && (!open(bot.blockAt(p.offset(0, 1, 0))) || !open(bot.blockAt(p.offset(0, 2, 0))))) ok = false;
        }
      }
      if (!ok) continue;
      if (players.some(q => q.x >= x - 1 && q.x <= x + 2 && q.z >= z - 1 && q.z <= z + 2 && Math.abs(q.y - y - 1) <= 2)) continue;
      const score = Math.hypot(x + 1 - center.x, z + 1 - center.z) + 2 * Math.abs(y + 1 - center.y) - 100 * water - 20 * dug;
      if (!best || score < best.score) best = { x, y, z, score };
    }
  }
}
if (!best) throw new Error(`No flat 2x2 patch of dirt or grass with a solid rim within ${R} blocks`);

const { x, y, z } = best;
const cells = [new Vec3(x, y, z), new Vec3(x + 1, y, z + 1), new Vec3(x + 1, y, z), new Vec3(x, y, z + 1)];
const corners = [cells[0], cells[1]];
const need = cells.every(isSource) ? 0 : corners.filter(c => !isSource(c)).length;
if (count('water_bucket') < need) throw new Error(`Need ${need} water_bucket to make the source, have ${count('water_bucket')}`);
log(bot, `Making an infinite water source at ${x}, ${y}, ${z}`);

// Plants would catch the bucket's aim and make water spill outside the hole, so clear them all.
for (let dx = -1; dx <= 2; dx++) {
  for (let dz = -1; dz <= 2; dz++) {
    const p = new Vec3(x + dx, y + 1, z + dz);
    const b = bot.blockAt(p);
    if (b && PLANTS.has(b.name)) await skills.breakBlockAt(bot, p.x, p.y, p.z);
  }
}
for (const c of cells) {
  for (let tries = 0; tries < 3; tries++) {
    if (!DIGGABLE.has(bot.blockAt(c).name)) break;
    await skills.breakBlockAt(bot, c.x, c.y, c.z);
    await pause(300);
  }
  if (DIGGABLE.has(bot.blockAt(c).name)) throw new Error(`Could not dig the block at ${c.x}, ${c.y}, ${c.z}`);
}
progress('Hole ready, filling it');

// Rim blocks next to a cell, where the bot can stand and reach into it.
const rims = c => [
  new Vec3(c.x === x ? c.x - 1 : c.x + 1, y + 1, c.z),
  new Vec3(c.x, y + 1, c.z === z ? c.z - 1 : c.z + 1)
];
async function standAt(p) {
  try {
    await skills.goToGoal(bot, new goals.GoalBlock(p.x, p.y, p.z));
  } catch (err) {
    log(bot, `Could not walk to the pool edge: ${err.message}`);
  }
  await pause(400);
}
async function stepToward(c) {
  const pos = bot.entity.position;
  if (Math.hypot(c.x + 0.5 - pos.x, c.z + 0.5 - pos.z) < 0.85) return false;
  await bot.lookAt(new Vec3(c.x + 0.5, pos.y + 1.6, c.z + 0.5), true);
  bot.setControlState('sneak', true);
  bot.setControlState('forward', true);
  await pause(100);
  bot.setControlState('forward', false);
  await pause(200);
  bot.setControlState('sneak', false);
  await pause(150);
  return true;
}
const FACES = [[0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0]];
async function aimPour(c) {
  await bot.lookAt(c.offset(0.5, 0, 0.5), true);
  await pause(300);
  const hit = bot.blockAtCursor(4.5);
  if (!hit || !FACES[hit.face]) return false;
  return hit.position.offset(...FACES[hit.face]).equals(c);
}
async function useHeld() {
  bot.activateItem();
  await pause(400);
  bot.deactivateItem();
  await pause(600);
}
async function equipItem(name) {
  const item = bot.inventory.items().find(i => i.name === name);
  if (!item) throw new Error(`No ${name} in the inventory`);
  await bot.equip(item, 'hand');
  await pause(300);
}

for (const c of corners) {
  let spilled = false;
  for (let round = 0; round < 4 && !isSource(c); round++) {
    await standAt(rims(c)[round % 2]);
    let aimed = await aimPour(c);
    for (let i = 0; i < 6 && !aimed; i++) {
      if (!(await stepToward(c))) break;
      aimed = await aimPour(c);
    }
    if (!aimed) continue;
    await equipItem('water_bucket');
    if (!(await aimPour(c))) continue;
    const before = count('water_bucket');
    await useHeld();
    if (!isSource(c) && count('water_bucket') < before) {
      // The water landed somewhere else: take it straight back along the same line of sight.
      spilled = true;
      await equipItem('bucket');
      await useHeld();
    }
  }
  if (!isSource(c)) {
    const why = spilled ? 'the water landed outside the target cell' : 'using the bucket placed no water';
    throw new Error(`Could not pour water into the corner at ${c.x}, ${c.y}, ${c.z}: ${why}`);
  }
}

async function waitForSources() {
  for (let i = 0; i < 20; i++) {
    if (cells.every(isSource)) return true;
    await pause(300);
  }
  return false;
}
if (!(await waitForSources())) throw new Error('The other two cells did not turn into water sources (leak, or water source conversion is turned off)');
progress('Pool filled, filling buckets');

const rounds = Math.max(12, goal * 4);
for (let round = 0; round < rounds && count('water_bucket') < goal; round++) {
  const c = cells[round % 4];
  await standAt(rims(c)[Math.floor(round / 4) % 2]);
  if (!(await waitForSources())) throw new Error('The pool did not refill after taking water');
  await equipItem('bucket');
  await bot.lookAt(c.offset(0.5, 0.6, 0.5), true);
  await pause(300);
  const before = count('water_bucket');
  await useHeld();
  if (count('water_bucket') <= before) await stepToward(c);
}
if (count('water_bucket') < goal) throw new Error(`Only filled to ${count('water_bucket')} of ${goal} water buckets`);

await pause(1500);
if (!(await waitForSources())) {
  const bad = cells.filter(c => !isSource(c)).length;
  throw new Error(`${bad} of 4 cells are no longer water sources after filling buckets`);
}
log(bot, `Infinite water source ready at ${x}, ${y}, ${z}; all 4 cells are water sources and I hold ${count('water_bucket')} water buckets.`);