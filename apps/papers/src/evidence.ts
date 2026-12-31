import type { Paper } from "./types.ts";

/** Kinds of study that can show about the same amount, from the most to the least. */
export const KINDS: { id: string; name: string; types: string[] }[] = [
  { id: "pooled", name: "Pooled analyses and systematic reviews", types: ["Meta-analysis", "Systematic review"] },
  { id: "trials", name: "Randomized trials", types: ["Randomized trial"] },
  { id: "natural", name: "Natural experiments and other trials", types: ["Natural experiment", "Non-randomized trial"] },
  { id: "observed", name: "Studies that observe, survey or analyze records", types: ["Cohort study", "Case-control study", "Survey or cross-sectional study", "Benchmark or data analysis"] },
  { id: "other", name: "Lab work, models, overviews and other kinds", types: [] },
];
export const SIDES = ["supports", "mixed", "opposes"] as const;
type Side = (typeof SIDES)[number];
export interface SplitRow { id: string; name: string; supports: string[]; mixed: string[]; opposes: string[] }
export interface Split { rows: SplitRow[]; counts: Record<Side, number>; tested: number; unclear: number; retracted: number; unread: number; lead: string; notes: string[] }

export const people = (p: Paper) => { const w = p.cells.who, t = p.cells.type?.value ?? ""; return w?.n && (w.unit ? w.unit === "people" : !/^(Meta-analysis|Systematic review|Lab or animal study|Benchmark or data analysis|Model or simulation)$/.test(t)) ? w.n : 0; };
export const list = (l: string[]) => (l.length < 2 ? l.join("") : `${l.slice(0, -1).join(", ")} and ${l.at(-1)}`);
const sides = (n: Record<Side, number>) => list([n.supports && `${n.supports} ${n.supports === 1 ? "supports" : "support"} it`, n.opposes && `${n.opposes} ${n.opposes === 1 ? "opposes" : "oppose"} it`, n.mixed && `${n.mixed} ${n.mixed === 1 ? "is" : "are"} mixed`].filter((x): x is string => !!x));

/**
 * How the studies in the table divide on the statement, by kind of study. Everything here is counted from the table, never
 * written by Claude. Retracted and hidden papers don't count.
 */
export function splitOf(papers: Paper[], names: Record<string, string>, overlap: Record<string, string[]> = {}): Split {
  const shown = papers.filter((p) => !p.hidden), good = shown.filter((p) => !p.retracted), side = (p: Paper) => p.cells.stance?.value as Side | "unclear" | undefined, tests = good.filter((p) => SIDES.includes(side(p) as Side));
  const kind = (p: Paper) => KINDS.find((k) => k.types.includes(p.cells.type?.value ?? "")) ?? KINDS.at(-1)!;
  const rows = KINDS.map((k): SplitRow => { const l = tests.filter((p) => kind(p) === k).sort((a, b) => people(b) - people(a)), of = (s: Side) => l.filter((p) => side(p) === s).map((p) => p.id); return { id: k.id, name: k.name, supports: of("supports"), mixed: of("mixed"), opposes: of("opposes") }; }).filter((r) => SIDES.some((s) => r[s].length));
  const count = (r: SplitRow[]) => Object.fromEntries(SIDES.map((s) => [s, r.reduce((n, x) => n + x[s].length, 0)])) as Record<Side, number>, counts = count(rows);
  const notes: string[] = [], best = rows[0], most = best && count([best]), n = tests.length;
  if (best && rows.length > 1 && best.id !== "other") notes.push(`Of the strongest kind of study here, ${best.name[0]!.toLowerCase()}${best.name.slice(1)}, ${sides(most!)}.`);
  if (n > 0 && n < 5) notes.push("With so few studies, how they split says little.");
  else if (n) notes.push("A count isn't a verdict, because one large, careful study can outweigh several small ones.");
  const twice = tests.filter((p) => kind(p).id === "pooled" && (overlap[p.id] ?? []).some((id) => tests.some((x) => x.id === id && x !== p))).map((p) => names[p.id]!);
  if (twice.length) notes.push(`${list(twice)} ${twice.length === 1 ? "pools earlier studies and cites" : "pool earlier studies and cite"} others in this table, so the same results may be counted twice.`);
  const pre = tests.filter((p) => p.preprint).length, warned = tests.filter((p) => p.concern).length, say = (k: number, one: string, many: string) => (k === 1 ? `One of these ${one}` : `${k} of these ${many}`);
  if (pre) notes.push(`${say(pre, "is a preprint or working paper, which other researchers haven't", "are preprints or working papers, which other researchers haven't")} checked yet.`);
  if (warned) notes.push(`${say(warned, "carries a formal warning from its journal", "carry a formal warning from their journals")}.`);
  return { rows, counts, tested: n, unclear: good.filter((p) => side(p) === "unclear").length, retracted: shown.length - good.length, unread: good.filter((p) => !side(p)).length, lead: n ? `${sides(counts)}.` : "", notes };
}
