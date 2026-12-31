export type Tab = "stocks" | "commodities" | "bitcoin" | "polymarket" | "kalshi";
/** t is the START of the candle, in unix seconds. */
export interface Candle { t: number; o: number; h: number; l: number; c: number; v: number | null }
export type Unit = "usd" | "probability" | "index";
export interface Instrument { tab: Tab; id: string; name: string; symbol: string; unit: Unit; note?: string;
  /** How often the source gives a price, when that is no more than once a day. Left out when there are finer prices. */
  every?: "day" | "week" | "month" }
export interface Series {
  instrument: Instrument;
  candles: Candle[];
  /** seconds per candle */
  step: number;
  /** "traded": real open/high/low/close. "sampled": built from price snapshots, so highs and lows may be missed. "single": one value per period. */
  quality: "traded" | "sampled" | "single";
  source: { name: string; url: string; notice?: string;
    /** The source's terms don't let its prices, or anything worked out from them, be kept after the app closes, and set conditions for giving them to an AI model. */
    restricted?: boolean };
}
export interface Provider {
  tab: Tab;
  /** Candle sizes offered, finest first. maxAge is how far back that size reaches, if the source has a limit. */
  steps: { step: number; maxAge?: number }[];
  /** How many years back "All" should ask for. The chart then starts at the first price there is. */
  years: number;
  /** Trading before the opening and after the close is included. */
  extended?: boolean;
  /** Whether this source has that market. Several sources can share a tab. */
  owns(id: string): boolean;
  search(q: string): Promise<Instrument[]>;
  candles(i: Instrument, from: number, to: number, step: number): Promise<Series>;
}
export const MIN = 60, HOUR = 3600, DAY = 86_400, WEEK = 7 * DAY, MONTH = 30 * DAY;
