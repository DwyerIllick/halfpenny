import type { Candle, Instrument, Provider } from "../types.ts";
import { chunked, getJson, tidy } from "../util.ts";

const BTC: Instrument = { tab: "bitcoin", id: "BTC-USD", symbol: "BTC", name: "Bitcoin", unit: "usd" };
type Row = [number, number, number, number, number, number];

/** The exchange's first Bitcoin trades were on July 20, 2015. It answers with an error when asked for older prices. */
const FIRST = Date.parse("2015-07-20T00:00:00Z") / 1000;

export const coinbase: Provider = {
  tab: "bitcoin",
  steps: [60, 300, 900, 3600, 21600, 86400].map((step) => ({ step })),
  years: 12, owns: (id) => id === BTC.id,
  search: async () => [BTC],
  async candles(instrument, from, to, step) {
    from = Math.max(from, FIRST);
    const rows = to <= from ? [] : await chunked(Math.floor(from / step) * step, Math.floor(to), step * 299, (a, b) =>
      getJson<Row[]>(`https://api.exchange.coinbase.com/products/${encodeURIComponent(instrument.id)}/candles?granularity=${step}&start=${a}&end=${b}`));
    const candles = rows.map(([t, l, h, o, c, v]): Candle => ({ t, o, h, l, c, v }));
    return { instrument, step, quality: "traded", candles: tidy(candles, from - step, to), source: { name: "Coinbase Exchange", url: "https://exchange.coinbase.com" } };
  },
};
