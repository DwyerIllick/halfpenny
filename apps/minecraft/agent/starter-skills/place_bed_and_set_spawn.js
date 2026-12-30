const pause = ms => skills.wait(bot, ms);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const inOverworld = () => String(bot.game.dimension).includes('overworld');
if (!inOverworld()) throw new Error('Refusing to use a bed in ' + bot.game.dimension + ': beds explode outside the Overworld');

let wanted = String(params.bed || '*_bed');
if (!wanted.includes('*') && !wanted.endsWith('_bed')) wanted += '_bed';
const pattern = new RegExp('^' + wanted.replace(/\*/g, '.*') + '$');
const item = bot.inventory.items().find(i => i.name.endsWith('_bed') && pattern.test(i.name));
if (!item) throw new Error('No ' + wanted + ' in the inventory');
const bedName = item.name;

const radius = clamp(params.radius ?? 6, 2, 16);
const verticalRange = clamp(params.vertical_range ?? 3, 0, 8);
const playerRange = params.player_range ?? 48;
const hazardRadius = clamp(params.hazard_radius ?? 3, 1, 6);
const maxAttempts = clamp(params.max_attempts ?? 8, 1, 30);
const playerName = params.player || params.requester;
const playerEntity = playerName ? bot.players[playerName]?.entity : null;
const usePlayer = !!playerEntity && playerEntity.position.distanceTo(bot.entity.position) <= playerRange;
const center = (usePlayer ? playerEntity.position : bot.entity.position).floored();
if (!usePlayer) log(bot, 'Player not visible nearby, looking for a bed spot around my own position.');

const OPEN = new Set(['air', 'cave_air', 'short_grass', 'grass', 'tall_grass', 'fern', 'large_fern', 'dead_bush', 'bush', 'leaf_litter', 'short_dry_grass', 'tall_dry_grass']);
const BAD_FLOOR = /leaves|slab|stairs|fence|wall|door|chest|barrel|furnace|smoker|table|_bed$|cactus|magma|campfire|farmland|dirt_path|powder_snow|tnt|anvil|shulker|hopper|dispenser|dropper/;
const isOpen = p => { const b = bot.blockAt(p); return !!b && OPEN.has(b.name); };
const isFloor = p => { const b = bot.blockAt(p); return !!b && b.boundingBox === 'block' && !BAD_FLOOR.test(b.name); };
const isClear = c => isOpen(c) && isOpen(c.offset(0, 1, 0)) && isFloor(c.offset(0, -1, 0));
const isSafe = c => {
  for (let x = -hazardRadius; x <= hazardRadius; x++) for (let y = -1; y <= 2; y++) for (let z = -hazardRadius; z <= hazardRadius; z++) {
    const b = bot.blockAt(c.offset(x, y, z));
    if (!b) continue;
    if (b.name === 'lava') return false;
    if (Math.abs(x) <= 1 && Math.abs(z) <= 1 && /^(water|fire|soul_fire|magma_block|cactus)$/.test(b.name)) return false;
  }
  return true;
};
const occupied = c => Object.values(bot.entities).some(e => e !== bot.entity && !['object', 'orb', 'projectile'].includes(e.type) && e.name !== 'item' && e.position &&
  Math.abs(e.position.x - (c.x + 0.5)) < 0.9 && Math.abs(e.position.z - (c.z + 0.5)) < 0.9 && Math.abs(e.position.y - c.y) < 1.5);

const dirs = [new Vec3(0, 0, -1), new Vec3(1, 0, 0), new Vec3(0, 0, 1), new Vec3(-1, 0, 0)];
const candidates = [];
for (let x = -radius; x <= radius; x++) for (let z = -radius; z <= radius; z++) for (let y = -verticalRange; y <= verticalRange; y++) {
  const foot = center.offset(x, y, z);
  if (!isClear(foot)) continue;
  for (const d of dirs) {
    const head = foot.plus(d);
    const stand = foot.minus(d);
    if (!isClear(head) || !isClear(stand)) continue;
    let score = foot.distanceTo(center) + 0.15 * stand.distanceTo(bot.entity.position);
    if (usePlayer && Math.min(foot.distanceTo(center), head.distanceTo(center), stand.distanceTo(center)) < 1) score += 5;
    candidates.push({ foot, head, stand, d, score });
  }
}
candidates.sort((a, b) => a.score - b.score);

