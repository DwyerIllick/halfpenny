// US stocks and funds from Tiingo, with each reader's own free key.
// Tiingo invites this: "If you are a developer and are building software for your audience that requires users to submit their own Tiingo
// API token in order to use your software, and your software is not distributing our data, you do not need to contact us regarding licensing."
// (https://www.tiingo.com/documentation/general/overview, 1.1.6). Its terms (https://www.tiingo.com/tos) add two conditions for a free account.
// 1.6(a): nothing may be written to disk, so everything here lives in memory. 1.7(b): an AI may read the prices only when it doesn't learn
// from them, so the app asks before it passes any on. Tiingo must be named as the source.
import { COMMODITY_FUNDS } from "../funds.ts";
import { fit, WELL_KNOWN } from "../known.ts";
import { inNewYork, lastSession, newYorkDate } from "../newyork.ts";
import { DAY, HOUR, MIN, WEEK, type Candle, type Instrument, type Provider, type Series, type Tab } from "../types.ts";
import { DataError, OFFLINE, tidy, wait } from "../util.ts";

/** How each candle size is asked for, and how many days fit in one request. */
const FRAMES: Record<number, { name: string; days: number }> = { [MIN]: { name: "1min", days: 7 }, [5 * MIN]: { name: "5min", days: 28 }, [15 * MIN]: { name: "15min", days: 84 }, [HOUR]: { name: "1hour", days: 364 } };
const RECENT_YEARS = 3, STOCKS_KEPT = 12, SHORT_KEPT = 40;

interface Day { date: string; o: number; h: number; l: number; c: number; v: number; split: number }
interface Daily { at: number; all: boolean; days: Day[]; candles: Candle[] }
interface Short { candles: Map<number, Candle>; pieces: Map<number, number> }

const good = (...n: unknown[]) => n.every((x) => typeof x === "number" && Number.isFinite(x) && x > 0);
const count = (x: unknown) => (typeof x === "number" && Number.isFinite(x) && x >= 0 ? x : null);
/** Tiingo writes BRK-B where most people write BRK.B. */
export const forTiingo = (id: string) => id.toUpperCase().replace(/[./]/g, "-");
const fromTiingo = (s: string) => s.toUpperCase().replace(/^([A-Z]{1,5})-([A-Z])$/, "$1.$2");
const isoDay = (t: number) => new Date(t * 1000).toISOString().slice(0, 10);

