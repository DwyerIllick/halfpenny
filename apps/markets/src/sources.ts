// Where prices come from, which keys they need, and the prices the chart and Claude get.
import { coinbase, DAY, fred, lastSession, pickStep, polymarket, WELL_KNOWN, worldBank, type Instrument, type Provider, type Series, type Shelf, type Tab } from "@suite/market-data";

export type Keys = Partial<Record<string, string>>;
export type Sources = Record<"stocks" | "commodities" | "bitcoin" | "polymarket", Provider[]>;
export const TABS = ["stocks", "commodities", "bitcoin", "polymarket"] as const;
/** What Settings shows for one source: how to get its key, and the boxes to put it in. */
export interface KeyForm { id: string; name: string; have: boolean; opens: string; steps: { text: string; url?: string; link?: string }[]; fields: { name: string; label: string }[]; note?: string; terms?: { url: string; text: string };
  /** It opens the Stocks tab. */ stocks?: boolean;
  /** Something the reader has to agree to before Claude may read these prices. */ consent?: { title: string; before: string; url: string; link: string; after: string } }
export type Shown = Series & { from: number; to: number; finer: number | null; coarser: boolean; /** How many candles' time may be on screen before longer ones are better. */ most: number };

/** A stock source that only some editions contain. build.mjs decides which: see own.ts and tiingo.ts. Without any, the app has no Stocks tab. */
export interface Extra {
  /** Its keys, and the environment variable each can come from while the app is being worked on. */ env: Record<string, string>;
  /** Makes its sources, when there is a key. */ sources(k: Keys): Partial<Sources>;
  form(k: Keys): KeyForm;
  /** Throws when a key doesn't work. */ check(k: Keys): Promise<void>;
  about: string;
  /** Told to Claude in place of prices it may not have, and to the reader when a conversation holds such prices. */ hidden?: string; refused?: string;
  /** Forgets prices that may not outlive the window. */ forget?(): void;
}

export const ENV = { fred: "FRED_API_KEY" };
const fredForm = (k: Keys): KeyForm => ({
  id: "fred", name: "FRED", have: !!k.fred, opens: "Daily oil and natural gas prices and weekly gasoline prices, published by the US government. The monthly prices of 20 commodities work without it.",
  steps: [{ text: "Create a free account with FRED, a data service of the Federal Reserve Bank of St. Louis, and ask for an API key.", url: "https://fred.stlouisfed.org/docs/api/api_key.html", link: "Open FRED" }, { text: "Copy the key and paste it here." }],
  fields: [{ name: "fred", label: "FRED key" }],
  note: "This product uses the FRED® API but is not endorsed or certified by the Federal Reserve Bank of St. Louis. By using this app with FRED data, you agree to the",
  terms: { url: "https://fred.stlouisfed.org/docs/api/terms_of_use.html", text: "FRED® API Terms of Use" },
});

export class Market {
  private sources!: Sources;
  private keys: Keys = {};
  private readonly cache = new Map<string, { at: number; series: Promise<Series> }>();
  private readonly bank: Provider; readonly extras: Extra[];
  constructor(o: { keys: Keys; extras?: Extra[]; shelf?: Shelf; /** For tests. */ bank?: Provider }) { this.bank = o.bank ?? worldBank(o.shelf); this.extras = o.extras ?? []; this.use(o.keys); }

