import { DAY, HOUR, MIN, type Instrument, type Provider } from "../types.ts";
import { bucket, chunked, getJson, pickStep, tidy } from "../util.ts";

interface GammaMarket { question: string; clobTokenIds?: string; outcomes?: string; groupItemTitle?: string; closed?: boolean; volumeNum?: number }
interface GammaEvent { title: string; markets?: GammaMarket[] }
interface Page { data: { timestamp: number; price: number }[]; pagination?: { next_cursor?: string | null } }

export function toInstruments(events: GammaEvent[]): Instrument[] {
  return events.flatMap((e) => [...(e.markets ?? [])].sort((a, b) => (b.volumeNum ?? 0) - (a.volumeNum ?? 0)).flatMap((m): Instrument[] => {
    try {
      const id = (JSON.parse(m.clobTokenIds ?? "[]") as string[])[0];
      const outcome = (JSON.parse(m.outcomes ?? "[]") as string[])[0] ?? "Yes";
      return id ? [{ tab: "polymarket", id, name: m.question, symbol: outcome, unit: "probability", note: e.title }] : [];
    } catch { return []; }
  }));
}

/** When a market opened and closed. "All" would otherwise ask for years of prices, two weeks at a time, before the market existed. */
const lives = new Map<string, Promise<{ from: number; to: number }>>();
const life = (id: string) => {
  let l = lives.get(id);
  if (!l) {
    const one = async (closed: string) => (await getJson<any[]>(`https://gamma-api.polymarket.com/markets?clob_token_ids=${encodeURIComponent(id)}${closed}`, {}, 1))[0], time = (x: unknown) => { const t = Date.parse(String(x ?? "").replace(/^(\S+) (\S+?)\+00$/, "$1T$2Z")) / 1000; return Number.isFinite(t) ? t : null; };
    l = (async () => { const m = (await one("")) ?? (await one("&closed=true")), from = [time(m?.startDate), time(m?.createdAt)].filter((x) => x !== null); return { from: from.length ? Math.min(...from) - DAY : 0, to: (m?.closed && time(m.closedTime)) || Infinity }; })();
    lives.set(id, l); l.catch(() => lives.delete(id)); if (lives.size > 300) lives.delete(lives.keys().next().value!);
  }
  return l;
};
const OPENED = Date.UTC(2020, 5, 1) / 1000; // no market is older than Polymarket itself

export const polymarket: Provider = {
  tab: "polymarket", years: 7, owns: () => true,
  steps: [{ step: MIN, maxAge: 7 * DAY }, { step: 5 * MIN, maxAge: 60 * DAY }, { step: 30 * MIN, maxAge: 90 * DAY }, { step: 3 * HOUR }, { step: 12 * HOUR }, { step: DAY }],
  async search(q) {
    const base = "https://gamma-api.polymarket.com";
    const events = q.trim()
      ? (await getJson<{ events?: GammaEvent[] }>(`${base}/public-search?q=${encodeURIComponent(q)}&limit_per_type=10`)).events ?? []
      : await getJson<GammaEvent[]>(`${base}/events?limit=20&closed=false&order=volume24hr&ascending=false`);
    return toInstruments(events).slice(0, 50);
  },
  async candles(instrument, from, to, step) {
    const points: { t: number; p: number }[] = [];
    // The service gives one price per period, so ask for shorter periods and build the candles from those.
    const fine = Math.min(step, pickStep(polymarket.steps, from, to, Date.now() / 1000, 12_000));
    const { from: born, to: died } = await life(instrument.id).catch(() => ({ from: 0, to: Infinity })), start = Math.max(from, born, OPENED), stop = Math.min(to, died + step);
    // The service rejects explicit windows over 15 days.
    await chunked(Math.floor(start), stop, 14 * DAY, async (a, b) => {
      let cursor: string | null | undefined;
      do {
        const u = new URL("https://data-api.polymarket.com/v2/prices-history");
        u.search = new URLSearchParams({ token_id: instrument.id, start: String(a), end: String(Math.floor(b)), bucket_seconds: String(fine), ...(cursor ? { cursor } : {}) }).toString();
        const page = await getJson<Page>(u.href);
        for (const d of page.data) points.push({ t: d.timestamp, p: d.price });
        cursor = page.pagination?.next_cursor;
      } while (cursor);
      return [];
    });
    return { instrument, step, quality: "sampled", candles: tidy(bucket(points, step), from - step, to), source: { name: "Polymarket", url: "https://polymarket.com" } };
  },
};
