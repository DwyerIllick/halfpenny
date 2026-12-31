// Dates and times as people and Claude write them, in the zone that suits each market.
import { DAY, inNewYork, MONTH, type Tab } from "@suite/market-data";

/** Unix seconds of a clock time in any zone. The gap is looked up twice, because the first guess can fall on the other side of a change of the clocks. */
export function inZone(date: string, h: number, m: number, zone: string): number {
  const wall = Date.parse(`${date}T00:00:00Z`) / 1000 + h * 3600 + m * 60, f = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
  const shown = (t: number) => { const p: Record<string, number> = {}; for (const x of f.formatToParts(t * 1000)) p[x.type] = Number(x.value); return Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!, p.second!) / 1000; };
  let t = wall; for (let i = 0; i < 2; i++) t += wall - shown(t); return t;
}
/** The zone whose days a candle of this length follows. Shorter candles are shown in the reader's zone. */
export const zoneOf = (tab: Tab, step: number, reader: string) => (step < DAY ? reader : tab === "stocks" || tab === "commodities" ? "America/New_York" : "UTC");

const DATE = /^(\d{4})-(\d{2})(?:-(\d{2}))?$/, TIME = /^(\d{4}-\d{2}-\d{2})[T ](\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?\s*(Z|[+-]\d{2}:?\d{2})?$/;
/** Reads "2025-01-27", "2025-01" or "2025-01-27 10:30". A day or month given as the end counts in full. */
export function readTime(x: unknown, end: boolean, tab: Tab, zone: string): number {
  const s = typeof x === "string" ? x.trim() : "", d = DATE.exec(s), t = TIME.exec(s), stock = tab === "stocks" || tab === "commodities";
  if (t) { const v = t[4] ? Date.parse(`${t[1]}T${t[2]!.padStart(2, "0")}:${t[3]}:00${t[4]}`) / 1000 : inZone(t[1]!, Number(t[2]), Number(t[3]), zone); if (Number.isFinite(v)) return v; }
  if (d) {
    let at = new Date(`${d[1]}-${d[2]}-${d[3] ?? "01"}T00:00:00Z`); const real = !Number.isNaN(at.getTime()) && at.getUTCMonth() + 1 === Number(d[2]);
    if (real) { if (end) at = d[3] ? new Date(at.getTime() + DAY * 1000) : new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1, 1)); const day = at.toISOString().slice(0, 10); return stock ? inNewYork(day) : inZone(day, 0, 0, zone); }
  }
  throw new Error(`“${s.slice(0, 40)}” isn't a date this app can read. Write it as 2025-01-27, or as 2025-01-27 10:30 for a time of day.`);
}
/** One day, a stretch of days or months, or times of day, in words. */
export function stretchName(from: number, to: number, step: number, zone: string): string {
  const say = (t: number) => new Date(t * 1000).toLocaleString("en-US", { timeZone: zone, month: "short", year: "numeric", ...(step >= MONTH ? {} : { day: "numeric" }), ...(step < DAY ? { hour: "numeric", minute: "2-digit" } : {}) });
  const a = say(from), b = say(step >= DAY ? Math.max(from, to - DAY / 2) : to);
  if (step < DAY && a !== b && a.replace(/, [^,]*$/, "") === b.replace(/, [^,]*$/, "")) return `${a} to ${b.split(", ").at(-1)}`;
  return a === b ? a : `${a} to ${b}`;
}
