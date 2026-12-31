// Works out what changed between two reports by comparing their real paragraphs. No model is involved in finding the changes.
import type { Block } from "./clean.ts";
import { headingKey, type Section } from "./sections.ts";

export type Op = [kind: 0 | 1 | -1, text: string]; // 0 the same, 1 added, -1 removed
export interface Change {
  kind: "same" | "reworded" | "added" | "removed";
  /** Block numbers in the newer and the earlier report. */
  now: number | null; was: number | null;
  ops?: Op[];
  /** Rows of a table that differ, matched by their first cell. */
  rows?: { now: string | null; was: string | null }[];
  /** Only dates, years or the numbering changed. */
  minor?: boolean;
  /** The same paragraph stands in a different part of the other report, so it wasn't really added or removed. */
  moved?: boolean;
}
export interface Comparison { changes: Change[]; counts: { same: number; reworded: number; added: number; removed: number; minor: number; moved: number } }
export interface Span { from: number; to: number }

const tokens = (s: string) => s.match(/\s+|[$€£¥]?\d[\d,]*(?:\.\d+)?%?|[\p{L}\p{M}]+(?:['’][\p{L}]+)*|[^\s]/gu) ?? [];
const squash = (s: string) => s.toLowerCase().replace(/[‐‑‒–—−]/g, "-").replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[\s|^]+/g, " ").trim();
const bag = (s: string) => { const m = new Map<string, number>(); for (const w of s.toLowerCase().match(/[\p{L}\d][\p{L}\d.,'’]*[\p{L}\d]|[\p{L}\d]/gu) ?? []) m.set(w, (m.get(w) ?? 0) + 1); return m; };
const total = (m: Map<string, number>) => { let n = 0; for (const v of m.values()) n += v; return n; };

/** Word-by-word differences by longest common subsequence. Very long pairs are shown as replaced. */
export function diffWords(was: string, now: string): Op[] {
  const a = tokens(was), b = tokens(now); let s = 0, e = 0;
  while (s < a.length && s < b.length && a[s] === b[s]) s++;
  while (e < a.length - s && e < b.length - s && a[a.length - 1 - e] === b[b.length - 1 - e]) e++;
  const x = a.slice(s, a.length - e), y = b.slice(s, b.length - e), out: Op[] = [];
  const add = (k: 0 | 1 | -1, t: string) => { if (!t) return; const last = out.at(-1); if (last?.[0] === k) last[1] += t; else out.push([k, t]); };
  add(0, a.slice(0, s).join(""));
  if (x.length * y.length > 6_000_000) { add(-1, x.join("")); add(1, y.join("")); }
  else {
    const w = y.length + 1, t = new Uint16Array((x.length + 1) * w);
    for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) t[i * w + j] = x[i] === y[j] ? t[(i + 1) * w + j + 1]! + 1 : Math.max(t[(i + 1) * w + j]!, t[i * w + j + 1]!);
    let i = 0, j = 0;
    while (i < x.length || j < y.length) {
      if (i < x.length && j < y.length && x[i] === y[j]) { add(0, x[i]!); i++; j++; }
      else if (i < x.length && (j >= y.length || t[(i + 1) * w + j]! >= t[i * w + j + 1]!)) add(-1, x[i++]!);
      else add(1, y[j++]!);
    }
  }
  add(0, a.slice(a.length - e).join(""));
  return smooth(out);
}
/** Joins changes separated only by a space, so a replaced phrase reads as one change. */
function smooth(ops: Op[]): Op[] {
  const out: Op[] = []; let del = "", ins = "";
  const flush = () => { if (del) out.push([-1, del]); if (ins) out.push([1, ins]); del = ins = ""; };
  ops.forEach(([k, t], i) => {
    if (k === -1) del += t; else if (k === 1) ins += t;
    else if ((del || ins) && i < ops.length - 1 && /^\s*$/.test(t)) { del += t; ins += t; }
    else { flush(); out.push([0, t]); }
  });
  flush(); return out;
}
const MONTHS = "january|february|march|april|may|june|july|august|september|october|november|december";
const dateless = (s: string) => squash(s).replace(new RegExp(`\\b(${MONTHS})\\s+\\d{1,2}(,\\s*\\d{4})?`, "g"), "D").replace(/\b(19|20)\d\d\b/g, "Y").replace(/\b(fifty-(two|three)|5[23])-?(week)?\b/g, "W").replace(/\b(note|item|page|exhibit)s? \d+[a-z]?\b/g, "$1 N");

export function compare(now: Block[], a: Span, was: Block[], b: Span): Comparison {
  const usable = (l: Block[], s: Span) => { const out: number[] = []; for (let i = s.from; i < s.to; i++) if (l[i] && l[i]!.k !== "img" && l[i]!.text.length > 1) out.push(i); return out; };
  const A = usable(now, a), B = usable(was, b), match = new Map<number, number>(), taken = new Set<number>();
  // The same words, wherever they moved to.
  const exact = new Map<string, number[]>(); for (const j of B) { const k = squash(was[j]!.text); exact.set(k, [...(exact.get(k) ?? []), j]); }
  for (const i of A) { const j = exact.get(squash(now[i]!.text))?.shift(); if (j !== undefined) { match.set(i, j); taken.add(j); } }
  // Then the most similar paragraphs, best pairs first.
  const left = A.filter((i) => !match.has(i)), rest = B.filter((j) => !taken.has(j)), bags = new Map(rest.map((j) => [j, bag(was[j]!.text)])), holds = new Map<string, number[]>();
  for (const [j, m] of bags) for (const w of m.keys()) holds.set(w, [...(holds.get(w) ?? []), j]);
  const pairs: [number, number, number][] = [];
  for (const i of left) {
    const m = bag(now[i]!.text), n = total(m), common = new Map<number, number>();
    for (const [w, c] of m) { const list = holds.get(w)!; if (!list) continue; for (const j of list) common.set(j, (common.get(j) ?? 0) + Math.min(c, bags.get(j)!.get(w)!)); }
    const table = now[i]!.k === "t" || now[i]!.k === "pre";
    for (const [j, c] of common) {
      if ((was[j]!.k === "t" || was[j]!.k === "pre") !== table || (now[i]!.k === "h") !== (was[j]!.k === "h")) continue;
      const alike = table ? labelOverlap(now[i]!.text, was[j]!.text) : (2 * c) / (n + total(bags.get(j)!)), near = 0.04 * (1 - Math.abs((i - a.from) / (a.to - a.from) - (j - b.from) / (b.to - b.from)));
      if (alike >= (n < 12 ? 0.6 : 0.5)) pairs.push([alike + near, i, j]);
    }
  }
  for (const [, i, j] of pairs.sort((x, y) => y[0] - x[0])) if (!match.has(i) && !taken.has(j)) { match.set(i, j); taken.add(j); }

  // An earlier section that runs on far beyond this one is only comparable where the two overlap.
  let B2 = B; if (B.length > 200 && B.length > A.length * 4 && taken.size) { const lo = Math.min(...taken), hi = Math.max(...taken); B2 = B.filter((j) => j >= lo && j <= hi); }
  const elsewhere = (l: Block[], s: Span) => { const set = new Set<string>(); l.forEach((x, i) => { if ((i < s.from || i >= s.to) && x.text.length > 60) set.add(squash(x.text)); }); return set; }, inOld = elsewhere(was, b), inNew = elsewhere(now, a);
  // Put removed paragraphs back where they stood, after the paragraph that came before them.
  const byWas = new Map([...match].map(([i, j]) => [j, i])), gone = new Map<number, number[]>(); let anchor = -1;
  for (const j of B2) { if (byWas.has(j)) anchor = byWas.get(j)!; else gone.set(anchor, [...(gone.get(anchor) ?? []), j]); }
  const changes: Change[] = [], removed = (at: number) => { for (const j of gone.get(at) ?? []) changes.push({ kind: "removed", now: null, was: j, ...(inNew.has(squash(was[j]!.text)) ? { moved: true } : {}) }); };
  removed(-1);
  for (const i of A) {
    const j = match.get(i);
    if (j === undefined) changes.push({ kind: "added", now: i, was: null, ...(inOld.has(squash(now[i]!.text)) ? { moved: true } : {}) });
    else if (squash(now[i]!.text) === squash(was[j]!.text)) changes.push({ kind: "same", now: i, was: j });
    else if (now[i]!.k === "t" || now[i]!.k === "pre") { const rows = tableRows(was[j]!.text, now[i]!.text); changes.push(rows.length ? { kind: "reworded", now: i, was: j, rows, ...(rows.every((r) => r.now && r.was && dateless(r.now) === dateless(r.was)) ? { minor: true } : {}) } : { kind: "same", now: i, was: j }); }
    else changes.push({ kind: "reworded", now: i, was: j, ops: diffWords(was[j]!.text, now[i]!.text), ...(dateless(now[i]!.text) === dateless(was[j]!.text) ? { minor: true } : {}) });
    removed(i);
  }
  return { changes, counts: tally(changes) };
}
function tally(changes: Change[]): Comparison["counts"] {
  const count = (k: Change["kind"]) => changes.filter((c) => c.kind === k && !c.minor && !c.moved).length;
  return { same: count("same"), reworded: count("reworded"), added: count("added"), removed: count("removed"), minor: changes.filter((c) => c.minor).length, moved: changes.filter((c) => c.moved).length };
}
const rowLabel = (r: string) => dateless(r.split(" | ")[0]!.replace(/[:\s]+$/, ""));
const labels = (t: string) => new Set(t.split("\n").map(rowLabel).filter((l) => /[a-z]{2}/.test(l)));
function labelOverlap(x: string, y: string): number { const a = labels(x), b = labels(y); if (!a.size || !b.size) return 0; let n = 0; for (const l of a) if (b.has(l)) n++; return (2 * n) / (a.size + b.size); }
/** Table rows that differ. Rows are paired by label, in order, so each year's figures can be read side by side. */
function tableRows(was: string, now: string): { now: string | null; was: string | null }[] {
  const pool = new Map<string, string[]>(); for (const r of was.split("\n")) pool.set(rowLabel(r), [...(pool.get(rowLabel(r)) ?? []), r]);
  const out: { now: string | null; was: string | null }[] = [];
  for (const r of now.split("\n")) { const o = pool.get(rowLabel(r))?.shift() ?? null; if (o === null ? /\w/.test(r) : squash(o) !== squash(r)) out.push({ now: r, was: o }); }
  for (const l of pool.values()) for (const r of l) if (/\w/.test(r)) out.push({ now: null, was: r });
  return out;
}

/** The same part of the earlier report: the same item, or failing that the most similar heading. */
export function matchSection(s: Section, older: Section[]): Section | null {
  const same = older.find((o) => o.key === s.key); if (same) return same;
  const want = new Set(headingKey(s.title).split(" ").filter((w) => w.length > 2)); let best: Section | null = null, top = 0.6;
  for (const o of older) { const have = new Set(headingKey(o.title).split(" ").filter((w) => w.length > 2)); let n = 0; for (const w of want) if (have.has(w)) n++; const score = (2 * n) / Math.max(1, want.size + have.size); if (score > top) { top = score; best = o; } }
  return best;
}
/** For a highlighted passage: the paragraphs of the earlier report that correspond to it. */
export function narrow(c: Comparison, p: Span): Comparison {
  let first = -1, last = -1;
  c.changes.forEach((x, i) => { if (x.now !== null && x.now >= p.from && x.now < p.to) { if (first < 0) first = i; last = i; } });
  if (first < 0) return { changes: [], counts: tally([]) };
  while (c.changes[last + 1]?.kind === "removed") last++;
  while (c.changes[first - 1]?.kind === "removed") first--;
  const changes = c.changes.slice(first, last + 1);
  return { changes, counts: tally(changes) };
}

/** The changes written out for Claude, biggest first within the budget, then put back in reading order. */
export function describe(x0: Comparison, now: Block[], was: Block[], budget: number, safe: (s: string) => string, [c, e]: [string, string] = ["c", "e"]): { text: string; left: number } {
  const weigh = (x: Change) => (x.minor ? 0.05 : 1) * (x.kind === "reworded" ? (x.ops ? x.ops.filter(([k]) => k).reduce((n, [, t]) => n + t.length + (/\d/.test(t) ? 40 : 0), 0) : Math.min(500, (x.rows?.length ?? 0) * 60)) : Math.min(1500, (now[x.now ?? -1] ?? was[x.was ?? -1])!.text.length));
  const write = (x: Change) => {
    if (x.kind === "added") return `<added>[${c}${x.now}] ${safe(now[x.now!]!.text.slice(0, 3500))}</added>`;
    if (x.kind === "removed") return `<removed>[${e}${x.was}] ${safe(was[x.was!]!.text.slice(0, 3500))}</removed>`;
    if (x.rows) return `<table_changed now="${c}${x.now}" earlier="${e}${x.was}">\n${x.rows.slice(0, 30).map((r) => `now: ${r.now ? safe(r.now) : "(row gone)"}\nearlier: ${r.was ? safe(r.was) : "(no such row)"}`).join("\n")}\n</table_changed>`;
    return `<reworded>\n[${c}${x.now}] ${safe(now[x.now!]!.text.slice(0, 3500))}\n[${e}${x.was}] ${safe(was[x.was!]!.text.slice(0, 3500))}\nchanged words: ${safe((x.ops ?? []).filter(([k]) => k).map(([k, t]) => `${k > 0 ? "+" : "-"}“${t.trim()}”`).join(" ").slice(0, 1200))}\n</reworded>`;
  };
  const list = x0.changes.map((x, i) => ({ x, i })).filter(({ x }) => x.kind !== "same" && !x.minor && !x.moved).sort((p, q) => weigh(q.x) - weigh(p.x)), picked: { i: number; t: string }[] = []; let used = 0;
  for (const { x, i } of list) { const t = write(x); if (used + t.length > budget) continue; used += t.length; picked.push({ i, t }); }
  return { text: picked.sort((p, q) => p.i - q.i).map((p) => p.t).join("\n"), left: list.length - picked.length };
}
