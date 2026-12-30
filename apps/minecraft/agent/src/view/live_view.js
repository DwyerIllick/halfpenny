// Feeds the drawing thread: the blocks around the companion as they load and change, and where it looks.
import { Worker } from 'worker_threads';
import { bodyOf } from './colors.js';

const EVERY_MS = 500, ACROSS = 4, UP = 3, PER_TURN = 24;

export class LiveView {
    constructor(bot, onFrame, { width = 480, height = 300 } = {}) {
        Object.assign(this, { bot, onFrame, width, height, worker: null, timer: null, known: new Set(), busy: false });
        this.changed = (_, block) => { const p = (block ?? _)?.position; if (p) this.known.delete(this.key(p.x >> 4, p.y >> 4, p.z >> 4)); };
        this.unloaded = (corner) => this.forget(corner.x >> 4, corner.z >> 4);
        this.moved = () => { this.known.clear(); this.worker?.postMessage({ clear: true }); };
    }

    key(x, y, z) { return `${x},${y},${z}`; }

    start() {
        if (this.worker) return;
        this.known.clear(); this.busy = false;
        const worker = this.worker = new Worker(new URL('./worker.js', import.meta.url), { workerData: { version: this.bot.version, width: this.width, height: this.height }, resourceLimits: { maxOldGenerationSizeMb: 384 } });
        worker.on('message', (frame) => { this.busy = false; if (this.worker === worker) this.onFrame(frame); });
        worker.on('error', (err) => { console.warn('[view] stopped:', err.message); if (this.worker === worker) this.stop(); });
        this.bot.on('blockUpdate', this.changed);
        this.bot.on('chunkColumnLoad', this.unloaded);
        this.bot.on('chunkColumnUnload', this.unloaded);
        this.bot._client.on('respawn', this.moved);
        this.timer = setInterval(() => { try { this.turn(); } catch (err) { console.warn('[view]', err.message); } }, EVERY_MS);
    }

    stop() {
        clearInterval(this.timer);
        for (const [name, fn] of [['blockUpdate', this.changed], ['chunkColumnLoad', this.unloaded], ['chunkColumnUnload', this.unloaded]]) this.bot.removeListener(name, fn);
        this.bot._client.removeListener('respawn', this.moved);
        this.worker?.terminate();
        this.worker = null;
    }

    forget(x, z) {
        for (const key of this.known) { const [a, , c] = key.split(','); if (+a === x && +c === z) this.known.delete(key); }
        this.worker?.postMessage({ drop: [x, z] });
    }

    turn() {
        const { bot } = this, at = bot.entity?.position;
        if (!at || this.busy || !this.worker) return;
        const cx = Math.floor(at.x) >> 4, cy = Math.floor(at.y) >> 4, cz = Math.floor(at.z) >> 4, wanted = [];
        for (let x = -ACROSS; x <= ACROSS; x++) for (let z = -ACROSS; z <= ACROSS; z++) for (let y = -UP; y <= UP; y++)
            if (!this.known.has(this.key(cx + x, cy + y, cz + z))) wanted.push([x * x + z * z + y * y, cx + x, cy + y, cz + z]);
        wanted.sort((a, b) => a[0] - b[0]);
        for (const [, x, y, z] of wanted.slice(0, PER_TURN)) this.sendSection(x, y, z);
        const bodies = [];
        for (const e of Object.values(bot.entities)) {
            if (e === bot.entity || !e.position || e.position.distanceTo(at) > 48 || bodies.length > 90) continue;
            const fx = -Math.sin(e.yaw ?? 0), fz = -Math.cos(e.yaw ?? 0);
            for (const [half, bottom, top, color, ahead] of bodyOf(e)) bodies.push({ x: e.position.x + fx * ahead, y: e.position.y, z: e.position.z + fz * ahead, half, bottom, top, color });
        }
        this.busy = true;
        this.worker.postMessage({ scene: { eye: { x: at.x, y: at.y + (bot.entity.eyeHeight ?? 1.62), z: at.z }, yaw: bot.entity.yaw, pitch: bot.entity.pitch, time: bot.time?.timeOfDay ?? 6000, dimension: String(bot.game?.dimension ?? 'overworld'), bodies } });
    }

    sendSection(x, y, z) {
        const column = this.bot.world.getColumn(x, z);
        if (!column) return;
        const states = new Uint16Array(4096), spot = { x: 0, y: 0, z: 0 };
        for (let i = 0; i < 4096; i++) {
            spot.x = i & 15; spot.z = (i >> 4) & 15; spot.y = y * 16 + (i >> 8);
            states[i] = column.getBlockStateId(spot);
        }
        this.known.add(this.key(x, y, z));
        this.worker.postMessage({ section: [x, y, z], states }, [states.buffer]);
    }
}
