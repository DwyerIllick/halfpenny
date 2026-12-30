const height = Math.floor(params.height ?? 8);
const blockName = params.block || 'cobblestone';
const pause = Math.max(0, Math.min(30, params.pause_seconds ?? 1));
const radius = Math.max(0, Math.min(16, params.search_radius ?? 6));
const ticks = n => bot.waitForTicks(n);

if (!(height >= 1 && height <= 64)) throw new Error('height must be between 1 and 64');
const info = mcData.blocksByName[blockName];
const itemInfo = mcData.itemsByName[blockName];
if (!info || !itemInfo) throw new Error('Unknown placeable block: ' + blockName);
if (/^(sand|red_sand|gravel|suspicious_sand|suspicious_gravel|.*_concrete_powder|.*anvil|dragon_egg|scaffolding|pointed_dripstone)$/.test(blockName)) {
  throw new Error(blockName + ' can fall, so it is not safe to pillar with');
}
if (info.boundingBox !== 'block' || /(_slab|_stairs|_fence|_fence_gate|_wall|_door|_trapdoor|_pane|_bed|chest|_leaves|cactus|magma_block|ladder|carpet|_button|_sign)$/.test(blockName)) {
  throw new Error(blockName + ' is not a safe full block to pillar with');
}
const dropIds = (info.drops || []).map(d => typeof d === 'number' ? d : (d.drop && d.drop.id !== undefined ? d.drop.id : d.drop));
if (dropIds.length && !dropIds.includes(itemInfo.id)) throw new Error(blockName + ' does not drop itself; use cobblestone, dirt or planks');

const count = () => world.getInventoryCounts(bot)[blockName] || 0;
const findTool = () => info.harvestTools ? bot.inventory.items().find(i => info.harvestTools[i.type]) : null;
if (info.harvestTools && !findTool()) throw new Error('No tool that can collect ' + blockName);
if (bot.health < 10) throw new Error('Health too low to pillar safely');

const DIRS = [new Vec3(1, 0, 0), new Vec3(-1, 0, 0), new Vec3(0, 0, 1), new Vec3(0, 0, -1)];
const plantRe = /^(short_grass|grass|tall_grass|fern|large_fern|dead_bush|bush|leaf_litter|dandelion|poppy|cornflower|oxeye_daisy|azure_bluet|allium|blue_orchid|.*_tulip|lily_of_the_valley|short_dry_grass|tall_dry_grass)$/;
const isAir = b => !!b && (b.name === 'air' || b.name === 'cave_air');
const isSolid = b => !!b && b.boundingBox === 'block';
const isFullCube = b => isSolid(b) && (!b.shapes || (b.shapes.length === 1 && b.shapes[0].join(',') === '0,0,0,1,1,1'));
const isOurs = pos => { const b = bot.blockAt(pos); return !!b && b.name === blockName; };
const feetCell = () => {
  const p = bot.entity.position;
  return new Vec3(Math.floor(p.x), Math.floor(p.y + 0.2), Math.floor(p.z));
};
const hdist = col => Math.hypot(col.x + 0.5 - bot.entity.position.x, col.z + 0.5 - bot.entity.position.z);

function goodGround(base) {
  const ground = bot.blockAt(base.offset(0, -1, 0));
  return isFullCube(ground) && !/magma_block|cactus|leaves/.test(ground.name);
}
// allowOurs: a leftover step block in the column is fine
function columnClear(base, n, allowOurs) {
  if (!goodGround(base)) return false;
  for (let dy = 0; dy <= n + 1; dy++) {
    const b = bot.blockAt(base.offset(0, dy, 0));
    if (!(isAir(b) || (dy < 2 && b && plantRe.test(b.name)) || (allowOurs && b && b.name === blockName))) return false;
  }
  return true;
}
function playerNear(c) {
  return Object.values(bot.players).some(pl => pl.entity && pl.username !== bot.username &&
    Math.hypot(c.x + 0.5 - pl.entity.position.x, c.z + 0.5 - pl.entity.position.z) < 1.2);
}
function clearControls() {
  for (const c of ['jump', 'forward', 'back', 'left', 'right', 'sprint', 'sneak']) bot.setControlState(c, false);
}
async function settle() {
  for (let i = 0; i < 40 && !bot.entity.onGround; i++) await ticks(1);
}
// Small steps to the middle of a column, ending at height y.
async function moveTo(col, y) {
  for (let i = 0; i < 100; i++) {
    const p = bot.entity.position;
    if (p.y < y - 0.6) throw new Error('fell below the expected level');
    if (!bot.entity.onGround) { await ticks(1); continue; }
    const atLevel = Math.abs(p.y - y) < 0.1;
    if (atLevel && hdist(col) <= 0.25) { bot.setControlState('sneak', false); return; }
    // Still above the target level: the hitbox is resting on the higher block's edge, so keep walking further in
    if (hdist(col) > (atLevel ? 0.25 : 0.05)) {
      await bot.lookAt(new Vec3(col.x + 0.5, p.y + 1.62, col.z + 0.5), true);
      bot.setControlState('sneak', atLevel);
      bot.setControlState('forward', true);
      await ticks(1);
      bot.setControlState('forward', false);
    }
    await ticks(3);
  }
  bot.setControlState('sneak', false);
  throw new Error('could not move onto the next block');
}
async function digSide(pos) {
  const b = bot.blockAt(pos);
  if (!b || isAir(b)) return;
  if (b.name !== blockName && !plantRe.test(b.name)) throw new Error('unexpected ' + b.name + ' where the pillar should be');
  const p = bot.entity.position;
  if (Math.floor(p.x) === pos.x && Math.floor(p.z) === pos.z && pos.y < p.y) throw new Error('that block is underfoot; not digging it');
  const tool = findTool();
  if (tool) await bot.equip(tool, 'hand');
  else if (info.harvestTools) throw new Error('lost the tool needed to collect ' + blockName);
  await bot.dig(b, true);
  await ticks(3);
}
async function equipBlock() {
  const item = bot.inventory.items().find(i => i.name === blockName);
  if (!item) throw new Error('ran out of ' + blockName);
  await bot.equip(item, 'hand');
}

