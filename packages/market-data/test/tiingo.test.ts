import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { inNewYork, tiingo, type Instrument } from "../src/index.ts";
import { standIn, type StandIn } from "./tiingo-server.ts";

const DAY = 86400, stock = (id: string): Instrument => ({ tab: "stocks", id, symbol: id, name: id, unit: "usd" }), at = (d: string, h = 0, m = 0) => inNewYork(d, h, m);
let s: StandIn; beforeAll(async () => { s = await standIn(); }); afterAll(() => s.close()); beforeEach(() => { s.mode = {}; s.asked = []; s.now = at("2026-12-30", 20); });
const open = (key = "good") => tiingo(key, { base: s.url, now: () => s.now!, patience: 3000 });

it("puts old prices in today's shares and doesn't show a split as a crash", async () => {
  const c = (await open().stocks.candles(stock("NVDA"), at("2024-05-01"), at("2024-07-01"), DAY)).candles, i = c.findIndex((x) => x.t === at("2024-06-10"));
  expect(i).toBeGreaterThan(5); expect(Math.abs(c[i]!.c / c[i - 1]!.c - 1)).toBeLessThan(0.05); expect(c[i - 1]!.v! / c[i]!.v!).toBeGreaterThan(5);
});
it("dates every day at midnight in New York, in summer and winter", async () => {
  const c = (await open().stocks.candles(stock("AAPL"), at("2026-03-02"), at("2026-03-13"), DAY)).candles;
  expect(c.map((x) => new Date(x.t * 1000).toISOString().slice(0, 13))).toEqual(["2026-03-02T05", "2026-03-03T05", "2026-03-04T05", "2026-03-05T05", "2026-03-06T05", "2026-03-09T04", "2026-03-10T04", "2026-03-11T04", "2026-03-12T04", "2026-03-13T04"]);
});
it("loads a stock once for every length of time, and an old period once more", async () => {
  const p = open().stocks, now = s.now!; for (const d of [30, 91, 365, 30]) await p.candles(stock("AAPL"), now - d * DAY, now, DAY); expect(s.asked).toHaveLength(1);
  const all = await p.candles(stock("AAPL"), now - 60 * 365 * DAY, now, 7 * DAY); expect(s.asked).toHaveLength(2); expect(new Date(all.candles[0]!.t * 1000).getUTCFullYear()).toBe(1980);
  await p.candles(stock("AAPL"), now - 30 * DAY, now, DAY); expect(s.asked).toHaveLength(2);
});
it("asks once when two charts want the same thing at the same moment", async () => { const p = open().stocks; await Promise.all([1, 2, 3].map(() => p.candles(stock("NVDA"), s.now! - 30 * DAY, s.now!, DAY))); expect(s.asked).toHaveLength(1); });
it("shows today's candle so far while the market is open, and not twice in the evening", async () => {
  s.now = at("2026-12-30", 11); const p = open().stocks, c = (await p.candles(stock("AAPL"), at("2026-12-01"), s.now, DAY)).candles; expect(c.at(-1)!.t).toBe(at("2026-12-30")); expect(c.at(-2)!.t).toBe(at("2026-12-29"));
  s.now = at("2026-12-30", 20); const e = (await p.candles(stock("AAPL"), at("2026-12-01"), s.now, DAY)).candles; expect(e.filter((x) => x.t >= at("2026-12-29"))).toHaveLength(2); expect(e.at(-1)!.v).not.toBeNull();
});
it("gives short candles in market hours only, half days included", async () => {
  const c = (await open().stocks.candles(stock("AAPL"), at("2026-12-24"), at("2026-12-26"), 300)).candles; expect(c[0]!.t).toBe(at("2026-12-24", 9, 30)); expect(c.at(-1)!.t).toBe(at("2026-12-24", 12, 55));
});
it("reuses short candles while the reader moves along the chart", async () => { const p = open().stocks; for (let i = 0; i < 6; i++) await p.candles(stock("AAPL"), at("2026-10-12") + i * DAY, at("2026-10-14") + i * DAY, 300); expect(s.asked.length).toBeLessThan(4); });
it("fits short candles to today's shares, whether or not they already are", async () => {
  for (const rawIntraday of [true, false]) { s.mode = { rawIntraday }; const p = open().stocks, d = (await p.candles(stock("NVDA"), at("2024-05-20"), at("2024-05-25"), DAY)).candles, c = (await p.candles(stock("NVDA"), at("2024-05-20"), at("2024-05-25"), 3600)).candles; expect(c.length).toBeGreaterThan(30); expect(c.at(-1)!.c / d.at(-1)!.c).toBeCloseTo(1, 2); }
});
it("falls back to days where there are no short candles", async () => { s.mode = { shortFrom: "2025-06-01" }; const r = await open().stocks.candles(stock("NVDA"), at("2025-01-20"), at("2025-01-31"), 900); expect(r.step).toBe(DAY); expect(r.candles.length).toBe(9); expect(r.candles.find((c) => c.t === at("2025-01-27"))!.c / r.candles.find((c) => c.t === at("2025-01-24"))!.c - 1).toBeCloseTo(-0.17, 2); });
it("understands share classes, and says plainly when a symbol is unknown", async () => {
  const p = open().stocks; expect((await p.candles(stock("BRK.B"), s.now! - 30 * DAY, s.now!, DAY)).candles.length).toBeGreaterThan(15); expect(s.asked[0]).toContain("/BRK-B/");
  await expect(p.candles(stock("ZZZZ"), s.now! - DAY, s.now!, DAY)).rejects.toThrow("Tiingo has no prices for ZZZZ");
});
it("finds companies without foreign ones and mutual funds, and well-known ones without asking", async () => {
  const p = open().stocks; expect((await p.search("NVDA"))[0]!.id).toBe("NVDA"); expect((await p.search("brk.b"))[0]!.id).toBe("BRK.B"); expect(s.asked).toHaveLength(0);
  const l = (await p.search("nv")).map((i) => i.id); expect(l).toEqual(expect.arrayContaining(["NVDA", "NVAX", "NVD"])); expect(l).not.toContain("NVDAX"); await p.search("nv"); expect(s.asked).toHaveLength(1);
  expect((await p.search("berkshire")).map((i) => i.id)).toEqual(["BRK.B"]); expect((await p.search("shanghai"))).toEqual([]); expect((await p.search("")).length).toBeGreaterThan(20);
});
it("stops asking when the hour is used up, and still shows what it has", async () => {
  const p = open().stocks; await p.candles(stock("AAPL"), s.now! - 30 * DAY, s.now!, DAY); s.mode = { limit: "Error: You have run over your hourly request allocation." };
  await expect(p.candles(stock("NVDA"), s.now! - 30 * DAY, s.now!, DAY)).rejects.toThrow("about 50 things an hour"); const n = s.asked.length;
  await expect(p.candles(stock("GLD"), s.now! - 30 * DAY, s.now!, DAY)).rejects.toThrow("about 50"); expect(s.asked).toHaveLength(n); expect((await p.candles(stock("AAPL"), s.now! - 91 * DAY, s.now!, DAY)).candles.length).toBeGreaterThan(50);
  s.mode = {}; s.now! += 700; expect((await p.candles(stock("GLD"), s.now! - 30 * DAY, s.now!, DAY)).candles.length).toBeGreaterThan(15);
  s.mode = { limit: "You have run over your 500 symbol look up for this month." }; await expect(p.candles(stock("RIVN"), s.now! - DAY, s.now!, DAY)).rejects.toThrow("first of the month");
});
it("explains a wrong key, a lost connection and a sign-in page", async () => {
  await expect(open("bad").check()).rejects.toThrow("didn't accept your key"); await expect(open().check()).resolves.toBeUndefined();
  s.mode = { down: true }; await expect(open().check()).rejects.toThrow("Check your internet connection"); s.mode = { html: true }; await expect(open().check()).rejects.toThrow("public network");
});
it("marks its prices as not to be stored", async () => expect((await open().stocks.candles(stock("AAPL"), s.now! - 9 * DAY, s.now!, DAY)).source.restricted).toBe(true));
