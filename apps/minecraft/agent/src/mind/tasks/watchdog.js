// Watches a running step for being stuck (position unchanged for 20 s, or repeated pathfinding failures) and
// for running past its timeout. Recovery ladder: re-path (re-run) -> dig out and re-run -> give up and report.
import * as skills from '../../body/library/skills.js';
import { Vec3 } from 'vec3';
import { Escaper } from './escape.js';

export const STUCK_WINDOW_MS = 20_000;
export const STUCK_MIN_MOVE = 1;
export const PATH_FAIL_LIMIT = 3;
export const PATH_FAIL_WINDOW_MS = 30_000;

/** Pure stuck test over a list of {t, x, y, z} samples and path failure times. Exported for tests. */
export function isStuck(samples, pathFails, now, { window = STUCK_WINDOW_MS, minMove = STUCK_MIN_MOVE } = {}) {
    const recentFails = pathFails.filter(t => now - t <= PATH_FAIL_WINDOW_MS).length;
    if (recentFails >= PATH_FAIL_LIMIT) return 'pathfinding failed repeatedly';
    if (!samples.length || now - samples[0].t < window) return null;
    const inWindow = samples.filter(s => now - s.t <= window);
    const first = samples.filter(s => now - s.t > window).pop() || inWindow[0];
    const maxMove = Math.max(0, ...inWindow.map(s => Math.hypot(s.x - first.x, s.y - first.y, s.z - first.z)));
    return maxMove < minMove ? `no movement for ${Math.round(window / 1000)}s` : null;
}

export class Watchdog {
    constructor(mind) {
        this.d = mind;
    }

    get bot() { return this.d.agent.bot; }

    /** Runs fn (one skill run) under watch. Returns fn's result, or a failure if it stays stuck. */
    async guard(task, step, fn) {
        const meta = this.d.library.get(step.skill)?.meta;
        const stationary = !!meta?.stationary;
        const timeoutMs = (meta?.timeout_s ?? 600) * 1000;
        for (let level = 0; ; level++) {
            let reason = null;
            const stop = this._monitor({ stationary, timeoutMs, onTrip: (why) => { reason = why; this.d.agent.requestInterrupt(); } });
            let res;
            try { res = await fn(); } finally { stop(); }
            if (!reason || task.cancelled) return res;
            console.log(`[watchdog] ${step.skill}: ${reason} (level ${level})`);
            if (reason.startsWith('timed out') || level >= 3) {
                return { ...res, ok: false, interrupted: false, error: `${reason} during ${step.skill}` };
            }
            if (level === 0) (this.d.progress ?? this.d.say).call(this.d, 'hmm, stuck. trying a different path');
            if (level >= 1) {
                const r = await this.digOut();
                (this.d.progress ?? this.d.say).call(this.d, r?.ok ? `got free (${r.kind}: ${r.how.replace(/([A-Z])/g, ' $1').toLowerCase()}), back to it` : 'still stuck, trying something else');
                this.d.note?.(`got stuck during ${step.skill} (${reason}); ${r?.ok ? `escaped by ${r.how}` : `escape failed (${r?.tried?.join(', ')})`}`);
            }
        }
    }

    _monitor({ stationary, timeoutMs, onTrip }) {
        const bot = this.bot;
        const samples = [];
        const pathFails = [];
        const started = Date.now();
        let tripped = false;
        const onPath = (r) => { if (r?.status === 'noPath' || r?.status === 'timeout') pathFails.push(Date.now()); };
        bot.on('path_update', onPath);
        const timer = setInterval(() => {
            if (tripped) return;
            const now = Date.now();
            const label = this.d.agent.actions.currentActionLabel || '';
            if (now - started > timeoutMs) { tripped = true; return onTrip(`timed out after ${Math.round(timeoutMs / 1000)}s`); }
            // a mode (self-defense, eating, unstuck) is in charge: that is not this step being stuck
            // and standing at an open furnace or chest is waiting for it, not being stuck
            if (!label.startsWith('action:') || stationary || bot.currentWindow) { samples.length = 0; return; }
            const p = bot.entity?.position;
            if (!p) return;
            samples.push({ t: now, x: p.x, y: p.y, z: p.z });
            while (samples.length && now - samples[0].t > STUCK_WINDOW_MS * 2) samples.shift();
            const why = isStuck(samples, pathFails, now);
            if (why) { tripped = true; onTrip(why); }
        }, 1000);
        return () => { clearInterval(timer); bot.removeListener('path_update', onPath); };
    }

    /** Gets free with the strategy that fits what's around (see escape.js). Returns {ok, how, kind, tried}. */
    async digOut() {
        let out = { ok: false, how: 'none', kind: 'unknown', tried: [] };
        await this.d.agent.actions.runAction('action:escape', async () => {
            out = await new Escaper(this.d).escape();
        }, { timeout: 2 });
        return out;
    }
}
