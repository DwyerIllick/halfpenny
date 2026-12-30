const inner = Math.max(2, Math.min(9, Math.round(params.inner_size ?? 5)));
const wood = params.wood || 'oak';
const FENCE = wood + '_fence';
const GATE = wood + '_fence_gate';
const TORCH = params.torch || 'torch';
const FILL = Array.isArray(params.fill_blocks) && params.fill_blocks.length ? params.fill_blocks : ['dirt', 'coarse_dirt', 'cobblestone', 'andesite', 'diorite', 'granite', 'stone'];
const radius = Math.max(8, Math.min(48, params.search_radius ?? 32));
const maxPrep = params.max_prep ?? 40;
const wantTorches = Math.max(0, Math.min(4, params.torches ?? 4));
const N = inner + 2;
const ringCount = 4 * (N - 1);
const mid = Math.floor((N - 1) / 2);
const UP = new Vec3(0, 1, 0);
const pause = ms => skills.wait(bot, ms);

const NATURAL = new Set(['grass_block', 'dirt', 'coarse_dirt', 'podzol', 'rooted_dirt', 'mycelium', 'sand', 'red_sand', 'gravel', 'clay', 'stone', 'andesite', 'diorite', 'granite', 'sandstone', 'red_sandstone', 'terracotta', 'moss_block', 'mud', 'snow_block', 'deepslate', 'tuff', 'calcite', 'cobblestone', 'copper_ore', 'iron_ore', 'coal_ore']);
const PLANT = /^(short_grass|grass|tall_grass|fern|large_fern|dead_bush|snow|dandelion|poppy|blue_orchid|allium|azure_bluet|.*_tulip|oxeye_daisy|cornflower|lily_of_the_valley|sunflower|lilac|rose_bush|peony|brown_mushroom|red_mushroom|leaf_litter|bush|firefly_bush|short_dry_grass|tall_dry_grass|wildflowers|pink_petals)$/;
const isAir = n => n === 'air' || n === 'cave_air';
const count = name => world.getInventoryCounts(bot)[name] || 0;
const at = (x, y, z) => bot.blockAt(new Vec3(x, y, z));
const nameAt = (x, y, z) => { const b = at(x, y, z); return b ? b.name : null; };

const playerName = params.player || params.requester;
const target = playerName && bot.players[playerName] && bot.players[playerName].entity;
let origin = (target ? target.position : bot.entity.position).floored();

let cache = new Map();
function cached(x, y, z) {
  const k = x + ',' + y + ',' + z;
  let v = cache.get(k);
  if (v === undefined) { v = nameAt(x, y, z); cache.set(k, v); }
  return v;
}

function evaluate(x0, z0, y0) {
  const site = { x0, z0, y0, digs: [], plants: [], fills: [], existing: 0, gate: null };
  for (let i = -1; i <= N; i++) {
    for (let j = -1; j <= N; j++) {
      const x = x0 + i, z = z0 + j;
      const margin = i < 0 || j < 0 || i >= N || j >= N;
      const ring = !margin && (i === 0 || j === 0 || i === N - 1 || j === N - 1);
      if (!margin) {
        const g = cached(x, y0, z);
        if (!NATURAL.has(g)) {
          if (g === null || !(isAir(g) || g === 'water' || PLANT.test(g)) || !NATURAL.has(cached(x, y0 - 1, z))) return null;
          site.fills.push(new Vec3(x, y0, z));
        }
      }
      for (let dy = 2; dy >= 1; dy--) {
        const n = cached(x, y0 + dy, z);
        if (n === null) return null;
        if (isAir(n)) continue;
        if (PLANT.test(n)) { if (!margin) site.plants.push(new Vec3(x, y0 + dy, z)); continue; }
        if (ring && dy === 1 && n === FENCE) { site.existing++; continue; }
        if (ring && dy === 1 && n === GATE) {
          const corner = (i === 0 || i === N - 1) && (j === 0 || j === N - 1);
          if (corner || site.gate) return null;
          const out = i === 0 ? new Vec3(-1, 0, 0) : i === N - 1 ? new Vec3(1, 0, 0) : j === 0 ? new Vec3(0, 0, -1) : new Vec3(0, 0, 1);
          site.gate = { pos: new Vec3(x, y0 + 1, z), out };
          site.existing++;
          continue;
        }
        if (ring && dy === 2 && n === TORCH) continue;
        if (NATURAL.has(n) || n.endsWith('_leaves')) { site.digs.push(new Vec3(x, y0 + dy, z)); continue; }
        return null;
      }
      const above = cached(x, y0 + 3, z);
      if (above === 'sand' || above === 'gravel' || above === 'red_sand') return null;
      if (!margin && NATURAL.has(above)) return null;
      if (site.digs.length + site.fills.length > maxPrep) return null;
    }
  }
  if (site.existing >= ringCount) return null;
  if (!site.gate) {
    const sides = [
      { pos: new Vec3(x0 + mid, y0 + 1, z0), out: new Vec3(0, 0, -1) },
      { pos: new Vec3(x0 + mid, y0 + 1, z0 + N - 1), out: new Vec3(0, 0, 1) },
      { pos: new Vec3(x0, y0 + 1, z0 + mid), out: new Vec3(-1, 0, 0) },
      { pos: new Vec3(x0 + N - 1, y0 + 1, z0 + mid), out: new Vec3(1, 0, 0) }
    ].filter(s => NATURAL.has(cached(s.pos.x + s.out.x, y0, s.pos.z + s.out.z)));
    sides.sort((a, b) => a.pos.distanceTo(origin) - b.pos.distanceTo(origin));
    if (!sides.length) return null;
    site.gate = sides[0];
  }
  return site;
}

