import { plainError, type ErrorKind, type RunEvent, type RunOptions, type Usage } from "@suite/engine";
import { cites, guard, strengthOf } from "./answers.ts";
import { excerpt, jatsSections, passagesFor, pdfSections, pdfText } from "./fulltext.ts";
import { combine, mergeAndRank, same, terms } from "./merge.ts";
import { findQuote, numbersIn, strayNumbers, type Source } from "./quotes.ts";
import * as P from "./prompts.ts";
import type { Field, Hits, Library } from "./sources.ts";
import type { Answer, Cell, Column, Found, Paper, Section, Thread } from "./types.ts";

/** What the work needs from outside, so tests can stand in for Claude, the internet and the disk. */
export interface Deps {
  run(o: RunOptions): AsyncIterable<RunEvent>;
  library: Pick<Library, "search" | "check" | "articleXml" | "arxivPdf">;
  texts: { get(t: Thread, p: Paper): Section[] | null; set(t: Thread, p: Paper, s: Section[]): void };
  usage(u: Usage): void;
  /** Something the reader can see has changed. */
  changed(): void;
  signal: AbortSignal;
  effort: "low" | "medium" | "high";
  /** When the plan limit resets, if Claude Code has said. */
  resetsAt?(): number | null;
}
export class RunError extends Error { readonly kind: string; constructor(kind: string, message: string) { super(message); this.kind = kind; } }

const BATCH = 5, WITH_ABSTRACT = 22;
export const KEEP = 10;

/** Runs Claude to the end, passing along the text so far. */
async function say(d: Deps, o: Omit<RunOptions, "signal">, each?: (soFar: string) => void): Promise<string> {
  let text = "";
  for await (const e of d.run({ ...o, signal: d.signal })) {
    if (e.type === "text") { text += e.text; each?.(text); }
    else if (e.type === "usage") d.usage(e.usage);
    else if (e.type === "done") return e.text || text;
    else if (e.type === "error") throw new RunError(e.kind, e.kind === "stopped" ? e.message : plainError(e.kind as ErrorKind, e.message, d.resetsAt?.() ?? null));
  }
  throw new RunError("failed", "Claude closed before answering.");
}

