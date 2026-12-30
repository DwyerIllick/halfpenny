const block = params.block || 'cobblestone';
const direction = params.direction || 'south';
const steps = Math.floor(params.steps ?? 4);
const width = Math.floor(params.width ?? 1);
const dirs = { north: [0, -1], south: [0, 1], east: [1, 0], west: [-1, 0] };
const dir = dirs[direction];
if (!dir) throw new Error('Unknown direction: ' + direction);
if (!(steps >= 1) || !(width >= 1)) throw new Error('steps and width must be at least 1');
if (![params.x, params.y, params.z].every(Number.isFinite)) throw new Error('x, y and z of the first step are required');
if (mcData.blocksByName && !mcData.blocksByName[block]) throw new Error('Unknown block: ' + block);
const [dx, dz] = dir;
const rx = -dz;
const rz = dx;
const startX = Math.floor(params.x);
const startY = Math.floor(params.y);
const startZ = Math.floor(params.z);

const cells = [];
for (let i = 0; i < steps; i++) {
  for (let w = 0; w < width; w++) {
    for (let h = 0; h <= i; h++) {
      cells.push({
        step: i,
        x: startX + i * dx + w * rx,
        y: startY + h,
        z: startZ + i * dz + w * rz
      });
    }
  }
}
const key = (x, y, z) => x + ',' + y + ',' + z;
const cellKeys = new Set(cells.map(c => key(c.x, c.y, c.z)));
const blockAt = (x, y, z) => bot.blockAt(new Vec3(x, y, z));
const isDone = c => {
  const b = blockAt(c.x, c.y, c.z);
  return !!b && b.name === block;
};

function playerCells() {
  const set = new Set();
  for (const name in bot.players) {
    const e = bot.players[name].entity;
    if (name === bot.username || !e) continue;
    const p = e.position;
    for (let x = Math.floor(p.x - 0.3); x <= Math.floor(p.x + 0.3); x++)
      for (let y = Math.floor(p.y + 0.01); y <= Math.floor(p.y + 1.79); y++)
        for (let z = Math.floor(p.z - 0.3); z <= Math.floor(p.z + 0.3); z++)
          set.add(key(x, y, z));
  }
  return set;
}

const natural = /^(dirt|grass_block|coarse_dirt|podzol|rooted_dirt|mud|sand|red_sand|gravel|clay|stone|granite|diorite|andesite|deepslate|tuff|sandstone|red_sandstone|netherrack|snow_block|moss_block)$|_leaves$/;
const isClearable = b => b.name !== 'lava' && (b.boundingBox === 'empty' || natural.test(b.name));

const occupied = playerCells();
for (const c of cells) {
  if (isDone(c)) continue;
  const b = blockAt(c.x, c.y, c.z);
  if (!b) throw new Error('The build area is not loaded at ' + key(c.x, c.y, c.z));
  if (occupied.has(key(c.x, c.y, c.z))) throw new Error('A player is standing in the staircase area at ' + key(c.x, c.y, c.z) + '. Please step aside.');
  if (!isClearable(b)) throw new Error(b.name + ' is in the way at ' + key(c.x, c.y, c.z));
}

const creative = bot.game.gameMode === 'creative' || !!(bot.modes && bot.modes.isOn && bot.modes.isOn('cheat'));
const needed = cells.filter(c => !isDone(c)).length;
const have = () => world.getInventoryCounts(bot)[block] || 0;
if (!creative && have() < needed) {
  // Do not harvest blocks that are already part of the staircase.
  const keep = cells.map(c => new Vec3(c.x, c.y, c.z));
  await skills.collectBlock(bot, block, needed - have(), keep);
  if (have() < needed) throw new Error('Not enough ' + block + ': need ' + needed + ', have ' + have());
}

function spotWorks(sx, sy, sz, feet, t) {
  const taken = playerCells();
  for (let h = 0; h <= 1; h++) {
    const k = key(sx, sy + h, sz);
    if (taken.has(k)) return false;
    if (k === key(t.x, t.y, t.z)) return false;
    if (cellKeys.has(k)) {
      const b = blockAt(sx, sy + h, sz);
      if (!b || b.boundingBox === 'empty') return false;
    }
  }
  const corner = new Vec3(t.x, t.y, t.z);
  const eye = feet.offset(0, 1.62, 0);
  return eye.distanceTo(corner.offset(0.5, 0.5, 0.5)) <= 4.4 &&
    feet.distanceTo(corner) <= 4.4 &&
    feet.distanceTo(corner) >= 1.2 &&
    feet.offset(0, 1, 0).distanceTo(corner) >= 1.2;
}