/** Turns raw days into candles in today's shares: a price from before a 10-for-1 split is divided by 10. Dividends are left alone, so prices match what was in the news. */
export function adjusted(days: Day[]): Candle[] {
  const out: Candle[] = new Array(days.length); let f = 1;
  for (let i = days.length - 1; i >= 0; i--) { const d = days[i]!; out[i] = { t: inNewYork(d.date), o: d.o / f, h: d.h / f, l: d.l / f, c: d.c / f, v: d.v * f }; f *= d.split; }
  return out;
}
/** Weeks begin on Monday in New York, whether or not that was a trading day. */
export function weekly(days: Candle[]): Candle[] {
  const out: Candle[] = [];
  for (const c of days) {
    const date = newYorkDate(c.t), back = (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7, t = inNewYork(isoDay(Date.parse(`${date}T00:00:00Z`) / 1000 - back * DAY)), w = out.at(-1);
    if (w?.t === t) { w.h = Math.max(w.h, c.h); w.l = Math.min(w.l, c.l); w.c = c.c; w.v = w.v === null || c.v === null ? w.v : w.v + c.v; } else out.push({ ...c, t });
  }
  return out;
}

export interface TiingoOptions { /** For tests. */ base?: string; now?: () => number; patience?: number }
export interface Tiingo { stocks: Provider; funds: Provider; /** Throws when the key doesn't work. */ check(): Promise<void>; /** Forgets every price. */ forget(): void }

export function tiingo(key: string, { base = "https://api.tiingo.com", now = () => Date.now() / 1000, patience = 20_000 }: TiingoOptions = {}): Tiingo {
  const daily = new Map<string, Daily>(), short = new Map<string, Short>(), today = new Map<string, { at: number; candle: Candle | null }>(), found = new Map<string, Instrument[]>(), asking = new Map<string, Promise<unknown>>();
  let spent: { until: number; message: string } | null = null, running = 0; const line: (() => void)[] = [];

  /** One request. A free account gets about 50 an hour, so nothing is asked twice at once and a refusal is never answered with another try. */
  async function get(path: string, params: Record<string, string> = {}): Promise<any> {
    if (spent && now() < spent.until) throw new DataError(spent.message, 429);
    spent = null;
    const url = `${base}${path}${Object.keys(params).length ? `?${new URLSearchParams(params)}` : ""}`, same = asking.get(url); if (same) return same;
    const work = (async () => {
      if (running >= 3) await new Promise<void>((go) => line.push(go)); else running++;
      try { return await ask(url); } finally { const next = line.shift(); if (next) next(); else running--; }
    })();
    asking.set(url, work); const over = () => asking.delete(url); work.then(over, over); return work;
  }
  async function ask(url: string): Promise<any> {
    let res: Response | null = null, text = "";
    for (let i = 1; ; i++) {
      try { res = await fetch(url, { headers: { Authorization: `Token ${key}`, Accept: "application/json" }, signal: AbortSignal.timeout(patience) }); text = await res.text(); } catch { if (i < 2) { await wait(400); continue; } throw new DataError(OFFLINE("api.tiingo.com")); }
      if (res.status >= 500 && i < 2) { await wait(700); continue; }
      break;
    }
    let data: any; try { data = JSON.parse(text); } catch { data = undefined; }
    const said = typeof data?.detail === "string" ? data.detail : data === undefined ? text.slice(0, 500) : "";
    // The limits are described in words, and not always with the matching number.
    if (res.status === 429 || /run over your|exceeded your|rate limit|too many requests|request allocation/i.test(said)) throw limit(said);
    if (res.status === 401 || res.status === 403 || /invalid token|authentication credentials/i.test(said)) throw new DataError(/permission|entitle|upgrade|plan/i.test(said) ? "Tiingo's free plan doesn't include these prices." : "Tiingo didn't accept your key. Copy it again from your Tiingo account and add it in Settings.", res.status);
    if (res.status === 404) throw new DataError("Tiingo doesn't have this one.", 404);
    if (!res.ok) throw new DataError(`Tiingo answered with error ${res.status}. Try again in a few minutes.`, res.status);
    if (data === undefined) throw new DataError("Tiingo sent something this app can't read. If you are on a public network, you may have to sign in to it first.");
    return data;
  }
  function limit(said: string): DataError {
    const t = now(), day = /\bda(?:y|ily)\b/i.test(said), month = /\bmonth|\bbandwidth|symbol/i.test(said);
    // The day starts again at midnight in New York. The hour's end isn't announced, so the app tries again after ten minutes.
    const until = month ? t + HOUR : day ? Math.min(inNewYork(isoDay(Date.parse(`${newYorkDate(t)}T00:00:00Z`) / 1000 + DAY)), t + HOUR) : t + 10 * MIN;
    const message = month ? "Your free Tiingo account has used up what it may load this month. It starts again on the first of the month. Stocks you already opened still work until you close the app."
      : day ? "Your free Tiingo account has used up its requests for today. They start again at midnight in New York. Stocks you already opened still work until you close the app."
      : "Your free Tiingo account may load about 50 things an hour, and that is used up for now. Try again a little later. Stocks you already opened still work until you close the app.";
    spent = { until, message }; return new DataError(message, 429);
  }
  const keep = <V>(m: Map<string, V>, k: string, v: V, most: number) => { m.delete(k); m.set(k, v); if (m.size > most) m.delete(m.keys().next().value!); };

  // ---------- days ----------
  /** New daily prices arrive about an hour and a half after the close. */
  const missing = (d: Daily, t: number) => { let s = lastSession(t); if (t < s.close + 90 * MIN) s = lastSession(s.open - 1); return (d.days.at(-1)?.date ?? "") < s.date; };
  const fresh = (d: Daily, t: number) => t - d.at < 15 * MIN || (t - d.at < 6 * HOUR && !missing(d, t));
  async function days(id: string, from: number): Promise<Daily> {
    const t = now(), all = from < t - RECENT_YEARS * 365 * DAY, have = daily.get(id);
    if (have && (have.all || !all) && fresh(have, t)) { keep(daily, id, have, STOCKS_KEPT); return have; }
    let rows: any;
    try { rows = await get(`/tiingo/daily/${encodeURIComponent(forTiingo(id))}/prices`, { startDate: all || have?.all ? "1960-01-01" : isoDay(t - RECENT_YEARS * 365 * DAY - 7 * DAY), endDate: isoDay(t + DAY), format: "json", resampleFreq: "daily" }); }
    catch (e) {
      // Prices from a moment ago are better than none.
      if (have && (have.all || !all) && !(e instanceof DataError && (e.status === 401 || e.status === 403))) return have;
      if (e instanceof DataError && e.status === 404) throw new DataError(`Tiingo has no prices for ${id}. It covers US companies and funds that are traded on an exchange.`, 404);
      throw e;
    }
    const list = (Array.isArray(rows) ? rows : []).filter((r: any) => typeof r?.date === "string" && good(r.open, r.high, r.low, r.close)).map((r: any): Day => ({ date: r.date.slice(0, 10), o: r.open, h: r.high, l: r.low, c: r.close, v: count(r.volume) ?? 0, split: good(r.splitFactor) ? r.splitFactor : 1 })).sort((a, b) => (a.date < b.date ? -1 : 1));
    const d: Daily = { at: t, all: all || !!have?.all, days: list, candles: adjusted(list) };
    keep(daily, id, d, STOCKS_KEPT); return d;
  }
  /** Today's candle so far, until the official one arrives in the evening. Null when there is none, and nothing goes wrong without it. */
  async function soFar(id: string, d: Daily): Promise<Candle | null> {
    const t = now(), s = lastSession(t), last = d.days.at(-1); if (!last || last.date >= s.date) return null;
    const have = today.get(id); if (have && (t - have.at < 2 * MIN || (have.at > s.close + 20 * MIN && t - have.at < 2 * HOUR))) return have.candle;
    let candle: Candle | null = null;
    try {
      const r = await get(`/tiingo/equity/intraday/${encodeURIComponent(forTiingo(id))}`), x = Array.isArray(r) ? r[0] : r;
      // A split today would make yesterday's official price look like a crash, so a price that doesn't join on is left out.
      if (x && good(x.open, x.high, x.low, x.tngoLast) && newYorkDate(Date.parse(x.timestamp) / 1000) === s.date && (!good(x.prevClose) || Math.abs(last.c / x.prevClose - 1) < 0.15)) candle = { t: inNewYork(s.date), o: x.open, h: Math.max(x.high, x.tngoLast), l: Math.min(x.low, x.tngoLast), c: x.tngoLast, v: null };
    } catch (e) { if (e instanceof DataError && e.status === 429) return have?.candle ?? null; }
    keep(today, id, { at: t, candle }, 60); return candle;
  }

  // ---------- shorter candles ----------
  async function minutes(id: string, step: number, from: number, to: number): Promise<Candle[]> {
    const { name, days: span } = FRAMES[step]!, size = span * DAY, k = `${id}|${step}`, t = now(), s: Short = short.get(k) ?? { candles: new Map(), pieces: new Map() }; keep(short, k, s, SHORT_KEPT);
    const recent = lastSession(t), whole = `/tiingo/equity/intraday/${encodeURIComponent(forTiingo(id))}/prices`;
    const load = async (a: number, b: number) => {
      // The end date counts in full, so the piece that follows starts a day later.
      const rows = await get(whole, { startDate: isoDay(a), endDate: isoDay(b - 1), resampleFreq: name, afterHours: "false", forceFill: "false", columns: "open,high,low,close,volume" });
      const list = (Array.isArray(rows) ? rows : []).filter((r: any) => good(r?.open, r?.high, r?.low, r?.close) && Number.isFinite(Date.parse(r.date))).map((r: any): Candle => ({ t: Date.parse(r.date) / 1000, o: r.open, h: r.high, l: r.low, c: r.close, v: count(r.volume) })).sort((x, y) => x.t - y.t);
      return list;
    };
    const wanted: number[] = []; for (let a = Math.floor(from / size) * size; a < Math.min(to, t); a += size) wanted.push(a);
    await Promise.all(wanted.map(async (a) => {
      const at = s.pieces.get(a), end = a + size, done = end < recent.open ? true : at !== undefined && (t - at < Math.max(2 * MIN, step) || at > recent.close + 20 * MIN);
      if (at !== undefined && done) return;
      let list = await load(a, end);
      const factors = list.length ? await days(id, a).then((d) => fitting(d, list), () => null) : null;
      // A long answer can be cut off at its start. Ask once more for what is missing.
      const first = list[0];
      if (first && first.t > a + 5 * DAY && daily.get(id)?.candles.some((c) => c.t >= a + DAY && c.t < first.t - DAY)) list = [...(await load(a, Math.floor(first.t / DAY) * DAY).catch(() => [])), ...list];
      for (const c of list) { const f = factors?.(c.t) ?? 1; s.candles.set(c.t, f === 1 ? c : { t: c.t, o: c.o / f, h: c.h / f, l: c.l / f, c: c.c / f, v: c.v === null ? null : c.v * f }); }
      s.pieces.set(a, t);
    }));
    return [...s.candles.values()].filter((c) => c.t >= from - step && c.t <= to);
  }
  /** The documentation doesn't say whether short candles are already in today's shares. Comparing them with the official close of the day tells. */
  function fitting(d: Daily, list: Candle[]): ((t: number) => number) | null {
    if (!d.days.some((x) => x.split !== 1)) return null;
    const close = new Map<string, number>(); for (const c of list) close.set(newYorkDate(c.t), c.c);
    const by = new Map<string, number>();
    d.days.forEach((x, i) => { const own = close.get(x.date), adj = d.candles[i]!.c; if (!own || Math.abs(x.c / adj - 1) < 0.01) return; if (Math.abs(Math.log(own / x.c)) < Math.abs(Math.log(own / adj))) by.set(x.date, x.c / adj); });
    return by.size ? (t) => by.get(newYorkDate(t)) ?? 1 : null;
  }

  // ---------- what the app sees ----------
  const source = (notice: string): Series["source"] => ({ name: "Tiingo", url: "https://www.tiingo.com", notice, restricted: true });
  const OFFICIAL = "Official prices arrive in the evening. Until then, today's is Tiingo's own estimate.", OWN = "Tiingo works these prices out from several exchanges, so they can differ slightly from the official ones.";
  async function candles(instrument: Instrument, from: number, to: number, step: number): Promise<Series> {
    const id = instrument.id, t = now();
    if (FRAMES[step]) {
      const list = tidy(await minutes(id, step, from, to), from - step, to);
      if (list.length) return { instrument, step, quality: "traded", candles: list, source: source(OWN) };
    } else if (step !== DAY && step !== WEEK) throw new DataError("That candle size isn't available for stocks.");
    const d = await days(id, from), live = to > t - 2 * DAY ? await soFar(id, d) : null, list = live ? [...d.candles, live] : d.candles;
    if (step === WEEK) return { instrument, step, quality: "traded", candles: tidy(weekly(list), from - WEEK, to), source: source(OFFICIAL) };
    // Short candles don't reach back as far as days do, so a chart of an old day shows that day.
    return { instrument, step: DAY, quality: "traded", candles: tidy(list, from - DAY, to), source: source(FRAMES[step] ? "There are no shorter candles for these dates." : OFFICIAL) };
  }
  async function search(q: string): Promise<Instrument[]> {
    const typed = q.trim(); if (!typed) return WELL_KNOWN;
    const near = WELL_KNOWN.filter((i) => fit(i, typed) < 9), sorted = (l: Instrument[]) => l.sort((a, b) => fit(a, typed) - fit(b, typed) || a.symbol.length - b.symbol.length).slice(0, 30);
    if (typed.length < 2 || near.some((i) => fit(i, typed) === 0) || !/[a-z0-9]/i.test(typed)) return sorted(near);
    const k = typed.toLowerCase(); let more = found.get(k);
    if (!more) try {
      const r = await get("/tiingo/utilities/search", { query: typed.replace(/^([a-z]{1,5})[./]([a-z])$/i, "$1-$2"), limit: "50" });
      more = (Array.isArray(r) ? r : []).filter((x: any) => typeof x?.ticker === "string" && /^[\w.-]{1,20}$/.test(x.ticker) && x.isActive !== false && /^(stock|etf)$/i.test(x.assetType ?? "stock") && (!x.countryCode || x.countryCode === "US")).map((x: any): Instrument => { const id = fromTiingo(x.ticker); return { tab: "stocks", id, symbol: id, name: typeof x.name === "string" && x.name ? x.name.slice(0, 200) : id, unit: "usd" }; });
      keep(found, k, more, 200);
    } catch (e) { if (near.length) return sorted(near); throw e; }
    // Tiingo also finds names by single words. Those come last, in its own order.
    const all = [...near, ...more.filter((m) => !near.some((n) => n.id === m.id))], fits = all.filter((i) => fit(i, typed) < 9), rest = all.filter((i) => fit(i, typed) === 9);
    return [...sorted(fits), ...rest].slice(0, 30);
  }
  const provider = (tab: Extract<Tab, "stocks" | "commodities">): Provider => ({
    tab, years: 60, steps: [...Object.keys(FRAMES).map(Number), DAY, WEEK].map((step) => ({ step })), candles,
    owns: tab === "stocks" ? () => true : (id) => COMMODITY_FUNDS.some((f) => f.id === id),
    search: tab === "stocks" ? search : async (q) => COMMODITY_FUNDS.filter((i) => `${i.name} ${i.symbol}`.toLowerCase().includes(q.trim().toLowerCase())),
  });
  return {
    stocks: provider("stocks"), funds: provider("commodities"),
    async check() { const r = await get("/tiingo/daily/aapl"); if (!r || typeof r !== "object" || Array.isArray(r)) throw new DataError("Tiingo's answer couldn't be read. Try again in a few minutes."); },
    forget() { for (const m of [daily, short, today, found]) m.clear(); },
  };
}