async function climb(base, n) {
  for (let level = 0; level < n; level++) {
    if (bot.interrupt_code) throw new Error('interrupted');
    if (bot.health < 10) throw new Error('health dropped while climbing');
    const cell = base.offset(0, level, 0);
    let ok = false;
    let lastError = 'jump did not get high enough';
    for (let attempt = 0; attempt < 4 && !ok; attempt++) {
      await settle();
      await moveTo(base, cell.y);
      if (!isAir(bot.blockAt(cell.offset(0, 2, 0)))) throw new Error('headroom became blocked');
      await equipBlock();
      await bot.look(bot.entity.yaw, -Math.PI / 2, true);
      await ticks(3);
      bot.setControlState('jump', true);
      let high = false;
      for (let t = 0; t < 30 && !high; t++) {
        high = bot.entity.position.y >= cell.y + 1.01;
        if (!high) await ticks(1);
      }
      if (high) {
        try {
          const ref = bot.blockAt(cell.offset(0, -1, 0));
          if (bot._placeBlockWithOptions) await bot._placeBlockWithOptions(ref, new Vec3(0, 1, 0), { forceLook: 'ignore', swingArm: 'right' });
          else await bot.placeBlock(ref, new Vec3(0, 1, 0));
        } catch (e) { lastError = e.message; }
      }
      bot.setControlState('jump', false);
      await ticks(5);
      await settle();
      ok = isOurs(cell);
    }
    if (!ok) throw new Error('could not place block ' + (level + 1) + ': ' + lastError);
  }
}

// Staircase descent: step block beside the pillar, then dig only beside or diagonally below.
async function descend(base, dir) {
  const side = base.plus(dir);
  for (let cycle = 0; cycle < 70; cycle++) {
    await settle();
    const j = Math.round(bot.entity.position.y - base.y);
    if (j <= 0) return;
    try {
      await moveTo(base, base.y + j);
      if (j === 1) {
        await moveTo(side, base.y);
        await digSide(base);
        await ticks(12);
        return;
      }
      const step = side.offset(0, j - 2, 0);
      const there = bot.blockAt(step);
      if (there && plantRe.test(there.name)) await digSide(step);
      let lastError = 'no block appeared';
      for (let attempt = 0; attempt < 3 && !isOurs(step); attempt++) {
        await equipBlock();
        try { await bot.placeBlock(bot.blockAt(base.offset(0, j - 2, 0)), dir); }
        catch (e) { lastError = e.message; }
        await ticks(5);
      }
      if (!isOurs(step)) throw new Error('could not place the step block: ' + lastError);
      await moveTo(side, base.y + j - 1);
      await digSide(base.offset(0, j - 1, 0));
      await digSide(base.offset(0, j - 2, 0));
      await moveTo(base, base.y + j - 2);
      await ticks(12);
      await digSide(step);
    } catch (e) {
      throw new Error('Descent stopped ' + j + ' blocks up: ' + e.message);
    }
  }
  throw new Error('Descent did not finish');
}

async function walkTo(cell) {
  if (feetCell().equals(cell)) return true;
  try { await skills.goToGoal(bot, new goals.GoalBlock(cell.x, cell.y, cell.z)); }
  catch (e) { log(bot, 'Could not walk to pillar spot: ' + e.message); }
  return feetCell().equals(cell);
}
async function collect(wanted) {
  await ticks(16);
  if (count() < wanted) await skills.pickupNearbyItems(bot);
}

