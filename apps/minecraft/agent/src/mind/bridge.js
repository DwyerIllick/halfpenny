// The only way out of this process besides the game connection: messages to the app that started it. The app
// holds the accounts. It answers questions with Claude and signs in to Minecraft, and this side never sees a
// token for either.
import { createHash } from 'crypto';

const waiting = new Map();
let last = 0;
let send = (message) => { if (process.connected) process.send(message, () => {}); };

/** Tests put their own app at the other end. */
export function useBridge(fn) { send = fn; }

export function tell(type, data = {}) { send({ type, ...data }); }

/** Asks the app for something and waits for its answer. */
export function ask(type, data = {}, { timeoutMs = 60_000, signal } = {}) {
    const id = ++last;
    return new Promise((resolve, reject) => {
        const settle = (fn) => (value) => { clearTimeout(timer); waiting.delete(id); signal?.removeEventListener('abort', stop); fn(value); };
        const stop = () => { tell('cancel', { id }); settle(reject)(new Error('stopped')); };
        const timer = setTimeout(() => { tell('cancel', { id }); settle(reject)(new Error('timed out')); }, timeoutMs);
        waiting.set(id, { resolve: settle(resolve), reject: settle(reject) });
        if (signal?.aborted) return stop();
        signal?.addEventListener('abort', stop);
        send({ type, id, ...data });
    });
}

/** Called with every answer the app sends back. */
export function answered({ id, ok, value, error }) {
    const entry = waiting.get(id);
    if (!entry) return;
    if (ok) entry.resolve(value);
    else entry.reject(Object.assign(new Error(error?.message || 'The app could not do that.'), error));
}

/** Minecraft's own way of writing a hash: the bytes read as one signed number, in hexadecimal. */
export function serverHash({ serverId, sharedSecret, publicKey }) {
    const digest = createHash('sha1').update(serverId, 'latin1').update(sharedSecret).update(publicKey).digest();
    return BigInt.asIntN(160, BigInt(`0x${digest.toString('hex')}`)).toString(16);
}

export function joinThroughApp(hello) { return ask('join', { hash: serverHash(hello) }, { timeoutMs: 20_000 }); }
