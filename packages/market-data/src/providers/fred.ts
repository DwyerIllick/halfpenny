import { inNewYork } from "../newyork.ts";
import { DAY, WEEK, type Instrument, type Provider } from "../types.ts";
import { getJson, tidy } from "../util.ts";

/** Series published by US government agencies, chosen to avoid ones whose copyright belongs to someone else. */
export const FRED_SERIES: Instrument[] = ([["DCOILWTICO", "Oil, US (WTI)", "WTI"], ["DCOILBRENTEU", "Oil, Europe (Brent)", "Brent"], ["DHHNGSP", "Natural gas (Henry Hub)", "Gas"], ["GASREGW", "Gasoline, US average", "Gasoline"]] as const)
  .map(([id, name, symbol]) => ({ tab: "commodities", id, name, symbol, unit: "usd", every: id === "GASREGW" ? "week" : "day", note: id === "GASREGW" ? "One price a week" : "One price a day" }));

export function fred(key: string): Provider {
  return {
    tab: "commodities",
    // A weekly price drawn as if it were daily would leave six empty days after each one.
    years: 45, steps: [{ step: DAY }], owns: (id) => FRED_SERIES.some((i) => i.id === id),
    search: async (q) => FRED_SERIES.filter((i) => `${i.name} ${i.symbol}`.toLowerCase().includes(q.trim().toLowerCase())),
    async candles(instrument, from, to) {
      const step = instrument.id === "GASREGW" ? WEEK : DAY, day = (t: number) => new Date(t * 1000).toISOString().slice(0, 10);
      const d = await getJson<{ observations: { date: string; value: string }[] }>(
        `https://api.stlouisfed.org/fred/series/observations?${new URLSearchParams({ series_id: instrument.id, api_key: key, file_type: "json", observation_start: day(from), observation_end: day(to) })}`);
      const candles = d.observations.filter((o) => o.value !== ".").flatMap((o) => { const p = Number(o.value); return !Number.isFinite(p) ? [] : [{ t: inNewYork(o.date), o: p, h: p, l: p, c: p, v: null }]; });
      return { instrument, step, quality: "single", candles: tidy(candles, from - step, to), source: { name: "FRED", url: `https://fred.stlouisfed.org/series/${instrument.id}`, notice: "This product uses the FRED® API but is not endorsed or certified by the Federal Reserve Bank of St. Louis." } };
    },
  };
}
