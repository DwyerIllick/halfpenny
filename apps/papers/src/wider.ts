// Looking further than the first table: wide searches judged by written rules, citations, and studies that appear later.
import { newPaper, confirm, fill, firstQuestion, MOST_ROWS, names, say, RunError, type Deps } from "./pipeline.ts";
import { mergeAndRank, same, terms, titleKey } from "./merge.ts";
import * as P from "./prompts.ts";
import type { Candidate, Found, How, Origin, Paper, Pool, PoolNote, Rules, Thread, Verdict, Wide } from "./types.ts";

export const SIZES = [60, 150, 300];
const BATCH = 15, MOST_KEPT = 1500, AT_ONCE = 20;
const line = (x: unknown) => String(x ?? "").replace(/\s+/g, " ").trim().slice(0, 160);
export const cleanRules = (r: any): Rules => { const l = (x: unknown) => (Array.isArray(x) ? x : []).map(line).filter(Boolean).slice(0, 6); return { include: l(r?.include), exclude: l(r?.exclude) }; };
const sameRules = (a: Rules | undefined, b: Rules) => !!a && JSON.stringify([a.include, a.exclude]) === JSON.stringify([b.include, b.exclude]);

export const emptyPool = (): Pool => ({ last: 0, items: [] });
export function noteOf(pool: Pool, rev: number): PoolNote {
  const open = pool.items.filter((c) => !c.added), n = (v?: Verdict) => open.filter((c) => c.verdict === v).length;
  return { rev, total: open.length, keep: n("keep"), maybe: n("maybe"), out: n("out"), unjudged: n(undefined), fresh: open.filter((c) => c.fresh).length };
}
/** Adds papers to the pool, or adds where they came from if they are in it already. Gives back their entries. */
function put(t: Thread, pool: Pool, papers: Found[], from: (p: Found) => Origin[]): Candidate[] {
  const byKey = new Map<string, Candidate>(), keys = (p: Found) => [p.doi && `d${p.doi}`, p.work && `w${p.work}`, p.arxiv && `a${p.arxiv}`, titleKey(p.title).length > 24 && `t${titleKey(p.title)}`].filter((x): x is string => !!x);
  for (const c of pool.items) for (const k of keys(c)) byKey.set(k, c);
  return papers.flatMap((p) => {
    if (t.papers.some((x) => same(x, p))) return [];
    let c = keys(p).map((k) => byKey.get(k)).find((x) => x && same(x, p));
    if (!c) { if (pool.items.length >= MOST_KEPT) return []; c = { ...p, id: `C${++pool.last}`, from: [] }; pool.items.push(c); for (const k of keys(c)) byKey.set(k, c); }
    else delete c.added; // it was in the table once and has been taken out
    for (const o of from(p)) if (!c.from.some((x) => x.how === o.how && x.paper === o.paper)) c.from.push(o);
    return [c];
  });
}

