const count = Math.max(1, Math.floor(params.count ?? 3));
let color = String(params.color ?? 'white').toLowerCase().trim().replace(/[ -]+/g, '_').replace(/_wool$/, '');
const onlyColor = !!params.only_color;
const radius = params.search_radius ?? 48;
const maxExplores = Math.max(0, Math.min(8, params.max_explores ?? 2));
const exploreDist = params.explore_distance ?? 40;
const getShears = params.get_shears ?? true;
const timeLimit = Math.max(10, Math.min(280, params.time_limit ?? 260));
const pause = ms => skills.wait(bot, ms);

const COLORS = ['white', 'orange', 'magenta', 'light_blue', 'yellow', 'lime', 'pink', 'gray', 'light_gray', 'cyan', 'purple', 'blue', 'brown', 'green', 'red', 'black'];
if (color === '' || color === 'any') color = null;
if (color && !COLORS.includes(color)) throw new Error('Unknown wool color: ' + color);

const info = bot.registry.entitiesByName.sheep;
const keys = (info && info.metadataKeys) || [];
let woolIdx = keys.findIndex(k => k === 'wool' || k === 'wool_id');
if (woolIdx < 0) woolIdx = 17;
let babyIdx = keys.findIndex(k => k === 'baby' || k === 'baby_id');
if (babyIdx < 0) babyIdx = 16;

const woolByte = e => Number((e.metadata && e.metadata[woolIdx]) || 0);
const isSheared = e => (woolByte(e) & 0x10) !== 0;
const colorOf = e => COLORS[woolByte(e) & 0x0f];
const isBaby = e => !!(e.metadata && e.metadata[babyIdx] === true);

const woolCounts = () => {
  const inv = world.getInventoryCounts(bot);
  let total = 0;
  for (const name in inv) if (name.endsWith('_wool')) total += inv[name];
  return { total, preferred: color ? (inv[color + '_wool'] || 0) : total };
};
const before = woolCounts();
const gained = () => {
  const now = woolCounts();
  return { total: now.total - before.total, preferred: now.preferred - before.preferred };
};

const hasShears = () => bot.inventory.items().some(i => i.name === 'shears') || !!(bot.heldItem && bot.heldItem.name === 'shears');
if (!hasShears()) {
  if (!getShears) throw new Error('No shears in inventory');
  const res = await lib.call('obtain_item', { item: 'shears', count: 1 });
  if (!hasShears()) throw new Error('No shears and could not obtain any: ' + ((res && res.error) || 'unknown reason'));
}

const done = new Set();
const start = bot.entity.position.clone();
const deadline = Date.now() + timeLimit * 1000;
let explores = 0;
let shorn = 0;

const candidates = () => Object.values(bot.entities)
  .filter(e => e && e.name === 'sheep' && e.isValid !== false && !done.has(e.id) && !isBaby(e) && !isSheared(e)
    && e.position.distanceTo(bot.entity.position) <= radius)
  .sort((a, b) => a.position.distanceTo(bot.entity.position) - b.position.distanceTo(bot.entity.position));

const woolDrops = near => Object.values(bot.entities).filter(e => {
  if (!e || e.name !== 'item' || e.position.distanceTo(near) > 8) return false;
  const item = e.getDroppedItem && e.getDroppedItem();
  return !!(item && item.name && item.name.endsWith('_wool'));
});

const collectWool = async near => {
  await pause(700);
  try { await skills.pickupNearbyItems(bot); } catch (err) { log(bot, 'Pickup failed: ' + err.message); }
  for (let i = 0; i < 4 && !bot.interrupt_code; i++) {
    const drops = woolDrops(near);
    if (drops.length === 0) break;
    const p = drops[0].position;
    try { await skills.goToPosition(bot, p.x, p.y, p.z, 0.5); } catch (err) { log(bot, 'Could not reach wool: ' + err.message); }
    await pause(500);
  }
};

for (let step = 0; step < 100 + count; step++) {
  if (bot.interrupt_code || Date.now() > deadline) break;
  const g = gained();
  if (g.preferred >= count) break;

  const list = candidates();
  let target = color ? list.find(e => colorOf(e) === color) : list[0];
  if (!target && !onlyColor) {
    if (g.total >= count) break;
    target = list[0];
  }

  if (!target) {
    if (explores >= maxExplores) break;
    const angle = explores * (2 * Math.PI / Math.max(3, maxExplores));
    explores++;
    const x = start.x + exploreDist * Math.cos(angle);
    const z = start.z + exploreDist * Math.sin(angle);
    try { await skills.goToGoal(bot, new goals.GoalNearXZ(x, z, 4)); } catch (err) { log(bot, 'Could not explore there: ' + err.message); }
    await pause(500);
    continue;
  }

  let success = false;
  for (let attempt = 0; attempt < 4 && !success && !bot.interrupt_code; attempt++) {
    if (target.isValid === false || !bot.entities[target.id] || isSheared(target)) break;
    if (!hasShears()) throw new Error('Shears broke or were lost after gaining ' + gained().total + ' wool');
    if (bot.entity.position.distanceTo(target.position) > 2.8) {
      const p = target.position;
      try { await skills.goToPosition(bot, p.x, p.y, p.z, 2); } catch (err) { log(bot, 'Could not reach sheep: ' + err.message); }
    }
    if (bot.entity.position.distanceTo(target.position) > 3.5) continue;
    await skills.equip(bot, 'shears');
    if (!bot.heldItem || bot.heldItem.name !== 'shears') continue;
    const had = woolCounts().total;
    await bot.lookAt(target.position.offset(0, (target.height || 1.3) * 0.6, 0), true);
    await bot.useOn(target);
    await pause(500);
    const where = target.position.clone();
    if (isSheared(target) || woolDrops(where).length > 0 || woolCounts().total > had) {
      await collectWool(where);
      success = true;
    }
  }

  done.add(target.id);
  if (success) {
    shorn++;
    progress('Sheared ' + shorn + ' sheep, ' + gained().total + '/' + count + ' wool');
  }
}

const result = gained();
const have = onlyColor && color ? result.preferred : result.total;
if (have < count) {
  const why = bot.interrupt_code ? 'interrupted' : Date.now() > deadline ? 'ran out of time' : 'no more reachable unsheared adult ' + (onlyColor && color ? color + ' ' : '') + 'sheep';
  throw new Error('Got only ' + have + '/' + count + ' wool from ' + shorn + ' sheep: ' + why);
}
log(bot, 'Gained ' + result.total + ' wool from ' + shorn + ' sheep' + (color ? ' (' + result.preferred + ' ' + color + ')' : '') + '.');