// Minecraft chat messages are capped at 256 characters, and at 100 before version 1.11. Long replies are split on sentence, then word,
// boundaries into a few messages, sent with a delay so the server's spam filter doesn't kick the bot.

export const MAX_CHUNK = 240;
export const MAX_MESSAGES = 8;
/** The longest line this server takes, with some room. Longer ones get a player kicked. */
export const chunkFor = (protocol) => (protocol && protocol < 315 ? 95 : MAX_CHUNK);
export const SEND_GAP_MS = 700;

export function splitChat(text, { max = MAX_CHUNK, maxMessages = MAX_MESSAGES } = {}) {
    const clean = String(text ?? '').replace(/\s*\n+\s*/g, ' ').replace(/\s{2,}/g, ' ').trim();
    if (!clean) return [];
    if (clean.length <= max) return [clean];

    // sentences, then words for any sentence still too long
    // a sentence ends at a mark with a space after it: "26.4.1" is one word
    const sentences = clean.split(/(?<=[.!?]["')\]]*)\s+/);
    const pieces = [];
    for (let s of sentences) {
        s = s.trim();
        while (s.length > max) {
            let cut = s.lastIndexOf(' ', max);
            if (cut <= 0) cut = max;
            pieces.push(s.slice(0, cut).trim());
            s = s.slice(cut).trim();
        }
        if (s) pieces.push(s);
    }
    const chunks = [];
    for (const p of pieces) {
        const last = chunks[chunks.length - 1];
        if (last !== undefined && last.length + 1 + p.length <= max) chunks[chunks.length - 1] = last + ' ' + p;
        else chunks.push(p);
    }
    if (chunks.length > maxMessages) {
        const kept = chunks.slice(0, maxMessages);
        let lastChunk = kept[maxMessages - 1];
        if (lastChunk.length > max - 3) lastChunk = lastChunk.slice(0, lastChunk.lastIndexOf(' ', max - 3) > 0 ? lastChunk.lastIndexOf(' ', max - 3) : max - 3);
        kept[maxMessages - 1] = lastChunk.replace(/[\s.,;:!?]+$/, '') + '...';
        return kept;
    }
    return chunks;
}

/** Sends each chunk with sendFn, waiting between them. */
export async function sendSplit(text, sendFn, opts = {}) {
    const chunks = splitChat(text, opts);
    for (let i = 0; i < chunks.length; i++) {
        if (i > 0) await new Promise(r => setTimeout(r, opts.gapMs ?? SEND_GAP_MS));
        sendFn(chunks[i]);
    }
    return chunks;
}

export const CHAT_MIN_GAP_MS = 1100;
export const CHAT_MAX_PENDING = 14;

/**
 * Routes every bot.chat call (the companion's and Mindcraft's) through one queue: one message at a time, at least
 * CHAT_MIN_GAP_MS apart, the same text not twice within 2 s, and at most CHAT_MAX_PENDING waiting (the oldest
 * are dropped). Signed chat is a chain: messages sent on top of each other were a cause of
 * "chat_validation_failed" kicks, and bursts trip spam kicks. onSent(text) is called for each message sent.
 */
export function installChatQueue(bot, { onSent = null, gapMs = CHAT_MIN_GAP_MS, now = () => Date.now() } = {}) {
    if (!bot || bot._mindChatQueue) return bot?._mindChatQueue;
    const raw = bot.chat.bind(bot);
    const q = { pending: [], last: -Infinity, recent: new Map(), timer: null, raw };
    const pump = () => {
        q.timer = null;
        if (!q.pending.length) return;
        const wait = q.last + gapMs - now();
        if (wait > 0) { q.timer = setTimeout(pump, wait); return; }
        const text = q.pending.shift();
        q.last = now();
        try { raw(text); onSent?.(text); } catch (err) { console.warn('[chat] send failed:', err.message); }
        if (q.pending.length) q.timer = setTimeout(pump, gapMs);
    };
    bot.chat = (text) => {
        const t = String(text ?? '');
        if (!t.trim()) return;
        if (t.length > (bot.chat_limit ?? 256)) { for (const part of splitChat(t, { max: (bot.chat_limit ?? 256) - 5 })) bot.chat(part); return; }
        const seen = q.recent.get(t);
        if (seen !== undefined && now() - seen < 2000) return;
        q.recent.set(t, now());
        if (q.recent.size > 50) q.recent.delete(q.recent.keys().next().value);
        q.pending.push(t);
        while (q.pending.length > CHAT_MAX_PENDING) q.pending.shift();
        if (!q.timer) pump();
    };
    /** Somebody said stop, or something newer matters more: what is still waiting is not said any more. */
    q.hush = () => { q.pending = []; };
    bot.once('end', () => { if (q.timer) clearTimeout(q.timer); q.pending = []; });
    bot._mindChatQueue = q;
    return q;
}
