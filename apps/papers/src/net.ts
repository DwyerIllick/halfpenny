import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import path from "node:path";

/** Says which program is asking, and nothing about the person using it. */
export const AGENT = "HalfpennyPapers/0.1";
export const hash = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 40);

/** Files on disk with a size limit. The ones used longest ago are deleted first. */
export class DiskCache {
  private readonly dir: string;
  private readonly max: number;
  private writes = 0;
  constructor(dir: string, maxBytes: number) { this.dir = dir; this.max = maxBytes; mkdirSync(dir, { recursive: true }); this.trim(); }
  private at(key: string) { return path.join(this.dir, hash(key)); }
  get(key: string, maxAgeMs = Infinity): Buffer | null {
    const f = this.at(key);
    try {
      // mtime is when it was fetched, atime is when it was last used.
      const s = statSync(f); if (Date.now() - s.mtimeMs > maxAgeMs) return null;
      const b = readFileSync(f); utimesSync(f, new Date(), s.mtime); return b;
    } catch { return null; }
  }
  set(key: string, value: string | Buffer) {
    const f = this.at(key);
    try { writeFileSync(`${f}.tmp`, value, { mode: 0o600 }); renameSync(`${f}.tmp`, f); } catch { return; /* a full disk only costs us the cache */ }
    if (++this.writes % 20 === 0) this.trim();
  }
  drop(key: string) { rmSync(this.at(key), { force: true }); }
  trim() {
    const files = readdirSync(this.dir).flatMap((n) => { try { const f = path.join(this.dir, n), s = statSync(f); return [{ f, size: s.size, used: Math.max(s.atimeMs, s.mtimeMs) }]; } catch { return []; } });
    let total = files.reduce((n, x) => n + x.size, 0);
    for (const x of files.sort((a, b) => a.used - b.used)) { if (total <= this.max) break; rmSync(x.f, { force: true }); total -= x.size; }
  }
}

/** A waiting line for one source: at least `gap` milliseconds between requests and, unless `overlap` is set, one at a time. */
export class Queue {
  private tail: Promise<unknown> = Promise.resolve();
  private last = 0;
  private readonly gap: number;
  private readonly overlap: boolean;
  constructor(gap: number, overlap = false) { this.gap = gap; this.overlap = overlap; }
  add<T>(f: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    const turn = this.tail.then(async () => {
      signal?.throwIfAborted();
      const wait = this.last + this.gap - Date.now(); if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      signal?.throwIfAborted();
      this.last = Date.now(); return { answer: f() }; // wrapped, so the line can move on before the answer arrives
    });
    const answer = turn.then((x) => x.answer);
    this.tail = (this.overlap ? turn.then((x) => { x.answer.catch(() => {}); }) : answer).catch(() => {});
    return answer;
  }
}

export const SPENT = "Free requests for today are used up";
export class SourceError extends Error { readonly status: number; constructor(status: number, message: string) { super(message); this.status = status; } }
export interface GetOptions { queue: Queue; signal?: AbortSignal; maxAgeMs?: number; maxBytes?: number; timeoutMs?: number; headers?: Record<string, string> }
const DAY = 86_400_000;

/** Fetches with a cache, a rate limit, a time limit and a size limit. `headers` never reach the cache or an error message. */
export class Fetcher {
  private readonly cache: DiskCache;
  private readonly fetch: typeof fetch;
  constructor(cache: DiskCache, f: typeof fetch = fetch) { this.cache = cache; this.fetch = f; }
  async bytes(url: string, o: GetOptions): Promise<Buffer> {
    const hit = this.cache.get(url, o.maxAgeMs ?? DAY); if (hit) return hit;
    for (let round = 0; ; round++) {
      const r = await o.queue.add(async (): Promise<{ body: Buffer } | { status: number; after: number; spent: boolean }> => {
        const res = await this.fetch(url, { headers: { ...o.headers, "User-Agent": AGENT }, signal: AbortSignal.any([AbortSignal.timeout(o.timeoutMs ?? 12_000), ...(o.signal ? [o.signal] : [])]) });
        if (!res.ok) { await res.body?.cancel(); return { status: res.status, after: Number(res.headers.get("retry-after")) || 1, spent: res.headers.get("x-ratelimit-remaining") === "0" }; }
        const chunks: Uint8Array[] = []; let size = 0;
        for await (const c of res.body as unknown as AsyncIterable<Uint8Array>) { size += c.length; if (size > (o.maxBytes ?? 12e6)) throw new SourceError(0, "That file is too large."); chunks.push(c); }
        return { body: Buffer.concat(chunks) };
      }, o.signal);
      if ("body" in r) { this.cache.set(url, r.body); return r.body; }
      if ([429, 502, 503].includes(r.status) && round === 0 && r.after <= 4 && !r.spent) { await new Promise((x) => setTimeout(x, r.after * 1000)); continue; }
      throw new SourceError(r.status, r.status === 429 ? (r.spent ? SPENT : "Asked too often") : `Answered with error ${r.status}`);
    }
  }
  drop(url: string) { this.cache.drop(url); }
  async text(url: string, o: GetOptions) { return (await this.bytes(url, o)).toString("utf8"); }
  /** An answer that isn't JSON, such as an error page sent as a success, is not kept, so the next try asks again. */
  async json(url: string, o: GetOptions): Promise<any> { try { return JSON.parse(await this.text(url, o)); } catch (e) { if (e instanceof SyntaxError) { this.cache.drop(url); throw new SourceError(0, "The answer couldn't be read"); } throw e; } }
}
