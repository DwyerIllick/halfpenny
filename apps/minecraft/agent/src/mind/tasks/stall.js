// Notices a task that has gone quiet: nothing running, no model call in flight, the bot not moving, and no
// "come here"/"follow" in charge. After STALL_WARN_MS it logs it; after STALL_ACT_MS it starts the task over
// from the current state, and if the same task stalls again it gives up on it and says so.
import { getCommand } from '../../body/commands/index.js';
import { PRIORITY } from './queue.js';

export const STALL_WARN_MS = 30_000;
export const STALL_ACT_MS = 60_000;
const TICK_MS = 5_000;

export class StallMonitor {
    constructor(mind, { now = () => Date.now() } = {}) {
        this.d = mind;
        this.now = now;
        this.taskId = null;
        this.lastActive = 0;
        this.lastPos = null;
        this.warned = false;
    }

    start() {
        this.timer = setInterval(() => { try { this.tick(); } catch (err) { console.warn('[stall] check failed:', err.message); } }, TICK_MS);
        this.timer.unref?.();
        return this;
    }

    stop() { clearInterval(this.timer); }

    /** True when something is legitimately happening for the current task. */
    busy() {
        const d = this.d;
        if (d.queue?.paused) return true;
        if ([...(d.waiting?.values() ?? [])].some((w) => w.resolve)) return true; // waiting for a player's answer
        if ((d.router?.inflight || 0) > 0) return true;
        try { if (!d.agent.isIdle()) return true; } catch { return true; }
        return false;
    }

    moved() {
        const p = this.d.agent.bot?.entity?.position;
        if (!p) return false;
        const last = this.lastPos;
        this.lastPos = { x: p.x, y: p.y, z: p.z };
        return !!last && Math.hypot(p.x - last.x, p.y - last.y, p.z - last.z) > 0.5;
    }

    tick() {
        const q = this.d.queue;
        const task = q?.current;
        const now = this.now();
        if (!task || task.cancelled) { this.taskId = null; return; }
        if (task.id !== this.taskId) { this.taskId = task.id; this.lastActive = now; this.warned = false; }
        if (this.moved() | this.busy()) { this.lastActive = now; this.warned = false; return; }
        const idle = now - this.lastActive;
        const where = this.d.currentTask?.step || 'between steps';
        if (idle >= STALL_WARN_MS && !this.warned) {
            this.warned = true;
            console.log(`[stall] "${task.request}" idle ${Math.round(idle / 1000)}s at ${where}`);
            this.d.note(`stood still for ${Math.round(idle / 1000)}s on "${task.request}" at ${where} with nothing running`);
        }
        if (idle >= STALL_ACT_MS) this.recover(task, where);
    }

    recover(task, where) {
        const d = this.d;
        const q = d.queue;
        q.abandonCurrent();
        d.currentTask = null;
        getCommand('!stop').perform(d.agent).catch(() => {});
        this.taskId = null;
        if (!task._stallRetried) {
            console.log(`[stall] restarting "${task.request}" (stuck at ${where})`);
            d.note(`froze on "${task.request}" at ${where}; starting it over from here`);
            d.say('oops, froze up for a sec. picking that back up');
            q.enqueue({ requester: task.requester, request: task.request, _stallRetried: true }, PRIORITY.TASK, { front: true });
        } else {
            console.log(`[stall] giving up on "${task.request}" (stuck again at ${where})`);
            d.note(`froze again on "${task.request}" at ${where}; gave up on it`);
            d.say(`i keep freezing on "${task.request.slice(0, 60)}", skipping it. something's off on my end`);
        }
    }
}
