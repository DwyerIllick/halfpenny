import threads from 'worker_threads';
import { syncBuiltinESMExports } from 'module';

/**
 * From here on a new thread can only run a file of this program, with the same limits as the process itself. Node would
 * otherwise let a thread choose its own options, and so shed the limits on files that hold in the rest of the process.
 */
export function onlyOwnThreads(home) {
    const Original = threads.Worker;
    function Worker(file, { workerData, resourceLimits } = {}) {
        if (!(file instanceof URL) || !file.href.startsWith(home)) throw new Error('Only this program\'s own files can run in a thread.');
        return Reflect.construct(Original, [new URL(file.href), { workerData, resourceLimits }]);
    }
    Worker.prototype = Original.prototype;
    Object.defineProperty(Original.prototype, 'constructor', { value: Worker, writable: false, configurable: false });
    Object.defineProperty(threads, 'Worker', { value: Worker, writable: false, configurable: false, enumerable: true });
    syncBuiltinESMExports();
}
