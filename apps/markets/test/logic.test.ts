import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DAY, inNewYork, type Candle, type Instrument, type Series } from "@suite/market-data";
import { standIn, type StandIn } from "../../../packages/market-data/test/tiingo-server.ts";
import { about } from "../src/about.ts";
import { blind, blindRun } from "../src/blind.ts";
import { guard, mend, stored } from "../src/keep.ts";
import { Market } from "../src/sources.ts";
import { withTiingo } from "../src/tiingo.ts";
import { inZone, readTime, stretchName } from "../src/times.ts";
import { biggest, figures, inside, moved, resolve, tools, toolsNote, type Desk } from "../src/tools.ts";
import type { Thread } from "../src/types.ts";

const NVDA: Instrument = { tab: "stocks", id: "NVDA", symbol: "NVDA", name: "Some vendor's name", unit: "usd" }, OIL: Instrument = { tab: "commodities", id: "DCOILWTICO", symbol: "WTI", name: "Oil", unit: "usd" };
const daily = (from: string, closes: number[], i = NVDA, restricted = false): Series => ({ instrument: i, step: DAY, quality: "traded", source: { name: "X", url: "https://x.test", restricted }, candles: closes.map((c, k): Candle => ({ t: inNewYork(new Date(Date.parse(from) + k * 864e5).toISOString().slice(0, 10)), o: closes[k - 1] ?? c, h: c + 1, l: c - 1, c, v: 10 })) });
let server: StandIn; beforeAll(async () => { server = await standIn(); }); afterAll(() => server.close());

