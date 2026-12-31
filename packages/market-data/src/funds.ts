import type { Instrument } from "./types.ts";

/** Funds that follow commodity prices. They trade like stocks, so they have the short candles that official commodity prices lack. */
export const COMMODITY_FUNDS: Instrument[] = /* @__PURE__ */ ([["GLD", "Gold"], ["SLV", "Silver"], ["USO", "Oil"], ["UNG", "Natural gas"], ["CPER", "Copper"], ["CORN", "Corn"], ["WEAT", "Wheat"], ["SOYB", "Soybeans"]] as const)
  .map(([id, name]) => ({ tab: "commodities", id, symbol: id, name: `${name} (fund)`, unit: "usd", note: "A fund that follows this commodity. Its price can drift from the commodity itself." }));