// ---------- planning and searching ----------
export interface Plan { app: boolean; claim: string; field: Field; queries: string[] }
/** If Claude's plan can't be read, the question's own words still make a usable search. */
export function readPlan(raw: string, question: string): Plan {
  let j: any = null; try { j = JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1)); } catch { /* use the question */ }
  const words = (question.match(/[\p{L}\p{N}-]+/gu) ?? []).filter((w) => terms(w).length).slice(0, 4).join(" ") || question.slice(0, 80);
  const queries = [...new Set((Array.isArray(j?.queries) ? j.queries : []).map((q: unknown) => String(q).replace(/["()]|\b(?:AND|OR|NOT)\b/g, " ").replace(/\s+/g, " ").trim().slice(0, 100)).filter(Boolean))].slice(0, 3) as string[];
  return { app: j?.kind === "app", claim: String(j?.claim ?? "").replace(/\s+/g, " ").trim().slice(0, 200), field: ["health", "economics", "computing"].includes(j?.field) ? j.field : "other", queries: queries.length ? queries : [words] };
}
const names = (l: string[]) => (l.length < 2 ? l.join("") : `${l.slice(0, -1).join(", ")} and ${l.at(-1)}`);
function noteSearch(t: Thread, hits: Hits[], unique: number) {
  const all = [...new Set(hits.map((h) => h.source))], down = all.filter((s) => hits.every((h) => h.source !== s || h.failed));
  t.search = { records: t.search.records + hits.reduce((n, h) => n + h.papers.length, 0), unique: t.search.unique + unique, sources: [...new Set([...t.search.sources, ...all.filter((s) => !down.includes(s))])], down };
}
const newPaper = (t: Thread, f: Found): Paper => ({ ...f, id: `P${++t.last}`, read: "none", state: "waiting", cells: {} });

// ---------- reading ----------
/** Everything a quote may come from. */
export const sourcesOf = (p: Paper, full: Section[] | null): Source[] => [{ from: "abstract", sections: p.abstract ? [{ title: "", text: p.abstract }] : [] }, ...(full ? [{ from: "full text" as const, sections: full }] : []), { from: "title", sections: [{ title: "", text: p.title }] }];

async function getText(t: Thread, p: Paper, d: Deps): Promise<Section[] | null> {
  const have = d.texts.get(t, p); if (have) return have;
  if (p.own) return null;
  try {
    let s: Section[] = [];
    const xml = await d.library.articleXml(p, d.signal);
    if (xml) s = jatsSections(xml);
    else { const a = await d.library.arxivPdf(p, d.signal); if (a) { s = pdfSections(await pdfText(a.pdf, 60)); p.license = a.license; } }
    if (s.reduce((n, x) => n + x.text.length, 0) < 2500) return null; // a scan, or only a summary
    d.texts.set(t, p, s); return s;
  } catch { d.signal.throwIfAborted(); return null; } // the abstract still works
}
const DB_TYPES: [RegExp, string][] = [[/^meta-analysis$/, "Meta-analysis"], [/^systematic review$/, "Systematic review"], [/^randomi[sz]ed controlled trial$/, "Randomized trial"], [/^case reports?$/, "Case report"]];
const labelled = (p: Paper): Cell | null => { for (const [re, value] of DB_TYPES) if (p.labels.some((l) => re.test(l))) return { value, quotes: [], label: p.sources.join(" and ") }; return null; };

/** Turns one entry from Claude into a cell, or null when its passages can't be found in the paper. */
export function checkCell(col: Column, x: any, from: Source[]): Cell | null {
  if (!x || typeof x !== "object" || typeof x.v !== "string" || !x.v.trim()) return null;
  const asked = (Array.isArray(x.q) ? x.q : [x.q]).filter((q: unknown): q is string => typeof q === "string" && !!q.trim()).slice(0, 3), quotes = asked.map((q: string) => findQuote(q, from));
  if (!quotes.length || quotes.some((q: unknown) => !q)) return null;
  const good = quotes as Cell["quotes"]; let value = x.v.replace(/\s+/g, " ").trim().slice(0, 400);
  if (col.id === "type") { const v = P.TYPES.find((k) => k.toLowerCase() === value.toLowerCase()); return v ? { value: v, quotes: good } : null; }
  if (col.id === "stance") { value = value.toLowerCase(); return ["supports", "opposes", "mixed", "unclear"].includes(value) ? { value, quotes: good } : null; }
  if (strayNumbers(value, good.map((q) => q.text)).length) return null;
  const n = Number(x.n); return { value, quotes: good, ...(col.id === "who" && Number.isInteger(n) && n > 0 && numbersIn(good.map((q) => q.text).join(" ")).has(n) ? { n } : {}) };
}

/** Reads papers in batches and fills these columns. Rows appear as soon as each one is written. */
export async function fill(t: Thread, papers: Paper[], columns: Column[], d: Deps, o: { first?: boolean; question?: string; note?(s: string): void } = {}): Promise<Set<string>> {
  const offTopic = new Set<string>(); if (!papers.length || !columns.length) return offTopic;
  const texts = new Map<string, Section[] | null>();
  if (o.first) o.note?.(`Looking for open-access full text for ${papers.length} papers`);
  // arXiv asks for three seconds between requests, so only a few papers wait in its line, the ones known to be openly
  // licensed first. The other papers are read meanwhile.
  const open = (p: Paper) => (/^cc|creativecommons|public/i.test(p.license ?? "") ? 0 : 1), size = o.first ? BATCH : 12;
  const line = o.first ? papers.filter((p) => p.arxiv && !p.openFull && !p.own).sort((a, b) => open(a) - open(b)).slice(0, 5) : [], late = new Promise<null>((r) => { setTimeout(() => r(null), 25_000).unref?.(); });
  const gather = async (group: Paper[]): Promise<Paper[][]> => {
    await Promise.all(group.map(async (p) => {
      const s = line.includes(p) || p.openFull ? await Promise.race([getText(t, p, d), late]) : d.texts.get(t, p);
      texts.set(p.id, s); p.read = s ? "full" : "abstract"; if (o.first) p.state = "reading";
    }));
    d.signal.throwIfAborted(); d.changed();
    const order = [...group.filter((p) => texts.get(p.id)), ...group.filter((p) => !texts.get(p.id))], count = Math.ceil(order.length / size);
    return Array.from({ length: count }, (_, i) => order.filter((_, k) => k % count === i)); // long papers are shared out evenly
  };
  const groups = [papers.filter((p) => !line.includes(p)), line].filter((g) => g.length);
  let done = 0; o.note?.(`Reading ${papers.length} papers`);
  let failure: unknown = null;
  await Promise.all(groups.map(async (group) => Promise.all((await gather(group)).map(async (batch) => {
    const seen = new Set<string>();
    const row = (s: string) => {
      let j: any; try { j = JSON.parse(s.trim().replace(/,$/, "")); } catch { return; }
      const p = batch.find((x) => x.id === j?.id); if (!p || seen.has(p.id)) return; seen.add(p.id);
      const from = sourcesOf(p, texts.get(p.id) ?? null);
      for (const c of columns) p.cells[c.id] = checkCell(c, j[c.id], from) ?? (c.id === "type" ? labelled(p) : null);
      if (o.first && j.relevant === false) offTopic.add(p.id);
      // A paper with text always supports at least one cell, so an empty row means the reading went wrong.
      if (o.first && p.abstract && !columns.some((c) => p.cells[c.id]?.quotes.length)) { p.cells = {}; p.state = "failed"; return; }
      p.state = "done"; done++; o.note?.(`Read ${done} of ${papers.length} papers`); d.changed();
    };
    const budget = o.first ? 9000 : 3500;
    const body = batch.map((p) => { const s = texts.get(p.id); return P.paperBlock(p, `${p.abstract ? `[Abstract]\n${p.abstract}\n` : ""}${s ? `${excerpt(s, budget)}${o.first ? "" : `\n${passagesFor(s, terms(columns.map((c) => c.ask).join(" ")), 3).join("\n")}`}` : ""}`); }).join("\n");
    try {
      let read = 0;
      const all = await say(d, { system: P.extractSystem(columns, !!o.first), prompt: `${P.asked(o.question ?? firstQuestion(t))}\n<claim>${t.claim || "Decide from the question."}</claim>\n<papers>\n${body}\n</papers>`, model: "sonnet", effort: "low", timeoutMs: 180_000 },
        (soFar) => { for (let i; (i = soFar.indexOf("\n", read)) >= 0; read = i + 1) row(soFar.slice(read, i)); });
      for (const l of all.split("\n")) row(l);
    } catch (e) { failure ??= e; }
    for (const p of batch) if (!seen.has(p.id) && o.first) p.state = "failed";
    d.changed();
  }))));
  d.signal.throwIfAborted();
  if (failure && (!done || failure instanceof RunError && ["limit", "signed-out"].includes(failure.kind))) throw failure;
  return offTopic;
}
export const firstQuestion = (t: Thread) => (t.items.find((i) => i.type === "question") as { text: string } | undefined)?.text ?? t.title;

/** Asks the databases about these papers again: retractions, volumes, pages. Papers from the reader's PDFs are left alone. */
async function confirm(papers: Paper[], d: Deps) {
  const { found } = await d.library.check(papers.filter((p) => !p.own), d.signal);
  for (const p of papers) for (const f of found) if (f.doi === p.doi && p.doi && same(p, f)) { const { abstract, preprint } = p; Object.assign(p, combine(p, f), { abstract, preprint }); } // the abstract Claude has read stays the one quotes are checked against
}

// ---------- a new question ----------
export async function research(t: Thread, question: string, quick: Answer, deep: Answer, d: Deps): Promise<void> {
  const step = (a: Answer, s: string) => { if (a.activity.at(-1) !== s) a.activity.push(s); d.changed(); };
  let shown: Paper[] = [];
  try {
    step(quick, "Turning your question into searches");
    // Planning is a convenience. If it fails for any reason but the reader's own plan, search with the question's words.
    const raw = await say(d, { system: P.PLAN, prompt: P.asked(question), model: "haiku", effort: "low", timeoutMs: 25_000 }).catch((e) => { if (e instanceof RunError && ["failed", "timeout"].includes(e.kind)) return ""; throw e; });
    const plan = readPlan(raw, question);
    if (plan.app) { t.talk = true; const a: Answer = { ...quick, phase: "reply", activity: [] }; t.items = [...t.items.filter((i) => i !== quick && i !== deep), a]; d.changed(); await chat(question, "", a, d); return; }
    t.claim = plan.claim;
    step(quick, `Searching for ${names(plan.queries.map((q) => `“${q}”`))}`);
    const hits = await d.library.search(plan.queries, plan.field, d.signal), ranked = mergeAndRank(hits.map((h) => h.papers), `${question} ${plan.queries[0]}`);
    noteSearch(t, hits, ranked.length);
    if (!ranked.length) throw new RunError("empty", hits.every((h) => h.failed) ? "None of the databases answered. Check your internet connection, then ask again." : "The databases found no studies with an abstract that match. Try asking with different or fewer words.");
    step(quick, `Found ${t.search.records} records in ${names(t.search.sources)}, ${ranked.length} after removing duplicates`);
    shown = ranked.slice(0, WITH_ABSTRACT).map((f) => newPaper(t, f));
    step(quick, `Reading the abstracts of the top ${shown.length}`);
    const text = await say(d, { system: P.QUICK, prompt: `${P.asked(question)}\n${P.abstracts(shown, 1100)}`, model: "sonnet", effort: "low", timeoutMs: 90_000 }, (s) => { quick.text = guard(s.replace(/\n?\s*\**READ:[\s\S]*$/, ""), shown, true).text; t.papers = shown.filter((p) => quick.text.includes(`[${p.id}]`)); d.changed(); });
    const order = (text.match(/READ:([^\n]*)/)?.[1]?.match(/P\d+/g) ?? []).filter((x, i, l) => l.indexOf(x) === i);
    quick.text = guard(text.replace(/\n?\s*\**READ:[\s\S]*$/, ""), shown).text; quick.status = "done";
    // The table holds what Claude picked plus everything the first answer cites, so no citation is left without a row.
    const cited = cites(quick.text), wanted = [...order.slice(0, KEEP), ...cited], rest = order.length < 4 ? shown.slice(0, KEEP).map((p) => p.id) : [];
    t.papers = [...new Set([...wanted, ...rest])].flatMap((id) => shown.find((p) => p.id === id) ?? []);
    d.changed();
  } catch (e) { fail(quick, e); deep.status = "stopped"; t.items = t.items.filter((i) => i !== deep); d.changed(); return; }

  await deepen(t, question, quick, deep, d);
}
/** The table and the fuller answer. Called again, it reads only the papers that are still unread. */
export async function deepen(t: Thread, question: string, quick: Answer, deep: Answer, d: Deps): Promise<void> {
  const step = (a: Answer, s: string) => { if (a.activity.at(-1) !== s) a.activity.push(s); d.changed(); };
  try {
    step(deep, "Checking the papers for retractions");
    await confirm(t.papers, d);
    const off = new Set<string>(), base = t.columns.filter((c) => !c.own);
    for (let round = 0; round < 2; round++) { // a second try for papers whose first reading failed
      const left = t.papers.filter((p) => p.state !== "done" || (p.abstract && !Object.values(p.cells).some((c) => c?.quotes.length))); if (!left.length) break;
      try { for (const id of await fill(t, left, base, d, { first: true, note: (s) => { step(deep, s); } })) off.add(id); }
      catch (e) { if (!t.papers.some((p) => p.state === "done") || e instanceof RunError && ["limit", "signed-out", "stopped"].includes(e.kind)) throw e; break; }
    }
    const cited = cites(quick.text); t.papers = t.papers.filter((p) => !off.has(p.id) || cited.includes(p.id));
    step(deep, "Comparing the studies and writing the fuller answer");
    const read = t.papers, text = await say(d, { system: P.DEEP, prompt: `${P.asked(question)}\n<claim>${t.claim}</claim>\n${P.tableBlock(read, t.columns)}\n${P.abstracts(read, 900)}\n<first_answer>\n${quick.text}\n</first_answer>`, model: "sonnet", effort: d.effort, timeoutMs: 300_000 },
      (s) => { deep.text = guard(s, read, true).text; d.changed(); });
    deep.text = guard(text, read).text; const st = strengthOf(text, read); if (st) t.strength = st;
    deep.status = "done"; d.changed();
  } catch (e) { fail(deep, e); d.changed(); }
}
function fail(a: Answer, e: unknown) {
  const stopped = (e as RunError).kind === "stopped" || (e as Error).name === "AbortError";
  a.status = stopped ? "stopped" : "error"; if (!stopped) a.error = (e as Error).message || "Something went wrong.";
}

// ---------- about the app ----------
export async function chat(question: string, talk: string, a: Answer, d: Deps): Promise<void> {
  try { a.text = await say(d, { system: P.APP, prompt: `${talk && `<conversation>\n${talk}\n</conversation>\n`}${P.asked(question)}`, model: "sonnet", effort: "low", timeoutMs: 90_000 }, (s) => { a.text = s; d.changed(); }); a.status = "done"; d.changed(); }
  catch (e) { fail(a, e); d.changed(); }
}

// ---------- follow-up questions ----------
export async function reply(t: Thread, question: string, talk: string, a: Answer, d: Deps): Promise<void> {
  const words = terms(question);
  const prompt = (extra = "") => {
    const seen = t.papers.filter((p) => !p.hidden && p.state !== "waiting"), parts = seen.map((p) => { const s = d.texts.get(t, p); return s ? P.paperBlock(p, passagesFor(s, words).join("\n")) : ""; }).filter(Boolean);
    return `${P.tableBlock(seen, t.columns)}\n${P.abstracts(seen, 900)}\n${parts.length ? `Passages from the full texts that share words with the question:\n<papers>\n${parts.join("\n")}\n</papers>\n` : ""}<conversation>\n${talk}\n</conversation>\n${extra}${P.asked(question)}`;
  };
  const answer = async (p: string) => say(d, { system: P.REPLY, prompt: p, model: "sonnet", effort: d.effort === "high" ? "medium" : "low", timeoutMs: 180_000 }, (s) => { a.text = "SEARCH:".startsWith(s.trimStart().slice(0, 7)) ? "" : guard(s, t.papers, true).text; d.changed(); });
  try {
    a.activity.push("Looking through the papers in the table"); d.changed();
    let text = await answer(prompt());
    const want = text.match(/^\s*SEARCH:\s*(.+)/)?.[1];
    if (want) {
      a.text = ""; const queries = want.split("|").map((q) => q.trim().slice(0, 100)).filter(Boolean).slice(0, 2);
      a.activity.push(`Searching for ${names(queries.map((q) => `“${q}”`))}`); d.changed();
      const hits = await d.library.search(queries, "other", d.signal), ranked = mergeAndRank(hits.map((h) => h.papers), `${question} ${queries[0]}`), fresh = ranked.filter((f) => !t.papers.some((p) => same(p, f))).slice(0, 5).map((f) => newPaper(t, f));
      noteSearch(t, hits, ranked.length);
      if (fresh.length) {
        t.papers.push(...fresh); d.changed(); await confirm(fresh, d);
        const off = await fill(t, fresh, t.columns, d, { first: true, question: `${firstQuestion(t)} ${question}`, note: (s) => { a.activity.push(s); d.changed(); } });
        t.papers = t.papers.filter((p) => !off.has(p.id));
      }
      const added = fresh.filter((p) => t.papers.includes(p)).map((p) => p.id);
      a.activity.push(added.length ? `Added ${added.length} ${added.length === 1 ? "paper" : "papers"} to the table` : "The search found nothing new"); d.changed();
      text = await answer(prompt(`${P.REPLY_AGAIN.replace("{new}", added.join(", ") || "none")}\n`));
    }
    a.text = guard(text.replace(/^\s*SEARCH:.*$/m, ""), t.papers).text || "The papers here don't answer that, and a search found no others that do. Try asking it in different words."; a.status = "done"; d.changed();
  } catch (e) { fail(a, e); d.changed(); }
}