// ---------- wide search ----------
/** Suggests rules for the reader to change. If Claude can't, plain ones are offered. */
export async function suggestRules(t: Thread, d: Deps): Promise<Rules & { queries: string[] }> {
  const question = firstQuestion(t); let j: any = null;
  try { const raw = await say(d, { system: P.RULES, prompt: `${P.asked(question)}\n<claim>${t.claim}</claim>`, model: "sonnet", effort: "low", timeoutMs: 40_000 }); j = JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1)); } catch (e) { d.signal.throwIfAborted(); if (e instanceof RunError && ["limit", "signed-out"].includes(e.kind)) throw e; }
  const r = cleanRules(j), queries = (Array.isArray(j?.queries) ? j.queries : []).map((q: unknown) => line(q).replace(/["()]|\b(?:AND|OR|NOT)\b/g, " ").replace(/\s+/g, " ").trim()).filter(Boolean).slice(0, 4);
  return { include: r.include.length ? r.include : ["It reports results that help answer the question."], exclude: r.exclude, queries: [...new Set<string>([...queries, ...(t.queries ?? [])])].slice(0, 5) };
}
/** The studies whose citations are worth following: read, on the subject and not withdrawn. */
const seedsOf = (t: Thread) => { const good = t.papers.filter((p) => !p.hidden && !p.retracted && (p.doi || p.work)), on = good.filter((p) => ["supports", "opposes", "mixed"].includes(p.cells.stance?.value ?? "")); return (on.length ? on : good).slice(0, 40); };
/** Papers the seeds cite and papers that cite them, with how each is connected. */
async function around(seeds: Paper[], d: Deps): Promise<{ lists: Found[][]; links: Map<string, Origin[]>; failed: boolean }> {
  const links = new Map<string, Origin[]>(), add = (work: string, o: Origin) => { const l = links.get(work) ?? []; l.push(o); links.set(work, l); };
  try {
    const known = await d.library.references(seeds, d.signal), at = new Map(known.map((k) => [k.work, seeds.find((s) => s.work === k.work || (!!k.doi && s.doi === k.doi))?.id]));
    for (const k of known) { const paper = at.get(k.work); if (paper) for (const r of k.refs) if (!at.has(r)) add(r, { how: "cited", paper }); }
    const cited = [...links].sort((a, b) => b[1].length - a[1].length).slice(0, 200).map(([w]) => w), works = [...at.keys()]; if (!works.length) return { lists: [], links, failed: false };
    const [back, most, newest] = await Promise.all([cited.length ? d.library.works(cited, d.signal) : [], d.library.citing(works, "cited", d.signal), d.library.citing(works, "newest", d.signal)]);
    const seen = new Set<string>();
    for (const { paper, refs } of [...most.papers, ...newest.papers]) if (paper.work && !seen.has(paper.work)) { seen.add(paper.work); for (const r of refs) { const id = at.get(r); if (id) add(paper.work, { how: "cites", paper: id }); } }
    const strength = (p: Found) => links.get(p.work ?? "")?.length ?? 0, order = (l: Found[]) => [...l].sort((a, b) => strength(b) - strength(a));
    return { lists: [order(back), order(most.papers.map((x) => x.paper)), order(newest.papers.map((x) => x.paper))], links, failed: false };
  } catch { d.signal.throwIfAborted(); return { lists: [], links, failed: true }; }
}
/**
 * Searches widely, follows the citations of the studies in the table, and has Claude judge each title and abstract by the
 * reader's rules. Nothing joins the table. Running it again with the same rules judges only what hasn't been judged.
 */
export async function searchWidely(t: Thread, rules: Rules, queries: string[], size: number, d: Deps, note: (s: string) => void): Promise<Pool> {
  if (!rules.include.length && !rules.exclude.length) throw new Error("Write at least one rule first.");
  const pool = d.pool.get(t), question = `${firstQuestion(t)} ${t.claim}`; t.rules = rules;
  if (!sameRules(pool.wide, rules)) for (const c of pool.items) if (!c.byReader) { delete c.verdict; delete c.why; delete c.rule; }
  note(`Searching for ${names(queries.map((q) => `“${q}”`))}, and following the citations of the studies here`);
  const [hits, web] = await Promise.all([d.library.search(queries, (t.field as "other") ?? "other", d.signal, undefined, 25_000, true), around(seedsOf(t), d)]);
  let short = 0; const lists = [...hits.map((h) => h.papers), ...web.lists], linked = (p: Found) => web.links.get(p.work ?? "") ?? [];
  const ranked = mergeAndRank(lists, question, { boost: (p) => Math.min(0.8, 0.2 * linked(p).length), short: (n) => { short = n; } }), records = lists.reduce((n, l) => n + l.length, 0);
  if (!records) throw new Error("None of the databases answered. Check your internet connection, then try again.");
  const fresh = ranked.filter((f) => !t.papers.some((p) => same(p, f))), found = new Set(hits.flatMap((h) => h.papers.map((p) => titleKey(p.title))));
  const down = [...new Set([...hits.filter((h) => h.failed && hits.every((x) => x.source !== h.source || x.failed)).map((h) => h.source), ...(web.failed ? ["OpenAlex's citation lists"] : [])])], sources = [...new Set(hits.filter((h) => !h.failed).map((h) => h.source))];
  const chosen = put(t, pool, fresh.slice(0, size), (p) => [...(found.has(titleKey(p.title)) ? [{ how: "search" as const }] : []), ...linked(p).slice(0, 12)]);
  pool.wide = { ...rules, when: Date.now(), queries, sources, down, records, unique: ranked.length + short, known: ranked.length - fresh.length, short, beyond: Math.max(0, fresh.length - size) } satisfies Wide;
  d.pool.set(t, pool); d.changed();
  await judge(t, pool, chosen.filter((c) => !c.verdict), rules, d, note);
  return pool;
}
/** One line from Claude about one paper. Anything that isn't a clear verdict on a paper it was given is dropped. */
export function readVerdict(s: string, batch: Candidate[], rules: Rules): { c: Candidate; verdict: Verdict; why: string; rule?: string } | null {
  let j: any; try { j = JSON.parse(s.trim().replace(/,$/, "")); } catch { return null; }
  const c = batch.find((x) => x.id === j?.id), verdict = String(j?.verdict ?? "").toLowerCase() as Verdict; if (!c || !["keep", "maybe", "out"].includes(verdict)) return null;
  const r = String(j.rule ?? "").toLowerCase().match(/^([ix])(\d+)$/), real = r && Number(r[2]) >= 1 && Number(r[2]) <= (r[1] === "i" ? rules.include : rules.exclude).length;
  return { c, verdict, why: line(j.why), ...(verdict === "out" && real ? { rule: r[0] } : {}) };
}
export async function judge(t: Thread, pool: Pool, items: Candidate[], rules: Rules, d: Deps, note: (s: string) => void): Promise<void> {
  if (!items.length) return;
  let done = 0, failure: unknown = null; note(`Judging ${items.length} titles and abstracts by your rules`);
  await Promise.all(Array.from({ length: Math.ceil(items.length / BATCH) }, (_, i) => items.slice(i * BATCH, i * BATCH + BATCH)).map(async (batch) => {
    const row = (s: string) => { const r = readVerdict(s, batch, rules); if (!r || r.c.verdict) return; r.c.verdict = r.verdict; r.c.why = r.why; if (r.rule) r.c.rule = r.rule; else delete r.c.rule; done++; };
    try {
      let read = 0; const all = await say(d, { system: P.SCREEN, prompt: `${P.asked(firstQuestion(t))}\n${P.rulesBlock(rules)}\n${P.toScreen(batch)}`, model: "haiku", effort: "low", timeoutMs: 150_000 }, (soFar) => { for (let i; (i = soFar.indexOf("\n", read)) >= 0; read = i + 1) row(soFar.slice(read, i)); });
      for (const l of all.split("\n")) row(l);
    } catch (e) { failure ??= e; }
    d.pool.set(t, pool); if (!d.signal.aborted) note(`Judged ${done} of ${items.length}`);
  }));
  d.signal.throwIfAborted();
  if (failure && (!done || failure instanceof RunError && ["limit", "signed-out"].includes(failure.kind))) throw failure;
}

// ---------- one study's citations ----------
export interface Related { ids: string[]; /** How many OpenAlex knows of. */ total: number; how: How }
/** The papers a study cites, the papers that cite it, or papers like it. Claude isn't involved. */
export async function relatedTo(t: Thread, p: Paper, how: "cites" | "cited" | "similar", d: Deps): Promise<Related> {
  const none = new Error("OpenAlex, the database that records citations, has no entry for this paper."); if (!p.doi && !p.work) throw none;
  const me = (await d.library.references([p], d.signal))[0]; if (!me) throw none; p.work ??= me.work;
  let lists: Found[][], total: number;
  if (how === "cites") { const a = await d.library.citing([me.work], "cited", d.signal), b = a.total > a.papers.length ? await d.library.citing([me.work], "newest", d.signal) : { papers: [] }; lists = [a.papers.map((x) => x.paper), b.papers.map((x) => x.paper)]; total = a.total; }
  else { const ids = how === "cited" ? me.refs : me.similar; total = ids.length; lists = ids.length ? [await d.library.works(ids.slice(0, 300), d.signal)] : []; }
  const pool = d.pool.get(t), ranked = mergeAndRank(lists, `${firstQuestion(t)} ${t.claim}`), got = put(t, pool, ranked, () => [{ how, paper: p.id }]);
  d.pool.set(t, pool); d.changed();
  return { ids: got.map((c) => c.id), total, how };
}

// ---------- from the list to the table ----------
/** Reads found papers closely and gives each a row. */
export async function addFound(t: Thread, ids: string[], d: Deps, note: (s: string) => void): Promise<string[]> {
  const pool = d.pool.get(t), want = [...new Set(ids)].flatMap((id) => pool.items.find((c) => c.id === id && !c.added) ?? []);
  if (!want.length) throw new Error("Those papers are no longer in the list.");
  if (want.length > AT_ONCE) throw new Error(`Add at most ${AT_ONCE} papers at a time, because each one is read closely.`);
  if (t.papers.length + want.length > MOST_ROWS) throw new Error(`A table holds at most ${MOST_ROWS} studies.`);
  const added: Paper[] = [];
  for (const c of want) {
    const have = t.papers.find((p) => same(p, c)); if (have) { c.added = have.id; continue; }
    const { from: _f, verdict: _v, why: _w, rule: _r, byReader: _b, added: _a, fresh: _n, id: _i, ...found } = c, p: Paper = { ...newPaper(t, found), picked: true }; added.push(p); t.papers.push(p); c.added = p.id;
  }
  d.pool.set(t, pool); d.changed(); if (!added.length) return [];
  note("Checking the papers for retractions"); await confirm(t, added, d);
  const left = added.filter((p) => t.papers.includes(p)); await fill(t, left, t.columns, d, { first: true, note });
  return left.map((p) => p.id);
}

// ---------- studies that appear later ----------
const key = (p: Found) => p.doi ?? p.arxiv ?? titleKey(p.title).slice(0, 80), day = (ms: number) => new Date(ms).toISOString().slice(0, 10), MONTH = 30 * 86_400_000;
export const SPACING = 20 * 3600_000;
/**
 * Asks OpenAlex for papers on a watched question that weren't there last time, and whether any study in the table has been
 * retracted. The first time only notes what exists already. No Claude is used, so the papers are matched by words and
 * citations and not judged.
 */
export async function lookForNew(t: Thread, d: Deps, now = Date.now()): Promise<{ fresh: number; retracted: string[] }> {
  const w = t.watch; if (!w) return { fresh: 0, retracted: [] };
  // Papers can take months to reach a database, so the search looks back further than the last visit.
  const since = day(Math.min(w.since, now) - 5 * MONTH), seeds = seedsOf(t), first = !w.last;
  const known = seeds.length ? await d.library.references(seeds, d.signal) : [], works = known.map((k) => k.work);
  const [found, citing] = await Promise.all([Promise.all((t.queries?.length ? t.queries : [t.claim || firstQuestion(t)]).slice(0, 2).map((q) => d.library.recent(q, since, d.signal))), works.length ? d.library.citing(works, "newest", d.signal, since) : { papers: [] }]);
  const links = new Map(citing.papers.map((x) => [x.paper.work, x.refs.flatMap((r) => { const k = known.find((y) => y.work === r), p = k && seeds.find((s) => s.work === k.work || (!!k.doi && s.doi === k.doi)); return p ? [{ how: "cites" as const, paper: p.id }] : []; })]));
  const all = mergeAndRank([...found, citing.papers.map((x) => x.paper)], `${firstQuestion(t)} ${t.claim}`), seen = new Set(w.seen), want = terms(`${t.claim || firstQuestion(t)}`);
  const about = (p: Found) => { const text = `${p.title} ${p.abstract}`.toLowerCase(), share = want.length ? want.filter((x) => text.includes(x)).length / want.length : 1; return share >= 0.7 || (share >= 0.5 && (links.get(p.work)?.length ?? 0) > 0); };
  const fresh = first ? [] : all.filter((p) => !seen.has(key(p)) && !p.retracted && about(p)).slice(0, 25);
  const pool = d.pool.get(t), before = new Set(pool.items.map((c) => c.id)), got = put(t, pool, fresh, (p) => [{ how: "new" }, ...(links.get(p.work) ?? []).slice(0, 6)]).filter((c) => !before.has(c.id)); for (const c of got) c.fresh = true;
  t.watch = { since: w.since, last: now, seen: [...new Set([...all.map(key), ...w.seen])].slice(0, 600) };
  const was = new Set(t.papers.filter((p) => p.retracted).map((p) => p.id)); if (!first) await confirm(t, t.papers, d, 3_600_000);
  if (got.length) d.pool.set(t, pool);
  return { fresh: got.length, retracted: t.papers.filter((p) => p.retracted && !was.has(p.id)).map((p) => p.id) };
}
