// Priority task queue. One task runs at a time; lower priority number runs first, FIFO within a priority.
// clear() cancels the running task and drops the rest; pause()/resume() mark a preemption (come here, follow)
// so the running task waits and then retries its interrupted step.

export const PRIORITY = { INTERRUPT: 0, FAST: 1, TASK: 2, IDLE: 3 };

export class TaskQueue {
    constructor(runTask) {
        this.runTask = runTask; // async (task) => void
        this.pending = [];
        this.current = null;
        this.paused = false;
        this.pausedAt = 0;
        this._resumeWaiters = [];
        this._seq = 0;
    }

    /** opts.front: run before the other waiting tasks of the same priority. */
    enqueue(task, priority = PRIORITY.TASK, { front = false } = {}) {
        const id = ++this._seq;
        const t = { ...task, id, order: front ? -id : id, priority, cancelled: false, enqueuedAt: Date.now() };
        this.pending.push(t);
        this.pending.sort((a, b) => a.priority - b.priority || a.order - b.order);
        this._pump();
        return t;
    }

    get size() { return this.pending.length + (this.current ? 1 : 0); }

    /** Cancels the waiting tasks with these ids. Returns the ones removed. */
    drop(ids) {
        const set = new Set(ids);
        const gone = this.pending.filter(t => set.has(t.id));
        gone.forEach(t => { t.cancelled = true; });
        this.pending = this.pending.filter(t => !set.has(t.id));
        return gone;
    }

    /** Marks the running task cancelled (the caller stops its action); the queue moves on when it returns. */
    cancelCurrent() {
        if (this.current) this.current.cancelled = true;
        this.resume();
        return this.current;
    }

    /**
     * Gives up on the running task even if its code never returns (a hung await): marks it cancelled and lets
     * the next task start. If the old one finishes later, it no longer counts as current.
     */
    abandonCurrent() {
        const t = this.current;
        if (!t) return null;
        t.cancelled = true;
        this.current = null;
        this.resume();
        setImmediate(() => this._pump());
        return t;
    }

    clear() {
        for (const t of this.pending) t.cancelled = true;
        this.pending = [];
        if (this.current) this.current.cancelled = true;
        this.resume();
    }

    pause() {
        this.paused = true;
        this.pausedAt = Date.now();
    }

    resume() {
        this.paused = false;
        const w = this._resumeWaiters.splice(0);
        w.forEach(fn => fn());
    }

    /** Resolves when not paused (or the task is cancelled). */
    async waitUntilResumed(task, { timeoutMs = 10 * 60 * 1000 } = {}) {
        if (!this.paused) return;
        let timeout, poll;
        try {
            await Promise.race([
                new Promise(r => this._resumeWaiters.push(r)),
                new Promise(r => { timeout = setTimeout(r, timeoutMs); }),
                new Promise(r => { poll = setInterval(() => { if (task?.cancelled) r(); }, 250); }),
            ]);
        } finally {
            clearTimeout(timeout);
            clearInterval(poll);
        }
    }

    async _pump() {
        if (this.current || !this.pending.length) return;
        const task = this.pending.shift();
        this.current = task;
        task.startedAt = Date.now();
        try {
            if (!task.cancelled) await this.runTask(task);
        } catch (err) {
            console.error('[queue] task crashed:', err);
        } finally {
            if (this.current === task) this.current = null;
            setImmediate(() => this._pump());
        }
    }
}