// Height of the thin column of our block whose top is at `top` (at most one solid neighbour per level)
function pillarDepth(top) {
  let n = 0;
  while (n < 64) {
    const p = top.offset(0, -n, 0);
    if (!isOurs(p) || DIRS.filter(d => isSolid(bot.blockAt(p.plus(d)))).length > 1) break;
    n++;
  }
  return n;
}
// The pillar holding the bot up, even if it is hanging over an edge of it
function pillarUnderMe() {
  const p = bot.entity.position;
  const y = feetCell().y - 1;
  let best = null;
  for (const dx of [-0.3, 0.3]) {
    for (const dz of [-0.3, 0.3]) {
      const top = new Vec3(Math.floor(p.x + dx), y, Math.floor(p.z + dz));
      const n = pillarDepth(top);
      if (n >= 2 && (!best || n > best.n)) best = { top, n };
    }
  }
  return best;
}

if (bot.pathfinder) bot.pathfinder.stop();
if (bot.modes && bot.modes.pause) {
  bot.modes.pause('unstuck');
  bot.modes.pause('item_collecting');
}

try {
  // Already up a pillar (for example left by an earlier run)? Take it down first.
  await settle();
  const found = pillarUnderMe();
  if (found) {
    const left = found.n;
    const oldBase = found.top.offset(0, -(left - 1), 0);
    const sideBlocks = [];
    for (const d of DIRS) {
      for (let dy = Math.max(0, left - 4); dy < left; dy++) {
        const pos = oldBase.plus(d).offset(0, dy, 0);
        if (isOurs(pos)) sideBlocks.push({ d, dy, pos });
      }
    }
    const usable = d => columnClear(oldBase.plus(d), left, true);
    const withStep = sideBlocks.find(s => s.dy === left - 2 && usable(s.d));
    const dir = withStep ? withStep.d : DIRS.find(usable);
    if (!dir || !goodGround(oldBase)) throw new Error('On a ' + left + '-block pillar with no safe side to come down');
    const wanted = count() + left + sideBlocks.length;
    log(bot, 'Taking down the ' + left + '-block pillar I am standing on first.');
    await moveTo(oldBase, oldBase.y + left);
    for (const s of sideBlocks) {
      if (!(s.d.equals(dir) && s.dy === left - 2)) await digSide(s.pos);
    }
    await descend(oldBase, dir);
    await collect(wanted);
  }

  const total = count();
  if (total < height + 1) throw new Error('Need ' + (height + 1) + ' ' + blockName + ' (one for the way down), only have ' + total);

  // Two adjacent clear columns: one for the pillar, one for the steps down
  const origin = feetCell();
  const spots = [];
  for (let dx = -radius; dx <= radius; dx++) {
    for (let dz = -radius; dz <= radius; dz++) {
      for (let dy = -2; dy <= 2; dy++) {
        const c = origin.offset(dx, dy, dz);
        if (!columnClear(c, height) || playerNear(c)) continue;
        const dir = DIRS.find(d => columnClear(c.plus(d), height) && !playerNear(c.plus(d)));
        if (dir) spots.push({ base: c, dir });
      }
    }
  }
  spots.sort((a, b) => a.base.distanceTo(origin) - b.base.distanceTo(origin));
  let spot = null;
  for (const s of spots.slice(0, 5)) {
    if (await walkTo(s.base)) { spot = s; break; }
  }
  if (!spot) throw new Error('No reachable spot with room for a ' + height + '-block pillar and a way down');
  const { base, dir } = spot;

  for (const col of [base, base.plus(dir)]) {
    for (const dy of [1, 0]) {
      const b = bot.blockAt(col.offset(0, dy, 0));
      if (b && plantRe.test(b.name)) {
        try { await bot.dig(b, true); } catch (e) { log(bot, 'Could not clear plant: ' + e.message); }
      }
    }
  }

  // Rehearse from 2 blocks up (harmless height) to prove the way down works here
  if (height > 3) {
    await climb(base, 2);
    await descend(base, dir);
    await collect(total);
    if (count() < height + 1) throw new Error('Lost blocks in the practice run; not climbing without a spare');
    if (!await walkTo(base)) throw new Error('Could not get back to the pillar spot');
  }

  let failure = null;
  try {
    await climb(base, height);
    progress('At the top, ' + height + ' blocks up. Coming down.');
    if (pause > 0) await ticks(Math.ceil(pause * 20));
  } catch (e) {
    failure = e.message;
    bot.setControlState('jump', false);
    log(bot, 'Climb stopped: ' + failure);
  }

  await descend(base, dir);
  await collect(total);

  if (failure) throw new Error('Did not reach ' + height + ' blocks (' + failure + '); came back down');
  if (count() < total) throw new Error('Came down, but ' + (total - count()) + ' ' + blockName + ' were not recovered');
  log(bot, 'Pillared up ' + height + ' blocks, came down and recovered the ' + blockName + '.');
} finally {
  clearControls();
}