describe("dates", () => {
  it("reads days in the zone of the market, and counts the whole last day", () => {
    const z = "America/Los_Angeles";
    expect(readTime("2025-01-27", false, "stocks", z)).toBe(Date.parse("2025-01-27T05:00:00Z") / 1000); expect(readTime("2025-01-27", true, "stocks", z)).toBe(Date.parse("2025-01-28T05:00:00Z") / 1000);
    expect(readTime("2024-02", true, "stocks", z)).toBe(Date.parse("2024-03-01T05:00:00Z") / 1000); expect(readTime("2025-07-04 10:30", false, "bitcoin", z)).toBe(Date.parse("2025-07-04T17:30:00Z") / 1000);
    expect(readTime("2025-07-04T10:30Z", false, "bitcoin", z)).toBe(Date.parse("2025-07-04T10:30:00Z") / 1000); for (const bad of ["yesterday", "2025-02-30", "2025-13-01", "", null, {}]) expect(() => readTime(bad, false, "stocks", z)).toThrow(/isn't a date/);
  });
  it("handles changes of the clocks", () => { expect(inZone("2026-03-08", 12, 0, "America/New_York")).toBe(Date.parse("2026-03-08T16:00:00Z") / 1000); expect(inZone("2026-11-01", 0, 30, "America/New_York")).toBe(Date.parse("2026-11-01T04:30:00Z") / 1000); expect(inZone("2026-11-01", 12, 0, "America/New_York")).toBe(Date.parse("2026-11-01T17:00:00Z") / 1000); });
  it("names a stretch by its last day, not the midnight after it", () => { const a = inNewYork("2025-01-27"), b = inNewYork("2025-01-28"); expect(stretchName(a, b, DAY, "America/New_York")).toBe("Jan 27, 2025"); expect(stretchName(a, b + DAY, DAY, "America/New_York")).toBe("Jan 27, 2025 to Jan 28, 2025"); });
});

describe("what is saved", () => {
  const thread = (restricted: boolean): Thread => ({ id: "a", when: 1, busy: false, title: "NVDA down 17.0%, Jan 27, 2025", plainTitle: "NVDA, Jan 27, 2025", move: { instrument: NVDA, from: 1, to: 2, viewFrom: 0, viewTo: 3, facts: "Move: 142.62 to 118.42", change: -17, unit: "%" },
    items: [{ type: "question", text: "why?" }, { type: "answer", phase: "quick", text: "It fell 17.0% to 118.42.", status: "done", activity: ["Reading 118.42"], ...(restricted ? { restricted } : {}) }] });
  it("leaves out everything that came from prices with conditions", () => {
    const s = JSON.stringify([guard(thread(true))]); expect(s).not.toMatch(/17\.0|118|142|vendor/); expect(s).toContain("why?"); expect(s).toContain("NVDA, Jan 27, 2025"); expect(s).toContain('"gone":true');
    const back = JSON.parse(s)[0]; mend(back, (i) => i); expect(back.move.from).toBe(1); expect(JSON.stringify(stored(back))).toBe(JSON.stringify(back)); });
  it("keeps other conversations whole", () => { expect(JSON.stringify([guard(thread(false))])).toContain("It fell 17.0% to 118.42."); });
  it("repairs damaged conversations", () => { const t: any = { id: "x", items: [null, { type: "answer", findings: { causes: "no" } }, { type: "zzz" }], move: { instrument: null } }; mend(t, () => { throw 0; }); expect(t.items).toHaveLength(1); expect(t.items[0]).toMatchObject({ text: "", activity: [], findings: null, status: "stopped" }); expect(t.move).toBeUndefined(); expect(t.title).toBe("Untitled"); });
});

describe("figures", () => {
  const s = daily("2025-01-20", [100, 101, 102, 103, 80, 82, 84, 83]);
  it("measures from the close before, and leaves out the day after", () => { const r = inside(s, inNewYork("2025-01-24"), inNewYork("2025-01-25")); expect(r.list).toHaveLength(1); expect(r.before?.c).toBe(103); const t = figures(s, inNewYork("2025-01-24"), inNewYork("2025-01-25"), "Asia/Tokyo"); expect(t).toContain("Overall change: -22.33%"); expect(t).toContain("Jan 24, 2025 |"); expect(t).not.toContain("Jan 25, 2025 |"); });
  it("finds the biggest fall and rise", () => { const a = s.candles[0]!.t, b = a + 8 * DAY; expect(biggest(s, a, b, "fall")!.from).toBe(s.candles[4]!.t); expect(biggest(s, a, b, "rise")!.from).toBe(s.candles[5]!.t); expect(biggest(daily("2025-01-20", [3, 2, 1]), a, b, "rise")).toBeNull(); });
  it("gives dollars when a price was below zero", () => { expect(moved(18.31, -36.98, OIL)).toBe("-$55.29"); expect(figures(daily("2020-04-17", [18, 18, 18, -37, 9], OIL), inNewYork("2020-04-20"), inNewYork("2020-04-21"), "UTC")).toContain("-$55.00"); });
});

describe("prices with conditions", () => {
  const s = daily("2025-01-20", [100, 101, 102, 103, 80.55], NVDA, true);
  it("never reach Claude while the reader hasn't agreed", async () => {
    const b = blind(s, s.candles[4]!.t, s.candles[4]!.t + DAY - 1), f = b.facts("Why?", "America/New_York"); expect(f).toContain("2025-01-24"); expect(f).not.toMatch(/80\.55|103|22\.|vendor|down|fell/); let got = "";
    const run = blindRun(async function* (o) { got = o.prompt; yield { type: "done", text: '{"direction": "down"}' } as any; }, b), out: any[] = []; for await (const e of run({ prompt: "<chart_facts>\nMove: 103 to 80.55\n</chart_facts>\nrest", system: "", model: "sonnet" } as any)) out.push(e);
    expect(got).not.toMatch(/80\.55|103/); expect(got).toContain("rest"); expect(JSON.stringify(b.series)).not.toMatch(/80\.55|103/); expect(() => b.swap("no facts here")).toThrow();
  });
  const desk = (reads: boolean, used: string[]): Desk => ({ market: new Market({ keys: { tiingo: "good" }, extras: [withTiingo(server.url)] }), zone: () => "America/New_York", claudeReads: () => reads, saved: () => [], answers: () => [], used: () => used.push("x"), since: 0,
    perform: async (name, a: any) => ({ tab: "stocks", instrument: NVDA, view: [inNewYork("2025-01-01"), inNewYork("2025-03-01")], step: DAY, style: "candles", highlight: null, error: "", ...(name === "highlight" ? { got: { from: a.from, to: a.to } } : {}) }) });
  const use = (d: Desk, name: string, a: object) => Promise.resolve(tools(d).find((t) => t.name === name)!.run(a, new AbortController().signal));
  it("are refused by every tool that would tell them, and noted when allowed", async () => {
    const no: string[] = [], d = desk(false, no), dates = { market: "NVDA", from: "2025-01-27", to: "2025-01-27" };
    await expect(use(d, "read_prices", dates)).rejects.toThrow(/Settings/); await expect(use(d, "find_move", { market: "Nvidia", kind: "fall", from: "2025-01-01", to: "2025-02-28" })).rejects.toThrow(/Settings/);
    for (const t of [await use(d, "highlight", dates), await use(d, "compare_markets", { markets: ["NVDA", "AAPL"], from: "2025-01-27" })]) { expect(t).toContain("Settings"); expect(t).not.toMatch(/\$\d|\d%/); } expect(no).toEqual([]);
    const yes: string[] = [], e = desk(true, yes); expect(await use(e, "read_prices", dates)).toContain("Overall change: -17.0"); expect(yes.length).toBe(1); expect(await use(e, "find_move", { market: "Nvidia", kind: "fall", from: "2025-01-01", to: "2025-02-28" })).toMatch(/Jan 27, 2025/); expect(await use(e, "compare_markets", { markets: ["NVDA", "zzzzqq"], from: "2025-01-27" })).toMatch(/-17\.0[\s\S]*Nothing here matches/);
  });
});

describe("sources", () => {
  it("work without any key, and never fall back to the wrong one", async () => {
    const m = new Market({ keys: {}, extras: [withTiingo()] }); expect(m.tabs().map((t) => [t.id, t.ready])).toEqual([["stocks", false], ["commodities", true], ["bitcoin", true], ["polymarket", true]]);
    expect(() => m.source(NVDA)).toThrow(/free key/); expect(() => m.source(OIL)).toThrow(/key/); expect((await m.search("commodities", "")).length).toBe(20);
  });
  it("leave no trace of stocks in an edition without them", async () => {
    const m = new Market({ keys: { tiingo: "left over" } }), d = { market: m, zone: () => "UTC", saved: () => [NVDA], since: 0 } as unknown as Desk, all = JSON.stringify([tools(d), m.forms(), m.tabs()]);
    expect(all).not.toMatch(/tiingo|alpaca|stock|nvidia|BRK|SPY/i); expect(m.tabs().map((t) => t.id)).toEqual(["commodities", "bitcoin", "polymarket"]); expect(() => m.source(NVDA)).toThrow("This version of the app has no stock prices.");
    expect(await m.search("stocks", "")).toEqual([]); await expect(resolve(d, "Nvidia", undefined)).rejects.toThrow(/no stock prices/); await expect(resolve(d, "Nvidia", "stocks")).rejects.toThrow(/no stock prices/); expect((await resolve(d, "gold", undefined)).i.id).toBe("wb-gold");
    expect(about(false, [])).toContain("no stock prices"); expect(about(false, [])).not.toMatch(/tiingo|alpaca/i); expect(toolsNote(false)).toContain("can't chart stocks"); expect(toolsNote(true)).not.toContain("can't chart stocks");
  });
  it("ask for longer candles only when the chart would really get them", async () => {
    const m = new Market({ keys: { tiingo: "good" }, extras: [withTiingo(server.url)] }), now = Date.now() / 1000;
    for (const days of [1, 7, 30, 45, 91, 200, 365, 1826, 9000]) { const s = await m.prices(NVDA, now - days * DAY, now, 700, 0.75), span = days * DAY; expect(s.coarser && span / s.step > s.most * 1.08, `${days} days`).toBe(false); expect(!!s.finer && span / s.finer <= s.most, `${days} days`).toBe(false); }
  });
  it("find BRK.B, and say so when nothing matches", async () => {
    const d = { market: new Market({ keys: { tiingo: "good" }, extras: [withTiingo(server.url)] }), saved: () => [] } as unknown as Desk; expect((await resolve(d, "brk.b", undefined)).i.id).toBe("BRK.B"); expect((await resolve(d, "nvda", undefined)).i.id).toBe("NVDA"); await expect(resolve(d, "zzzzqq", "stocks")).rejects.toThrow(/Nothing here/);
    const none = { market: new Market({ keys: {}, extras: [withTiingo()] }), saved: () => [] } as unknown as Desk; expect((await resolve(none, "gold", undefined)).i.id).toBe("wb-gold"); await expect(resolve(none, "Nvidia", undefined)).rejects.toThrow(/own free key/);
  });
});
