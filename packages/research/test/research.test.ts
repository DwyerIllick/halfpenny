import { expect, it } from "vitest";
import type { RunEvent, RunOptions } from "@suite/engine";
import type { Series } from "@suite/market-data";
import { check, investigate, measure, packet, splitAnswer, visibleText, type InvestigationEvent } from "../src/index.ts";

const H = 3600;
const flat = Array.from({ length: 60 }, (_, i) => ({ t: i * H, o: 100, h: 101, l: 99, c: 100, v: 10 }));
flat[30] = { t: 30 * H, o: 100, h: 112, l: 100, c: 110, v: 50 };
for (let i = 31; i < 60; i++) flat[i] = { t: i * H, o: 110, h: 111, l: 109, c: 110, v: 10 };
const series: Series = { instrument: { tab: "bitcoin", id: "B", name: "Bitcoin", symbol: "BTC", unit: "usd" }, candles: flat, step: H, quality: "traded", source: { name: "x", url: "x" } };
const m = measure(series, { from: 30 * H + 5, to: 31 * H - 1 })!;
const cause = { title: "News", publishedAt: "1970-01-02T05:30:00Z", source: "https://www.a.com/x/", direction: "up" as const };

it("measures the highlighted part", () => { expect(m.change).toBeCloseTo(10); expect(m.volumeRatio).toBeCloseTo(5); expect(m.largerThan).toBe(1); expect(m.steps[0]!.from).toBe(30 * H); });
it("counts an overnight jump", () => {
  const s: Series = { ...series, candles: [{ t: 0, o: 100, h: 100, l: 100, c: 100, v: 1 }, { t: 90000, o: 130, h: 131, l: 129, c: 130, v: 1 }], step: 86400 };
  expect(measure(s, { from: 90000, to: 90001 })!.change).toBeCloseTo(30);
});
it("leaves out the candle that starts where the highlight ends", () => {
  const next: Series = { ...series, candles: flat.map((c, i) => (i === 31 ? { ...c, c: 150, h: 150 } : c)) };
  expect(measure(next, { from: 30 * H, to: 31 * H })).toMatchObject({ change: expect.closeTo(10), end: { t: 31 * H, price: 110 }, high: { price: 112 } });
});
it("handles an empty highlight", () => expect(measure(series, { from: 1e9, to: 2e9 })).toBeNull());
it("puts the question and history in the packet", () => { const p = packet(series, m, "why?", [{ question: "old", instrument: "Gold", summary: "s", when: 0 }], 0); expect(p).toContain("+10.00%"); expect(p).toContain('"old"'); });
it("splits and hides the data block", () => {
  expect(splitAnswer('Hi\n```json\n{"verdict":"likely","summary":"s"}\n```').findings?.verdict).toBe("likely");
  expect(splitAnswer("Hi\n```json\n{bad\n```")).toEqual({ body: "Hi", findings: null });
  for (const s of ["Hi\n```", "Hi\n```js", 'Hi\n```json\n{"ver']) expect(visibleText(s)).toBe("Hi");
});
it("lowers the verdict when facts don't line up", () => {
  const f = (c: object) => check({ verdict: "strong", summary: "", causes: [{ ...cause, ...c }], checked: [] }, m, new Set(["https://a.com/x"]));
  expect(f({}).verdict).toBe("strong");
  expect(f({ publishedAt: "1971-01-01T00:00:00Z" })).toMatchObject({ verdict: "weak", causes: [{ problem: "Became public after the move ended" }] });
  expect(f({ direction: "down" }).verdict).toBe("weak");
  expect(f({ source: "https://made-up.com" }).verdict).toBe("weak");
  expect(f({ publishedAt: "1970-01-02" }).verdict).toBe("likely");
});
it("tries again with a new approach when nothing was found", async () => {
  const calls: RunOptions[] = [];
  async function* run(o: RunOptions): AsyncGenerator<RunEvent> { calls.push(o); yield { type: "done", text: 'A\n```json\n{"verdict":"none","checked":["calendar"]}\n```', sessionId: null, durationMs: 1 }; }
  const out: InvestigationEvent[] = [];
  for await (const e of investigate({ series, selection: { from: 30 * H, to: 31 * H - 1 }, run })) out.push(e);
  expect(calls).toHaveLength(3);
  expect(calls[2]!.prompt).toContain("<already_tried>calendar</already_tried>");
  expect(out.at(-1)).toMatchObject({ type: "finished", findings: { verdict: "none" } });
});
it("shows what Claude does in the app as a step, and drops what it said before", async () => {
  async function* run(): AsyncGenerator<RunEvent> { yield { type: "text", text: "Let me look." }; yield { type: "action", name: "read_prices", args: {}, text: "Reading the prices of gold" }; yield { type: "action", name: "look_at_app", args: {} }; yield { type: "text", text: "Because." }; yield { type: "done", text: 'Because.\n```json\n{"verdict":"likely"}\n```', sessionId: null, durationMs: 1 }; }
  const out: InvestigationEvent[] = []; for await (const e of investigate({ series, selection: { from: 30 * H, to: 31 * H }, run })) out.push(e);
  const deep = out.filter((e) => "phase" in e && e.phase === "deep"); expect(deep.filter((e) => e.type === "activity")).toEqual([{ type: "activity", phase: "deep", label: "Reading the prices of gold" }]);
  expect(deep.filter((e) => e.type === "text").map((e) => (e as { text: string }).text)).toEqual(["Let me look.", "", "Because."]);
});
