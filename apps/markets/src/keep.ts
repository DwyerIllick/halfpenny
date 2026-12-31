// What may be written to disk. Some sources allow their prices, and anything worked out from them, only in memory while the app is open. An answer that used them is therefore left out of the saved conversation. The question and the dates
// are the reader's own, so they stay, and the app can look again.
import { WELL_KNOWN, type Instrument } from "@suite/market-data";
import type { Answer, Thread } from "./types.ts";

/** A stock as it may be saved: its symbol, and a name only if that is in the app's own list. */
export const bare = (i: Instrument): Instrument => { if (i.tab !== "stocks") return i; const known = WELL_KNOWN.find((w) => w.id === i.id); return { tab: "stocks", id: i.id, symbol: i.symbol, name: known?.name ?? i.symbol, unit: "usd" }; };
/** The conversation as it goes to disk. */
export function stored(t: Thread): object {
  if (!t.items.some((i) => i.type === "answer" && i.restricted)) return { ...t };
  const { move, plainTitle, ...rest } = t;
  return { ...rest, title: plainTitle ?? t.title, items: t.items.map((i): Thread["items"][number] => (i.type === "answer" && i.restricted ? { type: "answer", phase: i.phase, text: "", status: "done", activity: [], gone: true } as Answer : i)),
    ...(move ? { move: { instrument: bare(move.instrument), from: move.from, to: move.to, viewFrom: move.viewFrom, viewTo: move.viewTo, facts: "" } } : {}) };
}
/** JSON.stringify asks an object for toJSON before it writes it, so every save goes through stored(). The window still gets the whole conversation. */
export function guard(t: Thread): Thread { return Object.defineProperty(t, "toJSON", { enumerable: false, configurable: true, value: () => stored(t) }); }

const num = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x), str = (x: unknown): x is string => typeof x === "string";
/** Repairs a conversation from a damaged or much older file, so that one bad entry can't keep the whole list from showing. */
export function mend(t: any, good: (i: any) => Instrument): void {
  if (!str(t.title)) t.title = "Untitled"; if (!num(t.when)) t.when = 0;
  t.items = t.items.filter((i: any) => i && typeof i === "object" && (i.type === "question" || i.type === "answer"));
  for (const i of t.items) {
    if (!str(i.text)) i.text = ""; if (i.type !== "answer") continue;
    if (!Array.isArray(i.activity)) i.activity = []; i.activity = i.activity.filter(str); if (!str(i.phase)) i.phase = "reply"; if (!["done", "stopped", "error"].includes(i.status)) i.status = "stopped";
    const f = i.findings; if (f && (typeof f !== "object" || !Array.isArray(f.causes) || !str(f.verdict))) i.findings = null; else if (f) { f.causes = f.causes.filter((c: any) => c && str(c.title) && str(c.publishedAt) && str(c.source)); if (!Array.isArray(f.checked)) f.checked = []; }
  }
  if (!t.move) { delete t.move; return; }
  try { const m = t.move; if (![m.from, m.to, m.viewFrom, m.viewTo].every(num) || m.to <= m.from || m.viewTo <= m.viewFrom) throw 0; m.instrument = good(m.instrument); if (!str(m.facts)) m.facts = ""; } catch { delete t.move; }
}
