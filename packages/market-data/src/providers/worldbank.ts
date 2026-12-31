// Monthly commodity prices since 1960 from the World Bank. No key is needed. The data is published under the Creative Commons
// Attribution 4.0 licence, which allows keeping and showing it as long as the World Bank is named:
// https://datacatalog.worldbank.org/search/dataset/0038238/commodity-prices-history-and-projections
import { inNewYork } from "../newyork.ts";
import { DAY, HOUR, MONTH, type Instrument, type Provider } from "../types.ts";
import { DataError, OFFLINE, tidy } from "../util.ts";
import { sheet } from "../xlsx.ts";

/** Our id, our name, the column in the World Bank's table, the unit it must have, and that unit in words. */
const LIST = [
  ["gold", "Gold", "Gold", "($/troy oz)", "troy ounce"], ["silver", "Silver", "Silver", "($/troy oz)", "troy ounce"], ["platinum", "Platinum", "Platinum", "($/troy oz)", "troy ounce"],
  ["brent", "Oil, Europe (Brent)", "Crude oil, Brent", "($/bbl)", "barrel"], ["wti", "Oil, US (WTI)", "Crude oil, WTI", "($/bbl)", "barrel"], ["gas-us", "Natural gas, US", "Natural gas, US", "($/mmbtu)", "million British thermal units (a measure of heat)"], ["gas-europe", "Natural gas, Europe", "Natural gas, Europe", "($/mmbtu)", "million British thermal units (a measure of heat)"], ["coal", "Coal, Australian", "Coal, Australian", "($/mt)", "metric ton"],
  ["copper", "Copper", "Copper", "($/mt)", "metric ton"], ["aluminum", "Aluminum", "Aluminum", "($/mt)", "metric ton"], ["nickel", "Nickel", "Nickel", "($/mt)", "metric ton"], ["iron", "Iron ore", "Iron ore, cfr spot", "($/dmtu)", "dry metric ton unit (one percent of iron in a ton)"],
  ["wheat", "Wheat", "Wheat, US HRW", "($/mt)", "metric ton"], ["corn", "Corn", "Maize", "($/mt)", "metric ton"], ["soybeans", "Soybeans", "Soybeans", "($/mt)", "metric ton"], ["rice", "Rice", "Rice, Thai 5%", "($/mt)", "metric ton"],
  ["coffee", "Coffee (Arabica)", "Coffee, Arabica", "($/kg)", "kilogram"], ["cocoa", "Cocoa", "Cocoa", "($/kg)", "kilogram"], ["sugar", "Sugar", "Sugar, world", "($/kg)", "kilogram"], ["cotton", "Cotton", "Cotton, A Index", "($/kg)", "kilogram"],
] as const;
export const WORLD_BANK: Instrument[] = /* @__PURE__ */ LIST.map(([id, name, , , unit]) => ({ tab: "commodities", id: `wb-${id}`, name, symbol: "Monthly", unit: "usd", every: "month", note: `Average price of each month, per ${unit}` }));

export interface Table { at: number; months: string[]; prices: Record<string, (number | null)[]> }
/** Where the table is kept between launches, so it is loaded once a day at most and works without a connection. */
export interface Shelf { read(): Table | null; write(t: Table): void }

export function readTable(file: Buffer, at: number): Table {
  const rows = sheet(file, "Monthly Prices"), head = rows.findIndex((r) => r.some((c) => c.trim() === "Gold")), names = rows[head]?.map((c) => c.replace(/\*+/g, "").trim()), units = rows[head + 1]?.map((c) => c.trim());
  if (!names || !units) throw new DataError("The World Bank's table has changed, so this app can't read it.");
  const body = rows.slice(head + 1).filter((r) => /^\d{4}M\d{2}$/.test(r[0] ?? "")), months = body.map((r) => r[0]!.replace("M", "-")), prices: Table["prices"] = {};
  // A column counts only when its unit is the expected one. Otherwise a chart could show a price per kilogram as one per ton.
  for (const [id, , column, unit] of LIST) { const k = names.indexOf(column); if (k > 0 && units[k] === unit) prices[id] = body.map((r) => { const x = Number(r[k]); return r[k] && Number.isFinite(x) ? x : null; }); }
  if (months.length < 12 || !prices.gold) throw new DataError("The World Bank's table has changed, so this app can't read it.");
  return { at, months, prices };
}
const goodTable = (t: Table | null): t is Table => !!t && typeof t.at === "number" && Array.isArray(t.months) && t.months.length > 11 && t.months.every((m) => /^\d{4}-\d{2}$/.test(m)) && !!t.prices && typeof t.prices === "object" && Object.values(t.prices).every(Array.isArray);

const PAGE = "https://www.worldbank.org/en/research/commodity-markets", KNOWN = "https://thedocs.worldbank.org/en/doc/74e8be41ceb20fa0da750cda2f6b9e4e-0050012026/related/CMO-Historical-Data-Monthly.xlsx";
export function worldBank(shelf?: Shelf, { page = PAGE, known = KNOWN, now = () => Date.now() / 1000 } = {}): Provider {
  let table: Table | null = null, tried = 0, loading: Promise<Table> | null = null;
  const fetched = async (url: string) => { const r = await fetch(url, { signal: AbortSignal.timeout(30_000) }); if (!r.ok) throw new DataError(`The World Bank's website answered with error ${r.status}.`, r.status); return Buffer.from(await r.arrayBuffer()); };
  async function load(): Promise<Table> {
    // The file moves to a new address once a year, and the page always links to the latest.
    const found = await fetched(page).then((b) => /https:\/\/thedocs\.worldbank\.org\/[^"'\s<>]+CMO-Historical-Data-Monthly\.xlsx/.exec(b.toString("utf8"))?.[0], () => undefined);
    let wrong: unknown; for (const url of new Set([found ?? known, known])) try { const t = readTable(await fetched(url), now()); try { shelf?.write(t); } catch { /* a full disk only means loading it again next time */ } return t; } catch (e) { wrong ??= e; }
    throw wrong instanceof DataError ? wrong : new DataError(OFFLINE("the World Bank"));
  }
  async function get(): Promise<Table> {
    if (!table) { try { const saved = shelf?.read() ?? null; if (goodTable(saved)) table = saved; } catch { /* damaged */ } }
    const t = now(); if (table && (t - table.at < DAY || t - tried < HOUR)) return table;
    tried = t; loading ??= load().finally(() => { loading = null; });
    // An older table is shown at once, and the new one is there the next time.
    if (table) { loading.then((x) => { table = x; }, () => {}); return table; }
    try { return (table = await loading); } catch (e) { tried = 0; throw e; }
  }
  return {
    tab: "commodities", years: 70, steps: [{ step: MONTH }],
    owns: (id) => id.startsWith("wb-"),
    search: async (q) => WORLD_BANK.filter((i) => i.name.toLowerCase().includes(q.trim().toLowerCase())),
    async candles(instrument, from, to) {
      const t = await get(), row = t.prices[instrument.id.slice(3)]; if (!row) throw new DataError("The World Bank no longer publishes this price.");
      const candles = t.months.flatMap((m, i) => { const p = row[i]; return p == null ? [] : [{ t: inNewYork(`${m}-01`), o: p, h: p, l: p, c: p, v: null }]; });
      return { instrument, step: MONTH, quality: "single", candles: tidy(candles, from - MONTH, to), source: { name: "World Bank, Commodity Price Data", url: PAGE, notice: "The World Bank publishes this table under the CC BY 4.0 license and adds each month early in the next one." } };
    },
  };
}