function currentSpotWorks(t) {
  const p = bot.entity.position;
  for (let x = Math.floor(p.x - 0.3); x <= Math.floor(p.x + 0.3); x++)
    for (let z = Math.floor(p.z - 0.3); z <= Math.floor(p.z + 0.3); z++)
      if (!spotWorks(x, Math.floor(p.y + 0.01), z, p, t)) return false;
  return true;
}

function standable(x, y, z) {
  const below = blockAt(x, y - 1, z);
  const feet = blockAt(x, y, z);
  const head = blockAt(x, y + 1, z);
  if (!below || !feet || !head) return false;
  if (below.boundingBox !== 'block' || below.name === 'magma_block' || below.name === 'cactus') return false;
  return [feet, head].every(b => b.boundingBox === 'empty' && b.name !== 'water' && b.name !== 'lava');
}

async function moveIntoReach(t) {
  if (currentSpotWorks(t)) return true;
  const spots = [];
  for (let ox = -4; ox <= 4; ox++) {
    for (let oz = -4; oz <= 4; oz++) {
      for (let sy = t.y - 4; sy <= t.y + 2; sy++) {
        const sx = t.x + ox;
        const sz = t.z + oz;
        const feet = new Vec3(sx + 0.5, sy, sz + 0.5);
        if (standable(sx, sy, sz) && spotWorks(sx, sy, sz, feet, t)) {
          spots.push({ x: sx, y: sy, z: sz, d: bot.entity.position.distanceTo(feet) });
        }
      }
    }
  }
  spots.sort((a, b) => a.d - b.d);
  for (const s of spots.slice(0, 6)) {
    try {
      await skills.goToGoal(bot, new goals.GoalBlock(s.x, s.y, s.z));
    } catch (e) {
      log(bot, 'Could not reach a building spot: ' + e.message);
    }
    if (currentSpotWorks(t)) return true;
  }
  return false;
}

function hasSupport(c) {
  const sides = [[0, -1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, 1, 0]];
  return sides.some(([a, b, d]) => {
    const n = blockAt(c.x + a, c.y + b, c.z + d);
    return !!n && n.boundingBox === 'block';
  });
}

async function placeCell(c) {
  const where = key(c.x, c.y, c.z);
  for (let attempt = 0; attempt < 3; attempt++) {
    if (isDone(c)) return;
    for (let w = 0; w < 10 && playerCells().has(where); w++) {
      if (w === 0) progress('Please step out of the staircase area.');
      await skills.wait(bot, 1000);
    }
    if (playerCells().has(where)) throw new Error('A player is standing in the target block at ' + where);

    let b = blockAt(c.x, c.y, c.z);
    if (b.name !== 'air' && b.name !== 'cave_air' && b.name !== 'water') {
      if (!isClearable(b)) throw new Error(b.name + ' is in the way at ' + where);
      await moveIntoReach(c);
      await skills.breakBlockAt(bot, c.x, c.y, c.z);
      await skills.wait(bot, 250);
      b = blockAt(c.x, c.y, c.z);
      if (b.boundingBox === 'block') throw new Error('Could not clear ' + b.name + ' at ' + where + ' (a better tool may be needed)');
    }
    if (!hasSupport(c)) throw new Error('Nothing to build against at ' + where);
    if (!(await moveIntoReach(c))) throw new Error('Cannot find a place to stand to reach ' + where);
    await skills.placeBlock(bot, block, c.x, c.y, c.z);
    await skills.wait(bot, 300);
  }
  if (!isDone(c)) throw new Error('Failed to place ' + block + ' at ' + where);
}

let lastQuarter = 0;
for (let n = 0; n < cells.length; n++) {
  await placeCell(cells[n]);
  const quarter = Math.floor((n + 1) * 4 / cells.length);
  if (cells.length >= 20 && quarter > lastQuarter && quarter < 4) {
    lastQuarter = quarter;
    progress('Staircase ' + (quarter * 25) + '% built');
  }
}

// Pathfinding can disturb earlier blocks, so repair once and then verify.
for (const c of cells) {
  if (!isDone(c)) await placeCell(c);
}
const missing = cells.filter(c => !isDone(c)).length;
if (missing > 0) throw new Error('Staircase incomplete: ' + missing + ' blocks missing');
log(bot, 'Built a ' + steps + '-step ' + block + ' staircase going ' + direction + '.');