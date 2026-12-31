import type { Candle, Instrument, Series } from "@suite/market-data";

export interface Selection { from: number; to: number }
export interface MoveFacts {
  start: { t: number; price: number }; end: { t: number; price: number };
  high: { t: number; price: number }; low: { t: number; price: number };
  /** percent for prices, percentage points for probabilities */
  change: number; changeUnit: "%" | "points";
  /** Share of same-length windows on the visible chart that moved less than this. Null when there are too few to compare. */
  largerThan: number | null;
  /** Largest single-candle steps, biggest first. Research should look hardest at these times. */
  steps: { from: number; to: number; change: number }[];
  volumeRatio: number | null;
  gaps: number;
}
export interface PastItem { question: string; instrument: string; summary: string; when: number }

const delta = (a: number, b: number, unit: Instrument["unit"]) => (unit === "probability" ? (b - a) * 100 : a ? (b / a - 1) * 100 : 0);

export function measure(s: Series, sel: Selection): MoveFacts | null {
  const { candles, step, instrument: { unit } } = s;
  const i0 = candles.findIndex((c) => c.t + step > sel.from);
  // A candle that starts exactly where the highlighted part ends comes after it.
  const i1 = candles.findLastIndex((c) => c.t < sel.to);
  if (i0 < 0 || i1 < i0) return null;
  const inside = candles.slice(i0, i1 + 1);
  const first = inside[0]!, last = inside.at(-1)!;
  const hi = inside.reduce((a, b) => (b.h > a.h ? b : a)), lo = inside.reduce((a, b) => (b.l < a.l ? b : a));
  // Measured from the previous close, so a stock's overnight jump counts as part of the move.
  const base = i0 > 0 ? candles[i0 - 1]!.c : first.o, change = delta(base, last.c, unit);

  const n = inside.length, others: number[] = [];
  for (let i = 0; i + n <= candles.length; i += Math.max(1, Math.floor(n / 4))) {
    if (i + n > i0 && i <= i1) continue; // don't compare the move with itself
    others.push(Math.abs(delta(i ? candles[i - 1]!.c : candles[i]!.o, candles[i + n - 1]!.c, unit)));
  }
  const jump = (c: Candle, prev?: Candle) => delta(prev ? prev.c : c.o, c.c, unit);
  const steps = inside.map((c, k) => ({ from: c.t, to: c.t + step, change: jump(c, candles[i0 + k - 1]) }))
    .sort((a, b) => Math.abs(b.change) - Math.abs(a.change)).slice(0, 5);
  const avg = (cs: Candle[]) => { const v = cs.flatMap((c) => (c.v === null ? [] : [c.v])); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
  const vIn = avg(inside), vOut = avg([...candles.slice(0, i0), ...candles.slice(i1 + 1)]);
  return {
    start: { t: first.t, price: base }, end: { t: last.t + step, price: last.c },
    high: { t: hi.t, price: hi.h }, low: { t: lo.t, price: lo.l },
    change, changeUnit: unit === "probability" ? "points" : "%",
    largerThan: others.length >= 12 ? others.filter((x) => x < Math.abs(change)).length / others.length : null,
    steps, volumeRatio: vIn !== null && vOut ? vIn / vOut : null,
    gaps: inside.filter((c, k) => k && c.t - inside[k - 1]!.t > step * 1.5).length,
  };
}

/** Times are written in the reader's zone, so the answer matches the chart they are looking at. */
export function clock(zone = "UTC") {
  const f = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZoneName: "short" });
  return (t: number) => { const p = Object.fromEntries(f.formatToParts(t * 1000).map((x) => [x.type, x.value])); return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute} ${p.timeZoneName}`; };
}
const num = (p: number, u: Instrument["unit"]) => (u === "probability" ? `${(p * 100).toFixed(1)}%` : p >= 100 ? p.toFixed(2) : p.toPrecision(5));
const signed = (x: number, u: string) => `${x >= 0 ? "+" : ""}${x.toFixed(2)}${u === "%" ? "%" : " percentage points"}`;

/** Everything Claude needs to know about what the user highlighted, in plain text. */
export function packet(s: Series, m: MoveFacts, question: string, past: PastItem[] = [], now = Date.now() / 1000, zone = "UTC"): string {
  const iso = clock(zone);
  const i = s.instrument, u = i.unit;
  const lines = [
    `Today: ${iso(now)}`,
    `Asset: ${i.name} (${i.symbol}), ${i.tab}${i.note ? `. ${i.note}` : ""}`,
    `Highlighted window: ${iso(m.start.t)} to ${iso(m.end.t)}`,
    `Move: ${num(m.start.price, u)} to ${num(m.end.price, u)}, ${signed(m.change, m.changeUnit)}`,
    s.instrument.tab === "stocks" ? "The starting price is the previous close, so the move includes any overnight or weekend jump. News released while the market was closed can be the cause." : "",
    `High ${num(m.high.price, u)} at ${iso(m.high.t)}; low ${num(m.low.price, u)} at ${iso(m.low.t)}`,
    m.largerThan === null ? "Too little surrounding data to say how unusual this is." : `Larger than ${Math.round(m.largerThan * 100)}% of same-length windows on the visible chart.`,
    `Sharpest steps: ${m.steps.map((x) => `${iso(x.from)}, ${signed(x.change, m.changeUnit)} in ${dur(x.to - x.from)}`).join("; ")}`,
    m.volumeRatio === null ? "Trading volume: not available." : `Average volume was ${m.volumeRatio.toFixed(1)} times the rest of the chart.`,
    s.quality === "sampled" ? "Prices are periodic snapshots, so exact highs and lows may be missing." : s.quality === "single" ? "The source gives one price per period, so timing within a period is unknown." : "",
    m.gaps ? `The window has ${m.gaps} gap(s) with no data.` : "",
  ].filter(Boolean);
  const history = past.slice(-6).map((p) => `- ${iso(p.when).slice(0, 10)}, ${p.instrument}: "${p.question}" (${p.summary})`);
  return [
    "<chart_facts>", ...lines, "</chart_facts>",
    ...(history.length ? ["<earlier_questions>", ...history, "</earlier_questions>"] : []),
    "<question>", question.trim() || "Why did the price move like this?", "</question>",
  ].join("\n");
}
const dur = (s: number) => (s >= 86400 ? `${s / 86400} day(s)` : s >= 3600 ? `${s / 3600} hour(s)` : `${s / 60} minute(s)`);
