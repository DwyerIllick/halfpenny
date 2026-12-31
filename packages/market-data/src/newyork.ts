// The clock and calendar of the US stock exchanges.
import { DAY, HOUR, MIN } from "./types.ts";

const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
/** What a clock in New York shows, as if it were UTC. */
export function clockInNewYork(t: number): number {
  const p: Record<string, number> = {}; for (const x of parts.formatToParts(t * 1000)) p[x.type] = Number(x.value);
  return Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!, p.second!) / 1000;
}
/** "2025-01-27" in New York at that moment. */
export const newYorkDate = (t: number) => new Date(clockInNewYork(t) * 1000).toISOString().slice(0, 10);

const months = new Map<string, number | null>();
// The month is looked at from the evening before it begins, because in some years the clocks change on November 1.
/** Unix seconds of a clock time in New York on that day. Months without a change of the clocks are remembered, because long histories ask thousands of times. */
export function inNewYork(date: string, hour = 0, minute = 0): number {
  const wall = Date.parse(`${date}T00:00:00Z`) / 1000 + hour * HOUR + minute * MIN, month = date.slice(0, 7);
  if (!months.has(month)) {
    const first = Date.parse(`${month}-01T00:00:00Z`) / 1000, last = first + 33 * DAY, a = first - clockInNewYork(first), b = last - clockInNewYork(last);
    months.set(month, a === b ? a : null);
  }
  const gap = months.get(month);
  if (gap != null) return wall + gap;
  // Standard time is five hours behind UTC and summer time four. Whichever reads back as the same clock time is right.
  return clockInNewYork(wall + 4 * HOUR) === wall ? wall + 4 * HOUR : wall + 5 * HOUR;
}

const iso = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10);
const weekday = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();
const shift = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY * 1000).toISOString().slice(0, 10);
const nth = (y: number, m: number, day: number, n: number) => iso(y, m, 1 + ((day - weekday(iso(y, m, 1)) + 7) % 7) + (n - 1) * 7);
function easter(y: number): string {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451), n = h + l - 7 * m + 114;
  return iso(y, Math.floor(n / 31), (n % 31) + 1);
}
/** A holiday on a Sunday is kept on Monday, and one on a Saturday on the Friday before. */
const kept = (date: string) => (weekday(date) === 0 ? shift(date, 1) : weekday(date) === 6 ? shift(date, -1) : date);
const holidays = new Map<number, Set<string>>();
/** Regular holidays only. The exchanges also close now and then for a storm or a day of mourning, which nobody can work out in advance. */
function closedIn(y: number): Set<string> {
  let s = holidays.get(y);
  if (!s) {
    s = new Set([nth(y, 1, 1, 3), nth(y, 2, 1, 3), shift(easter(y), -2), shift(nth(y, 6, 1, 1), -7), kept(iso(y, 7, 4)), nth(y, 9, 1, 1), nth(y, 11, 4, 4), kept(iso(y, 12, 25))]);
    if (weekday(iso(y, 1, 1)) !== 6) s.add(kept(iso(y, 1, 1))); // New Year's Day on a Saturday isn't made up for
    if (y >= 2022) s.add(kept(iso(y, 6, 19)));
    holidays.set(y, s);
  }
  return s;
}
export const tradingDay = (date: string) => { const w = weekday(date); return w > 0 && w < 6 && !closedIn(Number(date.slice(0, 4))).has(date); };
/** The exchanges close at 1 PM on the day after Thanksgiving, on Christmas Eve and on July 3, when those are trading days. */
const short = (date: string) => /-12-24$|-07-03$/.test(date) || shift(date, -1) === nth(Number(date.slice(0, 4)), 11, 4, 4);

export interface Session { date: string; open: number; close: number }
export const session = (date: string): Session => ({ date, open: inNewYork(date, 9, 30), close: inNewYork(date, short(date) ? 13 : 16) });
/** The trading session that is open now, or else the last one there was. With `settle`, one that opened less than that many seconds ago doesn't count yet. */
export function lastSession(now = Date.now() / 1000, settle = 0): Session {
  for (let date = newYorkDate(now), i = 0; i < 15; i++, date = shift(date, -1)) if (tradingDay(date) && session(date).open + settle <= now) return session(date);
  return session(newYorkDate(now));
}