function surfaceY(x, z) {
  for (let y = origin.y + 10; y >= origin.y - 8; y--) {
    if (NATURAL.has(cached(x, y, z))) return y;
  }
  return null;
}

async function findSite() {
  cache = new Map();
  let best = null, bestScore = Infinity;
  const half = Math.floor(N / 2);
  for (let dx = -radius; dx <= radius; dx++) {
    for (let dz = -radius; dz <= radius; dz++) {
      const x0 = origin.x + dx - half, z0 = origin.z + dz - half;
      const dist = Math.hypot(dx, dz) * 0.15;
      if (dist - ringCount * 2 >= bestScore) continue;
      const ys = new Set();
      for (const [i, j] of [[half, half], [0, 0], [N - 1, N - 1], [0, N - 1], [N - 1, 0]]) {
        const y = surfaceY(x0 + i, z0 + j);
        if (y !== null) ys.add(y);
      }
      for (const y0 of ys) {
        const s = evaluate(x0, z0, y0);
        if (!s) continue;
        const score = s.fills.length * 4 + s.digs.length + s.plants.length * 0.2 + dist + Math.abs(y0 + 1 - origin.y) * 0.5 - s.existing * 2;
        if (score < bestScore) { best = s; bestScore = score; }
      }
    }
    if (dx % 4 === 0) await pause(10);
  }
  return best;
}

let site = await findSite();
const explores = Math.max(0, Math.min(6, params.max_explores ?? 3));
for (let i = 0; i < explores && !site; i++) {
  await skills.moveAway(bot, params.explore_distance ?? 32);
  origin = bot.entity.position.floored();
  site = await findSite();
}
if (!site) throw new Error(`No level dry ground for a ${inner}x${inner} pen found nearby`);

async function ensureItem(item, need) {
  for (let attempt = 0; attempt < 2 && count(item) < need; attempt++) {
    const res = await lib.call('obtain_item', { item, count: attempt === 0 ? need - count(item) : need });
    if (!res.ok) log(bot, `Could not get ${item}: ${res.error}`);
  }
  return count(item) >= need;
}

const hasGate = () => nameAt(site.gate.pos.x, site.gate.pos.y, site.gate.pos.z) === GATE;
const gateNeed = hasGate() ? 0 : 1;
const fenceNeed = ringCount - site.existing - gateNeed;
if (!(await ensureItem(FENCE, fenceNeed))) throw new Error(`Need ${fenceNeed} ${FENCE}, only have ${count(FENCE)}`);
if (gateNeed && !(await ensureItem(GATE, 1))) throw new Error(`Need 1 ${GATE} and could not get one`);
if (count(FENCE) < fenceNeed) throw new Error(`Need ${fenceNeed} ${FENCE}, only have ${count(FENCE)} after getting the gate`);
if (count(TORCH) < wantTorches) await ensureItem(TORCH, wantTorches);

async function goNear(pos, range) {
  try { await skills.goToGoal(bot, new goals.GoalNear(pos.x, pos.y, pos.z, range)); }
  catch (e) { log(bot, `Path problem: ${e.message}`); }
}

await goNear(new Vec3(site.x0 + mid, site.y0 + 1, site.z0 + mid), 4);
cache = new Map();
site = evaluate(site.x0, site.z0, site.y0) || await findSite();
if (!site) throw new Error('The pen site changed and no other level spot was found');
const { x0, z0, y0 } = site;
progress(`Building a ${inner}x${inner} pen at ${x0}, ${y0 + 1}, ${z0}`);

