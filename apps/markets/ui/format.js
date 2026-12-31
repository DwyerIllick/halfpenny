let zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
export const setZone = (z) => { zone = z; };
const memo = new Map();
const fmt = (o) => { const k = zone + JSON.stringify(o); if (!memo.has(k)) memo.set(k, new Intl.DateTimeFormat("en-US", { timeZone: zone, ...o })); return memo.get(k); };
export const date = (t, o) => fmt(o).format(t * 1000);
export const DAY = 86400, MONTH = 30 * DAY;
/** A moment, with only as much detail as the candle size supports. Days begin at midnight in New York or in UTC, and both have the right date in UTC. */
export function when(t, step = 60) {
  if (step >= MONTH) return new Date(t * 1000).toLocaleDateString("en-US", { timeZone: "UTC", month: "long", year: "numeric" });
  if (step >= 86400) return new Date(t * 1000).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" });
  return date(t, { month: "short", day: "numeric", ...(date(t, { year: "numeric" }) === date(Date.now() / 1000, { year: "numeric" }) ? {} : { year: "numeric" }), hour: "numeric", minute: "2-digit" });
}
/** A highlighted span. Daily and longer candles name the last day included, not the midnight after it. */
export function span(from, to, step) {
  const a = when(from, step), b = when(step >= 86400 ? Math.max(from, to - 86400) : to, step);
  if (step < 86400 && date(from, { dateStyle: "short" }) === date(to, { dateStyle: "short" })) return `${a} to ${date(to, { hour: "numeric", minute: "2-digit" })}`;
  return a === b ? a : `${a} to ${b}`;
}
export function price(p, unit) {
  if (p == null) return "";
  if (unit === "probability") return `${(p * 100).toFixed(1)}%`;
  const d = Math.abs(p) >= 10000 ? 0 : Math.abs(p) >= 1 || !p ? 2 : 4;
  return `${p < 0 ? "−" : ""}$${Math.abs(p).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d })}`;
}
/** Oil once cost less than nothing. A percentage of that means nothing, so such a change is given in dollars. */
export const change = (a, b, unit) => (unit === "probability" ? signed((b - a) * 100, " points") : a > 0 && b > 0 ? signed((b / a - 1) * 100, "%") : `${b < a ? "−" : "+"}$${Math.abs(b - a).toFixed(2)}`);
export const signed = (n, u) => { const d = Math.abs(n) < 0.1 ? 2 : 1; return `${n < 0 ? "−" : "+"}${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d })}${u}`; };
