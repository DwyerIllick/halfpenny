import type { Candle, Provider } from "./types.ts";

export class DataError extends Error {
  status: number;
  constructor(message: string, status = 0) { super(message); this.status = status; }
}

export const OFFLINE = (host: string) => `The prices couldn't be loaded, because ${host} can't be reached. Check your internet connection.`;

export async function getJson<T>(url: string, headers: Record<string, string> = {}, tries = 3): Promise<T> {
  for (let i = 1; ; i++) {
    let res: Response;
    try {
      res = await fetch(url, { headers, signal: AbortSignal.timeout(15_000) });
    } catch {
      if (i < tries) { await wait(300 * i); continue; }
      throw new DataError(OFFLINE(new URL(url).hostname));
    }
    if (res.ok) {
      try { return (await res.json()) as T; } catch {
        // The connection broke halfway, or a sign-in page of a public network answered instead of the source.
        if (i < tries) { await wait(300 * i); continue; }
        throw new DataError(`${new URL(url).hostname} sent something this app can't read. If you are on a public network, you may have to sign in to it first.`);
      }
    }
    if ((res.status === 429 || res.status >= 500) && i < tries) {
      await wait(Math.min(5000, Number(res.headers.get("retry-after")) * 1000 || 500 * 2 ** i));
      continue;
    }
    if (res.status === 429) throw new DataError(`${new URL(url).hostname} is getting too many requests from here. Wait a minute, then try again.`, 429);
    throw new DataError(`${new URL(url).hostname} answered with error ${res.status}.`, res.status);
  }
}
export const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Splits [from, to] into request-sized pieces and runs a few at a time. */
export async function chunked<T>(from: number, to: number, span: number, get: (a: number, b: number) => Promise<T[]>, parallel = 4): Promise<T[]> {
  const parts: [number, number][] = [];
  for (let a = from; a < to; a += span) parts.push([a, Math.min(a + span, to)]);
  const out: T[][] = [];
  for (let i = 0; i < parts.length; i += parallel) out.push(...(await Promise.all(parts.slice(i, i + parallel).map(([a, b]) => get(a, b)))));
  return out.flat();
}

export function tidy(c: Candle[], from: number, to: number): Candle[] {
  const m = new Map(c.filter((x) => x.t >= from && x.t <= to).map((x) => [x.t, x]));
  return [...m.values()].sort((a, b) => a.t - b.t);
}

/** Groups price snapshots into candles. Empty periods stay empty rather than being filled in. */
export function bucket(points: { t: number; p: number }[], step: number): Candle[] {
  const out: Candle[] = [];
  for (const { t, p } of [...points].sort((a, b) => a.t - b.t)) {
    const start = Math.floor(t / step) * step;
    const last = out.at(-1);
    if (last?.t === start) { last.h = Math.max(last.h, p); last.l = Math.min(last.l, p); last.c = p; }
    else out.push({ t: start, o: p, h: p, l: p, c: p, v: null });
  }
  return out;
}

/** The finest candle size that keeps the chart under `max` candles and that the source still has for those dates. */
export function pickStep(steps: Provider["steps"], from: number, to: number, now = Date.now() / 1000, max = 1500): number {
  const usable = steps.filter((s) => !s.maxAge || now - from <= s.maxAge);
  // A source without anything that reaches back that far still gets asked, in its coarsest size.
  const pool = usable.length ? usable : steps.slice(-1);
  return (pool.find((s) => (to - from) / s.step <= max) ?? pool.at(-1)!).step;
}