// Level the site
site.digs.sort((a, b) => b.y - a.y);
for (const p of site.digs.concat(site.plants)) {
  const n = nameAt(p.x, p.y, p.z);
  if (!n || isAir(n)) continue;
  await skills.breakBlockAt(bot, p.x, p.y, p.z);
  const after = nameAt(p.x, p.y, p.z);
  if (after && !isAir(after) && !PLANT.test(after)) throw new Error(`Could not clear ${after} at ${p.x}, ${p.y}, ${p.z}`);
}
if (site.fills.length) {
  await skills.pickupNearbyItems(bot);
  const have = () => FILL.reduce((s, n) => s + count(n), 0);
  if (have() < site.fills.length) {
    const exclude = [];
    for (let i = -1; i <= N; i++) for (let j = -1; j <= N; j++) exclude.push(new Vec3(x0 + i, y0, z0 + j));
    await skills.collectBlock(bot, FILL[0], site.fills.length - have(), exclude);
  }
  for (const p of site.fills) {
    const item = FILL.find(n => count(n) > 0);
    if (!item) throw new Error('Not enough blocks to fill holes in the pen floor');
    await skills.placeBlock(bot, item, p.x, p.y, p.z, 'bottom', true);
    const got = nameAt(p.x, p.y, p.z);
    if (got !== item && !NATURAL.has(got)) throw new Error(`Could not fill the hole at ${p.x}, ${p.y}, ${p.z}`);
  }
}

const cx = x0 + 1 + Math.floor((inner - 1) / 2);
const cz = z0 + 1 + Math.floor((inner - 1) / 2);
const inside = () => {
  const p = bot.entity.position;
  return p.x > x0 + 1 && p.x < x0 + inner + 1 && p.z > z0 + 1 && p.z < z0 + inner + 1 && Math.abs(p.y - (y0 + 1)) < 0.7;
};

async function walkTo(x, z) {
  if (bot.pathfinder) bot.pathfinder.setGoal(null);
  const tx = x + 0.5, tz = z + 0.5;
  try {
    for (let i = 0; i < 80; i++) {
      const p = bot.entity.position;
      const d = Math.hypot(tx - p.x, tz - p.z);
      if (d < 0.2) return true;
      await bot.lookAt(new Vec3(tx, p.y + 1.62, tz), true);
      bot.setControlState('sneak', d < 1);
      bot.setControlState('forward', true);
      await pause(50);
    }
  } finally {
    bot.setControlState('forward', false);
    bot.setControlState('sneak', false);
  }
  return Math.hypot(tx - bot.entity.position.x, tz - bot.entity.position.z) < 0.45;
}

async function enterPen() {
  if (inside()) return;
  try { await skills.goToGoal(bot, new goals.GoalBlock(cx, y0 + 1, cz)); }
  catch (e) { log(bot, `Path problem: ${e.message}`); }
  if (!inside()) throw new Error('Could not get to the middle of the pen site');
}

// Stand one block in from the inner edge so the bot never overlaps the cell it is filling
function standSpot(p) {
  const clamp = (v, base, centre) => inner >= 3 ? Math.max(base + 2, Math.min(base + inner - 1, v)) : centre;
  return { x: clamp(p.x, x0, cx), z: clamp(p.z, z0, cz) };
}

async function placeOnTop(item, ref, wanted) {
  const stack = bot.inventory.items().find(i => i.name === item);
  if (!stack) return false;
  try {
    await bot.equip(stack, 'hand');
    await bot.lookAt(ref.offset(0.5, 1, 0.5), true);
    await pause(150);
    await bot.placeBlock(bot.blockAt(ref), UP);
  } catch (e) {
    log(bot, `Placing ${item}: ${e.message}`);
  }
  await pause(200);
  return nameAt(wanted.x, wanted.y, wanted.z) === item;
}

// Ring positions, in walking order
const ring = [];
for (let i = 0; i < N - 1; i++) ring.push(new Vec3(x0 + i, y0 + 1, z0));
for (let j = 0; j < N - 1; j++) ring.push(new Vec3(x0 + N - 1, y0 + 1, z0 + j));
for (let i = N - 1; i > 0; i--) ring.push(new Vec3(x0 + i, y0 + 1, z0 + N - 1));
for (let j = N - 1; j > 0; j--) ring.push(new Vec3(x0, y0 + 1, z0 + j));
const gatePos = site.gate.pos;
const out = site.gate.out;
const fenceCells = ring.filter(p => !p.equals(gatePos));

await enterPen();
if (nameAt(gatePos.x, gatePos.y, gatePos.z) === FENCE) await skills.breakBlockAt(bot, gatePos.x, gatePos.y, gatePos.z);