let bedPos = null;
let lastReason = 'no flat, safe spot with 2 blocks of headroom found';
let attempts = 0;
const triedFeet = new Map();
for (const c of candidates) {
  if (attempts >= maxAttempts || bedPos) break;
  const key = c.foot.toString();
  if ((triedFeet.get(key) || 0) >= 2) continue;
  if (!isSafe(c.foot) || !isSafe(c.head) || occupied(c.foot) || occupied(c.head)) continue;
  attempts++;
  triedFeet.set(key, (triedFeet.get(key) || 0) + 1);

  const inStand = () => {
    const p = bot.entity.position;
    return Math.floor(p.x) === c.stand.x && Math.floor(p.z) === c.stand.z && Math.abs(p.y - c.stand.y) < 0.6;
  };
  if (!inStand()) {
    try { await skills.goToGoal(bot, new goals.GoalBlock(c.stand.x, c.stand.y, c.stand.z)); }
    catch (e) { lastReason = 'could not walk to the bed spot: ' + e.message; }
    await pause(250);
  }
  if (!inStand()) { lastReason = 'could not reach a standing spot next to the bed spot'; continue; }

  // Face along the bed direction and back off if the body overlaps the foot cell.
  const yaw = Math.atan2(-c.d.x, -c.d.z);
  const ahead = () => (bot.entity.position.x - (c.stand.x + 0.5)) * c.d.x + (bot.entity.position.z - (c.stand.z + 0.5)) * c.d.z;
  await bot.look(yaw, 0, true);
  if (ahead() > 0.15) {
    bot.setControlState('sneak', true);
    bot.setControlState('back', true);
    for (let i = 0; i < 20 && ahead() > 0.05; i++) await pause(50);
    bot.setControlState('back', false);
    await pause(150);
    bot.setControlState('sneak', false);
  }

  const held = bot.inventory.items().find(i => i.name === bedName);
  if (!held) throw new Error('The bed left my inventory before it could be placed');
  try {
    await bot.equip(held, 'hand');
    await bot.look(yaw, -0.9, true);
    await pause(200);
    const ground = bot.blockAt(c.foot.offset(0, -1, 0));
    const up = new Vec3(0, 1, 0);
    if (typeof bot._placeBlockWithOptions === 'function') {
      await bot._placeBlockWithOptions(ground, up, { forceLook: 'ignore', swingArm: 'right' });
    } else {
      await bot.placeBlock(ground, up);
    }
  } catch (e) {
    lastReason = 'placing the bed failed: ' + e.message;
  }
  await pause(400);
  if (bot.blockAt(c.foot)?.name === bedName) bedPos = c.foot;
}
if (!bedPos) throw new Error('Could not place ' + bedName + ': ' + lastReason);
progress('Bed placed, setting my spawn point.');

if (!inOverworld()) throw new Error('Not clicking the bed outside the Overworld');
let spawnSet = false;
let slept = false;
const notes = [];
const onMessage = msg => {
  const translateKey = msg?.translate || msg?.json?.translate;
  const text = String(msg).trim();
  if (translateKey === 'block.minecraft.set_spawn' || text === 'Respawn point set') spawnSet = true;
  else if (String(translateKey).startsWith('block.minecraft.bed.') || /you may not rest|you can (only )?sleep|bed is (too far|obstructed|occupied)/i.test(text)) notes.push(text);
};
bot.on('message', onMessage);
bot.on('actionBar', onMessage);
try {
  for (let attempt = 0; attempt < 2 && !spawnSet && !slept; attempt++) {
    const bed = bot.blockAt(bedPos);
    if (!bed || bed.name !== bedName) throw new Error('The placed bed disappeared');
    try { await bot.activateBlock(bed); }
    catch (e) { notes.push('right-click failed: ' + e.message); }
    for (let i = 0; i < 25; i++) {
      await pause(100);
      if (bot.isSleeping) slept = true;
      if (spawnSet && (slept || i >= 12)) break;
    }
  }
} finally {
  bot.removeListener('message', onMessage);
  bot.removeListener('actionBar', onMessage);
}

if (bot.isSleeping) {
  if (params.sleep !== false) {
    log(bot, 'Sleeping in the bed.');
    const limit = clamp(params.max_sleep_seconds ?? 30, 0, 120) * 2;
    for (let i = 0; i < limit && bot.isSleeping; i++) await pause(500);
  }
  if (bot.isSleeping) {
    try { await bot.wake(); } catch (e) { log(bot, 'Could not get out of bed: ' + e.message); }
    await pause(500);
  }
}

const where = `(${bedPos.x}, ${bedPos.y}, ${bedPos.z})`;
const remembered = await lib.call('remember_place', { place: params.place_name || 'bed' });
if (!remembered.ok) log(bot, 'Could not remember the bed location: ' + remembered.error);

// The server may send no message if the spawn was already here, but getting into bed also proves it is set.
if (!spawnSet && !slept) {
  throw new Error(`Bed placed at ${where} but no 'Respawn point set' message arrived` + (notes.length ? ': ' + notes.join('; ') : ''));
}
log(bot, `${spawnSet ? 'Respawn point set' : 'Slept in the bed, so the respawn point is set'} at the ${bedName} ${where}.` + (notes.length ? ' Server said: ' + notes.join('; ') : ''));