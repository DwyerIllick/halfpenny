// Stands in for Tiingo in tests, in the format of its documentation (tiingo.com/documentation: End-of-Day, 24x5 Consolidated, Search).
// Every price is made up. Token "good" works, "used-up" is over its hourly limit, and anything else is refused.
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { inNewYork, lastSession, session, tradingDay } from "../src/newyork.ts";

const NAMES: [string, string, string, string][] = [["AAPL", "Apple Inc", "Stock", "US"], ["NVDA", "NVIDIA Corp", "Stock", "US"], ["BRK-B", "Berkshire Hathaway Inc - Class B", "Stock", "US"], ["SPG-P-J", "Simon Property Group 8 3/8% Series J", "Stock", "US"], ["GLD", "SPDR Gold Shares", "ETF", "US"], ["NVAX", "Novavax Inc", "Stock", "US"], ["NVD", "GraniteShares 2x Short NVDA Daily ETF", "ETF", "US"], ["NVDAX", "Some Mutual Fund", "Mutual Fund", "US"], ["600000", "Shanghai Something", "Stock", "CN"], ["RIVN", "Rivian Automotive Inc", "Stock", "US"]];
const SPLITS: Record<string, [string, number][]> = { NVDA: [["2021-07-20", 4], ["2024-06-10", 10]], AAPL: [["2020-08-31", 4]] }, START: Record<string, string> = { RIVN: "2021-11-10", NVDA: "1999-01-22", AAPL: "1980-12-12" };
const DAY = 86400, iso = (t: number) => new Date(t * 1000).toISOString(), noise = (n: number) => { const x = Math.sin(n * 12.9898) * 43758.5453; return x - Math.floor(x) - 0.5; }, r2 = (x: number) => Math.round(x * 100) / 100;

