// Runs standing orders (memory goals) when their trigger happens: when the bot is idle, at nightfall or
// morning, when a player joins, when it picks up an item, or when health or food get low. One-off goals are
// marked done when they start; recurring ones wait at least RECUR_MIN_MS before firing again.
import { PRIORITY } from '../tasks/queue.js';

export const IDLE_AFTER_MS = 45_000;
export const RECUR_MIN_MS = 3 * 60_000;
const TICK_MS = 5_000;

export class TriggerWatcher {
    constructor(mind, { now = () => Date.now() } = {}) {
        this.d = mind;
        this.now = now;
        this.idleSince = null;
        this.wasNight = null;
        this.lowHealth = false;
        this.lowFood = false;
        this.counts = null;
        this.lastFired = new Map();
    }

    get memory() { return this.d.extensions.memory; }
    get bot() { return this.d.agent.bot; }

    start() {
        this.timer = setInterval(() => { try { this.tick(); } catch (err) { console.warn('[triggers] check failed:', err.message); } }, TICK_MS);
        this.timer.unref?.();
        this.onJoin = (p) => { try { this.fire('player_join', p?.username); } catch { /* ignore */ } };
        this.bot.on('playerJoined', this.onJoin);
        return this;
    }

    stop() { clearInterval(this.timer); this.bot.removeListener?.('playerJoined', this.onJoin); }

    goals(type) {
        return (this.memory?.activeMemories(this.now()) || []).filter(x => x.kind === 'goal' && x.trigger?.type === type);
    }

    busy() {
        const q = this.d.queue;
        if (q?.current || q?.pending.length) return true;
        try { return !this.d.agent.isIdle(); } catch { return true; }
    }

    tick() {
        const now = this.now();
        const bot = this.bot;
        // idle
        if (this.busy()) this.idleSince = null;
        else if (this.idleSince == null) this.idleSince = now;
        else if (now - this.idleSince >= IDLE_AFTER_MS && this.fire('idle')) this.idleSince = null;
        // night and morning (timeOfDay: 0 = sunrise, 13000 = nightfall)
        const t = bot.time?.timeOfDay;
        if (typeof t === 'number') {
            const night = t >= 13000 && t < 23000;
            if (this.wasNight === false && night) this.fire('night');
            if (this.wasNight === true && !night) this.fire('morning');
            this.wasNight = night;
        }
        // health and food
        const lowH = (bot.health ?? 20) < 8, lowF = (bot.food ?? 20) < 8;
        if (lowH && !this.lowHealth) this.fire('low_health');
        if (lowF && !this.lowFood) this.fire('low_food');
        this.lowHealth = lowH; this.lowFood = lowF;
        // items gained
        const counts = {};
        for (const it of bot.inventory?.items?.() || []) counts[it.name] = (counts[it.name] || 0) + it.count;
        if (this.counts) for (const [name, n] of Object.entries(counts)) if (n > (this.counts[name] || 0)) this.fire('gain_item', name);
        this.counts = counts;
    }

    /** Starts the goals of this trigger type that match value. Returns how many were queued. */
    fire(type, value = null) {
        const now = this.now();
        let n = 0;
        for (const g of this.goals(type)) {
            if (g.by && !this.d.agent.mayCommand(g.by)) continue; // blocked since they asked
            if (g.trigger.value && value && !matches(g.trigger.value, value)) continue;
            if (g.trigger.value && !value) continue;
            if (g.recurring && this.lastFired.has(g.id) && now - this.lastFired.get(g.id) < RECUR_MIN_MS) continue;
            const q = this.d.queue;
            if ([q.current, ...q.pending].some(t => t?.goalId === g.id)) continue;
            this.lastFired.set(g.id, now);
            g.fired = (g.fired || 0) + 1;
            if (!g.recurring) this.memory.endMemory(g.id, 'done'); else this.memory.save();
            console.log(`[triggers] ${type}${value ? ` (${value})` : ''}: starting goal #${g.id} "${g.text}"`);
            this.d.note?.(`started standing order #${g.id} (${type}): ${g.text}`);
            this.d.progress?.(`${type === 'idle' ? 'nothing else to do, so' : 'oh,'} doing what ${g.by || 'someone'} asked: ${g.text.slice(0, 80)}`);
            q.enqueue({ requester: g.by || 'someone', request: g.text, goalId: g.id }, type === 'idle' ? PRIORITY.IDLE : PRIORITY.TASK);
            n++;
            if (type === 'idle') break; // one idle goal at a time
        }
        return n;
    }
}

function matches(want, got) {
    const a = String(want).toLowerCase().replace(/^minecraft:/, ''), b = String(got).toLowerCase();
    return a === b || b.includes(a) || a.includes(b);
}
