import { expect, it } from "vitest";
import { inNewYork, lastSession, newYorkDate, session, tradingDay } from "../src/index.ts";
const all = (y: number) => { const o: string[] = []; for (let t = Date.UTC(y, 0, 1); t < Date.UTC(y + 1, 0, 1); t += 864e5) { const d = new Date(t), s = d.toISOString().slice(0, 10); if (d.getUTCDay() % 6 && !tradingDay(s)) o.push(s.slice(5)); } return o.join(" "); };
it("knows the exchange's holidays", () => {
  expect(all(2025)).toBe("01-01 01-20 02-17 04-18 05-26 06-19 07-04 09-01 11-27 12-25"); expect(all(2026)).toBe("01-01 01-19 02-16 04-03 05-25 06-19 07-03 09-07 11-26 12-25"); expect(all(2027)).toBe("01-01 01-18 02-15 03-26 05-31 06-18 07-05 09-06 11-25 12-24");
  expect(all(2022)).toContain("06-20"); expect(all(2022)).not.toContain("12-31"); expect(all(2021)).not.toContain("06-18");
});
it("finds the last session on weekends, holidays, half days and before the opening", () => {
  const on = (d: string, h = 12, m = 0, settle = 0) => lastSession(inNewYork(d, h, m), settle).date;
  expect(on("2026-12-26")).toBe("2026-12-24"); expect(on("2026-12-27")).toBe("2026-12-24"); expect(on("2026-12-28", 9)).toBe("2026-12-24"); expect(on("2026-12-28", 9, 31)).toBe("2026-12-28"); expect(on("2026-12-28", 9, 31, 1800)).toBe("2026-12-24"); expect(on("2026-12-30", 23)).toBe("2026-12-30");
  const half = session("2026-11-27"); expect((half.close - half.open) / 3600).toBe(3.5); expect((session("2026-07-02").close - session("2026-07-02").open) / 3600).toBe(6.5);
});
it("keeps New York's clock through both changes of the clocks", () => {
  for (const [d, z] of [["2026-03-07", "05"], ["2026-03-08", "05"], ["2026-03-09", "04"], ["2026-11-01", "04"], ["2026-11-02", "05"], ["1974-01-07", "04"], ["1960-06-01", "04"]] as const) { const t = inNewYork(d); expect(new Date(t * 1000).toISOString().slice(11, 13)).toBe(z); expect(newYorkDate(t)).toBe(d); expect(newYorkDate(t - 1)).not.toBe(d); }
});