  /** Starts over with these keys. */
  use(k: Keys) {
    this.keys = k; const more = this.extras.map((e) => e.sources(k));
    // The first source that has a market is the one that is used.
    this.sources = { stocks: more.find((m) => m.stocks)?.stocks ?? [], commodities: [...(k.fred ? [fred(k.fred)] : []), this.bank, ...(more.find((m) => m.commodities)?.commodities ?? [])], bitcoin: [coinbase], polymarket: [polymarket] };
    this.cache.clear();
  }
  /** Whether this edition can show stocks at all, with a key or without. */
  get stocks() { return this.extras.length > 0; }
  /** The tabs this edition has. A tab that isn't ready still needs a key. */
  tabs() { return TABS.filter((id) => id !== "stocks" || this.stocks).map((id) => ({ id, ready: this.sources[id].length > 0, years: Math.max(0, ...this.sources[id].map((p) => p.years)) })); }
  has(tab: Tab) { return tab !== "kalshi" && (tab !== "stocks" || this.stocks); }
  ready(tab: Tab) { return tab !== "kalshi" && this.sources[tab].length > 0; }
  forms(): KeyForm[] { return [...this.extras.map((e) => e.form(this.keys)), fredForm(this.keys)]; }
  /** Tries new keys before they are saved, so a typo is caught here and not on an empty chart. */
  async check(k: Keys): Promise<void> {
    for (const e of this.extras) await e.check(k);
    const now = Date.now() / 1000;
    if (k.fred) await fred(k.fred).candles({ tab: "commodities", id: "DCOILWTICO", symbol: "WTI", name: "Oil", unit: "usd" }, now - 30 * DAY, now, DAY).catch((e: Error & { status?: number }) => { throw new Error(e.status === 400 || e.status === 403 ? "FRED didn't accept that key. Copy it again from your FRED account page." : e.message); });
  }
  async search(tab: Tab, q: string): Promise<Instrument[]> {
    if (tab === "kalshi") return [];
    if (tab === "stocks" && !q.trim() && this.sources.stocks.length) return WELL_KNOWN;
    const all = await Promise.allSettled(this.sources[tab].map((p) => p.search(q))), found = all.flatMap((r) => (r.status === "fulfilled" ? r.value : [])), wrong = all.find((r) => r.status === "rejected");
    if (!found.length && wrong) throw wrong.reason;
    return found;
  }
  source(i: Instrument): Provider {
    if (i.tab === "kalshi") throw new Error("Unknown market.");
    const list = this.sources[i.tab], p = list.find((x) => x.owns(i.id));
    if (!p) throw new Error(i.tab === "stocks" ? (this.stocks ? "Stock prices need a free key. You can add it in Settings." : "This version of the app has no stock prices.") : "This price needs a free key that isn't in Settings.");
    return p;
  }
  /** The day that "1D" means for stocks: today's trading once there is some of it, and otherwise the last day the exchange was open. */
  session(i: Instrument, now = Date.now() / 1000): [number, number] {
    const more = !!this.source(i).extended, s = lastSession(now, 20 * 60);
    return [s.open - (more ? 5.5 * 3600 : 0), Math.max(s.open + 1800, Math.min(now, s.close + (more ? 4 * 3600 : 0)))];
  }
  async prices(i: Instrument, from: number, to: number, max: number, pad: number): Promise<Shown> {
    // An exchange is open for about a fifth of the week, so the same stretch of time holds far fewer candles than a market that never closes.
    const p = this.source(i), most = i.tab === "stocks" || (i.tab === "commodities" && !i.every) ? max * 2.5 : max, now = Date.now() / 1000, span = to - from;
    let a = from - span * pad;
    const b = Math.min(now, to + span * pad), step = pickStep(p.steps, from, to, now, most), limit = p.steps.find((s) => s.step === step)?.maxAge;
    if (limit) a = Math.max(a, now - limit);
    a = Math.floor(a / step) * step;
    const end = Math.max(a + step, Math.ceil(b / step) * step), key = [i.tab, i.id, step, a, end].join("|"), hit = this.cache.get(key);
    let series = hit && Date.now() - hit.at < 60_000 ? hit.series : null;
    if (!series) {
      series = p.candles(i, a, Math.min(end, now), step);
      this.cache.set(key, { at: Date.now(), series });
      const mine = series; series.catch(() => { if (this.cache.get(key)?.series === mine) this.cache.delete(key); });
      if (this.cache.size > 60) this.cache.delete(this.cache.keys().next().value!);
    }
    const s = await series, usable = p.steps.filter((x) => !x.maxAge || now - from <= x.maxAge).map((x) => x.step);
    // Tells the chart when zooming further would be worth another request. A source that answered with longer candles than asked has no shorter ones here.
    return { ...s, from: a, to: end, finer: s.step === step ? usable.findLast((x) => x < step) ?? null : null, coarser: p.steps.some((x) => x.step > s.step), most };
  }
  /** Forgets prices that may not outlive the window. */
  forget() { for (const e of this.extras) e.forget?.(); this.cache.clear(); }
}
