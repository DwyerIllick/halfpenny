// One record per task, handed to onFinish. Claude calls made while a task runs are attached to it.
import { AsyncLocalStorage } from 'async_hooks';

const storage = new AsyncLocalStorage();
export function logLLMCall(call) {
    const entry = { ts: new Date().toISOString(), ...call };
    const task = storage.getStore();
    if (task) task.llm_calls.push(entry);
}

/** A task record. Call finish() once; fields can be set on it meanwhile (plan, steps, intent ...). */
export class TaskRecord {
    constructor({ requester, request, intent = null }) {
        Object.assign(this, { ts: new Date().toISOString(), requester, request, intent,
            plan: null, steps: [], success: null, duration_ms: null, error: null, llm_calls: [] });
        this._started = Date.now();
        this._done = false;
    }
    /** Runs fn with this record as the current task, so LLM calls inside it are attached. */
    run(fn) { return storage.run(this, fn); }
    step(step) { this.steps.push(step); }
    finish(success, error = null) {
        if (this._done) return;
        this._done = true;
        this.success = success;
        this.error = error;
        this.duration_ms = Date.now() - this._started;
        const { _started, _done, ...entry } = this;
        try { TaskRecord.onFinish?.(entry); } catch { /* a listener's problem is not the task's */ }
    }
}
/** Set by the bot to keep a short history of finished tasks for its chat replies. */
TaskRecord.onFinish = null;

export function currentTask() { return storage.getStore() || null; }