let placed = 0;
for (let pass = 0; pass < 4; pass++) {
  const missing = fenceCells.filter(p => nameAt(p.x, p.y, p.z) !== FENCE);
  if (!missing.length) break;
  if (pass > 0) await pause(2000);
  for (const p of missing) {
    await enterPen();
    const s = standSpot(p);
    await walkTo(s.x, s.z);
    if (await placeOnTop(FENCE, p.offset(0, -1, 0), p)) {
      placed++;
      if (placed === Math.floor(fenceCells.length / 2)) progress('Pen fence is half done');
    }
  }
}
const gaps = fenceCells.filter(p => nameAt(p.x, p.y, p.z) !== FENCE);
if (gaps.length) throw new Error(`${gaps.length} fence posts are still missing, first at ${gaps[0].x}, ${gaps[0].y}, ${gaps[0].z}`);

// Torches on corner posts (opposite corners first)
const corners = [[0, 0], [N - 1, N - 1], [N - 1, 0], [0, N - 1]].map(([i, j]) => new Vec3(x0 + i, y0 + 1, z0 + j));
let lit = corners.filter(c => nameAt(c.x, c.y + 1, c.z) === TORCH).length;
for (const c of corners) {
  if (lit >= wantTorches || count(TORCH) < 1) break;
  if (nameAt(c.x, c.y + 1, c.z) === TORCH) continue;
  await enterPen();
  const s = standSpot(c);
  await walkTo(s.x, s.z);
  if (await placeOnTop(TORCH, c, c.offset(0, 1, 0))) lit++;
}
if (lit < wantTorches) log(bot, `Only ${lit} of ${wantTorches} torches are on the posts`);

// Gate, placed while looking straight across the fence line
const facingOk = () => {
  const b = bot.blockAt(gatePos);
  if (!b || b.name !== GATE) return false;
  const f = b.getProperties().facing;
  return out.z !== 0 ? (f === 'north' || f === 'south') : (f === 'east' || f === 'west');
};
for (let attempt = 0; attempt < 3 && !facingOk(); attempt++) {
  await enterPen();
  if (nameAt(gatePos.x, gatePos.y, gatePos.z) === GATE) {
    await skills.breakBlockAt(bot, gatePos.x, gatePos.y, gatePos.z);
    await skills.pickupNearbyItems(bot);
    await enterPen();
  }
  await walkTo(gatePos.x - out.x * 2, gatePos.z - out.z * 2);
  await placeOnTop(GATE, gatePos.offset(0, -1, 0), gatePos);
}
if (!facingOk()) throw new Error('Could not place the fence gate in line with the fence');

const gateOpen = () => String(bot.blockAt(gatePos).getProperties().open) === 'true';
async function setGate(open) {
  for (let i = 0; i < 3 && gateOpen() !== open; i++) {
    try { await bot.activateBlock(bot.blockAt(gatePos)); }
    catch (e) { log(bot, `Gate: ${e.message}`); }
    await pause(400);
  }
  return gateOpen() === open;
}
const pastGate = () => {
  const p = bot.entity.position;
  return (p.x - gatePos.x - 0.5) * out.x + (p.z - gatePos.z - 0.5) * out.z > 0.75;
};

// Leave through the gate and close it
for (let attempt = 0; attempt < 3 && !pastGate(); attempt++) {
  if (inside()) await walkTo(gatePos.x - out.x, gatePos.z - out.z);
  if (!(await setGate(true))) continue;
  await walkTo(gatePos.x + out.x, gatePos.z + out.z);
}
if (!(await setGate(false))) throw new Error('Pen is built but I could not close the gate');
if (!pastGate()) throw new Error('Pen is built and closed, but I could not walk out of it');

// Final checks: no gaps, nothing next to the fence to step up from
const open = ring.filter(p => ![FENCE, GATE].includes(nameAt(p.x, p.y, p.z)));
if (open.length) throw new Error(`The pen has a gap at ${open[0].x}, ${open[0].y}, ${open[0].z}`);
for (let i = -1; i <= N; i++) {
  for (let j = -1; j <= N; j++) {
    const onRing = i >= 0 && j >= 0 && i < N && j < N && (i === 0 || j === 0 || i === N - 1 || j === N - 1);
    if (onRing) continue;
    const b = at(x0 + i, y0 + 1, z0 + j);
    if (b && b.boundingBox === 'block' && !PLANT.test(b.name)) throw new Error(`${b.name} at ${b.position.x}, ${b.position.y}, ${b.position.z} lets animals step over the fence`);
  }
}

const mem = await lib.call('remember_place', { place: params.place_name || 'animal_pen', at_requester: false });
if (!mem.ok) log(bot, `Could not remember the pen: ${mem.error}`);
log(bot, `Built a ${inner}x${inner} ${wood} pen with ${lit} torches. Gate at ${gatePos.x}, ${gatePos.y}, ${gatePos.z}, closed.`);
progress(`Pen done, gate closed at ${gatePos.x}, ${gatePos.y}, ${gatePos.z}`);