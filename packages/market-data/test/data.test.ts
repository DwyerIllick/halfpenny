import { expect, it } from "vitest";
import { bucket, pickStep, polymarket, coinbase, DAY } from "../src/index.ts";
import { toInstruments } from "../src/providers/polymarket.ts";

it("builds candles from snapshots and leaves gaps empty", () => expect(bucket([{ t: 70, p: 3 }, { t: 61, p: 1 }, { t: 119, p: 2 }, { t: 300, p: 5 }], 60)).toEqual([{ t: 60, o: 1, h: 3, l: 1, c: 2, v: null }, { t: 300, o: 5, h: 5, l: 5, c: 5, v: null }]));
it("picks the finest size that fits and still exists", () => {
  const now = 1000 * DAY;
  expect(pickStep(coinbase.steps, now - DAY, now, now)).toBe(60);
  expect(pickStep(polymarket.steps, now - 100 * DAY, now - 99 * DAY, now)).toBe(3 * 3600);
});
it("skips markets it can't read", () => expect(toInstruments([{ title: "E", markets: [{ question: "bad", clobTokenIds: "{" }, { question: "ok", clobTokenIds: '["12"]', outcomes: '["Yes","No"]' }] }]).map((i) => i.name)).toEqual(["ok"]));