export interface StandIn { url: string; asked: string[]; close(): void; /** Behave differently from now on. */ mode: { limit?: string; down?: boolean; html?: boolean; rawIntraday?: boolean; shortFrom?: string; hold?: number }; now: number | null }
export async function standIn(port = 0): Promise<StandIn> {
  const known = new Map<string, any[]>(), me: StandIn = { url: "", asked: [], mode: {}, now: null, close: () => server.close() }, clock = () => me.now ?? Date.now() / 1000;
  /** Raw prices as they were on the day, before any later split. */
  const daily = (k: string) => {
    const s = lastSession(clock()), end = clock() > s.close + 5400 ? s.date : lastSession(s.open - 1).date, key = `${k}|${end}`; let l = known.get(key); if (l) return l;
    l = []; const seed = [...k].reduce((a, c) => a + c.charCodeAt(0), 0); let p = 20 + (seed % 40), i = 0; const splits = new Map(SPLITS[k] ?? []);
    for (let t = Date.parse(`${START[k] ?? "2005-01-03"}T00:00:00Z`) / 1000; iso(t).slice(0, 10) <= end; t += DAY) {
      const d = iso(t).slice(0, 10); if (!tradingDay(d)) continue; i++;
      const split = splits.get(d) ?? 1; p /= split; const o = p * (1 + noise(seed + i) * 0.012), c = d === "2025-01-27" && k === "NVDA" ? p * 0.83 : p * (1 + noise(seed * 7 + i) * 0.035 + 0.0006); p = c;
      l.push({ date: `${d}T00:00:00.000Z`, close: r2(c), high: r2(Math.max(o, c) * 1.006), low: r2(Math.min(o, c) * 0.994), open: r2(o), volume: 3e7 + Math.round(noise(i) * 1e7), adjClose: r2(c), adjHigh: 0, adjLow: 0, adjOpen: 0, adjVolume: 0, divCash: i % 63 ? 0 : 0.24, splitFactor: split });
    }
    known.set(key, l); return l;
  };
  const later = (k: string, d: string) => (me.mode.rawIntraday ? 1 : (SPLITS[k] ?? []).filter(([x]) => x > d).reduce((a, [, f]) => a * f, 1));
  const server = createServer((req, res) => {
    const u = new URL(req.url!, "http://x"), send = (code: number, x: unknown) => { setTimeout(() => res.writeHead(code, { "content-type": "application/json" }).end(typeof x === "string" ? x : JSON.stringify(x)), me.mode.hold ?? 0); }; me.asked.push(req.url!);
    if (me.mode.down) return void req.socket.destroy(); if (me.mode.html) return send(200, "<html>Sign in to the airport network</html>");
    const token = req.headers.authorization;
    if (token === "Token used-up" || me.mode.limit) return send(429, { detail: me.mode.limit ?? "Error: You have run over your hourly request allocation. Then please upgrade at https://api.tiingo.com/pricing to have your limits increased." });
    if (token !== "Token good") return send(401, { detail: "Invalid token." });
    if (u.pathname === "/tiingo/utilities/search") { const q = (u.searchParams.get("query") ?? "").toLowerCase(); return send(200, NAMES.filter(([t, n]) => t.toLowerCase().startsWith(q) || n.toLowerCase().includes(q)).map(([ticker, name, assetType, countryCode], i) => ({ ticker, assetType, countryCode, isActive: true, name, openFIGI: null, permaTicker: `US00000000000${i}` }))); }
    const m = /^\/tiingo\/(daily|equity\/intraday)\/([^/]+)(\/prices)?$/.exec(u.pathname), k = decodeURIComponent(m?.[2] ?? "").toUpperCase(); if (!m || !NAMES.some(([t]) => t === k)) return send(404, { detail: `Error: Ticker '${k}' not found` });
    const a = u.searchParams.get("startDate") ?? "1900-01-01", b = u.searchParams.get("endDate") ?? "2999-01-01";
    if (m[1] === "daily") { if (!m[3]) return send(200, { ticker: k, name: "x", exchangeCode: "NASDAQ", startDate: "1980-12-12", endDate: "2026-12-30", description: "x" }); return send(200, daily(k).filter((x) => x.date.slice(0, 10) >= a && x.date.slice(0, 10) <= b)); }
    if (!m[3]) { const s = lastSession(clock()), p = daily(k).at(-1)!.close; return send(200, [{ ticker: k, timestamp: iso(Math.min(clock(), s.close)), tngoLast: r2(p * 1.01), lqRefPrice: p, prevClose: p, prevDate: "x", open: p, high: r2(p * 1.012), low: r2(p * 0.995), volume: 0 }]); }
    const n = /^(\d+)(min|hour)$/.exec(u.searchParams.get("resampleFreq") ?? "5min")!, step = Number(n[1]) * (n[2] === "hour" ? 3600 : 60), out: any[] = [], today = lastSession(clock());
    const days = daily(k).map((x) => ({ d: x.date.slice(0, 10), o: x.open, c: x.close })); if (days.at(-1)!.d < today.date) days.push({ d: today.date, o: days.at(-1)!.c, c: r2(days.at(-1)!.c * 1.01) });
    for (const { d, o, c } of days) {
      if (d < a || d > b || d < (me.mode.shortFrom ?? "2017-01-01")) continue; const s = session(d), f = later(k, d), count = Math.ceil((s.close - s.open) / step);
      let was = o; for (let i = 0; i < count; i++) { const t = s.open + i * step; if (t > clock()) break; const now = i === count - 1 ? c : o + ((c - o) * (i + 1)) / count + o * noise(t / 60) * 0.002; out.push({ date: iso(t), open: was / f, high: (Math.max(was, now) * 1.0005) / f, low: (Math.min(was, now) * 0.9995) / f, close: now / f, volume: 1e5 * f }); was = now; }
    }
    send(200, out);
  });
  await new Promise<void>((ok) => server.listen(port, "127.0.0.1", ok)); me.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`; return me;
}
