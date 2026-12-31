import { dialog } from "electron";
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { goodText, JsonFile, newAnswer, SecretStore, startApp, titleFrom, transcript, type Host } from "@suite/desktop";
import { labels } from "./answers.ts";
import { bibtex, cite, csv, ris } from "./cite.ts";
import { splitOf } from "./evidence.ts";
import { pdfSections, pdfText } from "./fulltext.ts";
import { same, titleKey } from "./merge.ts";
import { AGENT, DiskCache, Fetcher, hash } from "./net.ts";
import { ABOUT } from "./about.ts";
import { chat, deepen, fill, fromSaved, MOST_ROWS, reply, research, rewrite, type Deps, type Kit } from "./pipeline.ts";
import { report } from "./report.ts";
import { chatTools } from "./tools.ts";
import { addFound, cleanRules, emptyPool, lookForNew, noteOf, relatedTo, searchWidely, SIZES, SPACING, suggestRules } from "./wider.ts";
import { APP, COLUMNS, DEEP, QUICK, REPLY } from "./prompts.ts";
import { checkOpenAlexKey, cleanDoi, Library } from "./sources.ts";
import type { Answer, Column, Found, Paper, Pool, Saved, Section, Settings, Thread } from "./types.ts";

let host: Host<Settings, Thread>, secrets: SecretStore<"openalex">, library: Library, fullTexts: DiskCache;

// ---------- text of papers ----------
/** Text from the reader's own PDFs is kept beside the questions, apart from the cache, and goes away with its question. */
const ownFile = (t: Thread, p: Paper) => new JsonFile<Section[] | null>(host.data("pdf-text", `${hash(t.id)}-${p.id}.json`), () => null);
const texts: Deps["texts"] = {
  get(t, p) { if (p.own) return ownFile(t, p).read(); const b = fullTexts.get(`2 ${p.pmcid ?? p.arxiv}`); try { return b && JSON.parse(b.toString("utf8")); } catch { return null; } },
  set(t, p, s) { if (p.own) ownFile(t, p).write(s); else if (p.pmcid ?? p.arxiv) fullTexts.set(`2 ${p.pmcid ?? p.arxiv}`, JSON.stringify(s)); },
};
function sweep() {
  const live = new Set(["saved", ...host.threads.list().map((t) => hash(t.id))]);
  for (const dir of ["pdf-text", "found"]) try { for (const f of readdirSync(host.data(dir))) if (!live.has(f.split(/[-.]/)[0]!)) rmSync(host.data(dir, f), { force: true }); } catch { /* none yet */ }
}

// ---------- papers that were found but aren't in the table ----------
/** Only the pools used last stay in memory. */
const pools = new Map<string, Pool>();
const poolFile = (t: Thread) => new JsonFile<Pool>(host.data("found", `${hash(t.id)}.json`), emptyPool);
const pool: Deps["pool"] = {
  get(t) {
    let p = pools.get(t.id); if (p) return p;
    const saved = poolFile(t).read() as any; p = { ...(saved?.wide ? { wide: saved.wide } : {}), items: (Array.isArray(saved?.items) ? saved.items : []).filter((c: any) => typeof c?.id === "string" && typeof c.title === "string" && typeof c.abstract === "string" && Array.isArray(c.authors) && Array.isArray(c.from)), last: 0 } as Pool;
    p.last = Math.max(0, Number(saved?.last) || 0, ...p.items.map((c) => Number(c.id.slice(1)) || 0));
    for (const k of [...pools.keys()].slice(0, -5)) if (!host.threads.find(k)?.busy) pools.delete(k);
    pools.set(t.id, p); return p;
  },
  set(t, p) { if (!host.threads.find(t.id)) return; pools.set(t.id, p); poolFile(t).write(p); t.pool = noteOf(p, (t.pool?.rev ?? 0) + 1); host.threads.save(); host.threads.push(t); },
};

// ---------- saved studies ----------
let kept: Saved[] = [];
const keptFile = () => new JsonFile<Saved[]>(host.data("saved.json"), () => []), keptText = (s: Saved) => new JsonFile<Section[] | null>(host.data("pdf-text", `saved-${s.id}.json`), () => null);
const keepAll = () => { keptFile().write(kept); host.send("saved", kept); };
const keptAs = (p: Found) => kept.find((s) => same(s.paper, p) || (!!(p as Paper).own && (p as Paper).own!.file === s.paper.own?.file && s.paper.title === p.title));
function keepStudy(t: Thread, p: Paper, on: boolean) {
  const have = keptAs(p); if (on === !!have) return;
  if (have) return forget(have.id);
  if (kept.length >= 500) throw new Error("The saved list holds at most 500 studies. Take some out first.");
  const s: Saved = { id: crypto.randomUUID(), when: Date.now(), paper: structuredClone({ ...p, hidden: false }), from: { id: t.id, title: t.title } };
  if (p.own) { const x = texts.get(t, p); if (x) keptText(s).write(x); }
  kept.unshift(s); keepAll();
}
function forget(id: unknown) { const s = kept.find((x) => x.id === id); if (!s) return; rmSync(keptText(s).file, { force: true }); kept = kept.filter((x) => x !== s); keepAll(); }
/** A new question answered only from saved studies. They are read again, because the old entries answered another question. */
function askSaved(ids: unknown, question: string): Thread {
  const want = (Array.isArray(ids) ? ids : []).flatMap((id) => kept.find((s) => s.id === id) ?? []); if (!want.length) throw new Error("Choose at least one saved study.");
  if (want.length > 25) throw new Error("Choose at most 25 studies, because each one is read closely.");
  const deep = newAnswer("deep") as Answer, t = blank(question); t.saved = true; t.items = [{ type: "question", text: question }, deep];
  for (const s of want) { const { cells: _c, hidden: _h, copy: _y, ...rest } = structuredClone(s.paper), p: Paper = { ...rest, id: `P${++t.last}`, read: "none", state: "waiting", cells: {}, picked: true }; if (p.own) { const x = keptText(s).read(); if (x) texts.set(t, p, x); } t.papers.push(p); }
  const signal = host.threads.begin(t); void fromSaved(t, question, deep, deps(t, signal)).catch(console.error).finally(() => host.threads.finish(t));
  return t;
}

// ---------- work ----------
/** Finished work is written to disk every few seconds, so little is lost if the computer stops in the middle. */
let saved = 0; const keep = () => { if (Date.now() - saved > 8000) { saved = Date.now(); host.threads.save(); } };
/** Preferences are for what the reader reads. Runs that only fill in the table or plan a search go without them. */
const runFor = (t: Thread): Deps["run"] => (o) => { const q = t.items.findLast((i) => i.type === "question")?.text ?? ""; return host.claude([QUICK, REPLY, APP].includes(o.system) ? q : undefined)([QUICK, REPLY, APP, DEEP].includes(o.system) ? o : { ...o, plain: true }); };
const deps = (t: Thread, signal: AbortSignal): Deps => ({ run: runFor(t), library, texts, pool, usage: (u) => { host.noteUsage(u); host.threads.resetsAt = u.resetsAt ?? host.threads.resetsAt; }, changed: () => { host.threads.push(t); keep(); }, signal, effort: host.settings().thinking, resetsAt: () => host.threads.resetsAt });
const mustFind = (id: unknown) => { const t = host.threads.find(id); if (!t) throw new Error("That question no longer exists."); return t; };
const paperIn = (t: Thread, id: unknown) => { const p = t.papers.find((x) => x.id === id); if (!p) throw new Error("That paper is no longer in the table."); return p; };

const blank = (question: string): Thread => ({ id: crypto.randomUUID(), title: titleFrom(question, 90), when: Date.now(), busy: false, items: [], claim: "", papers: [], columns: [...COLUMNS], progress: "", search: { records: 0, unique: 0, sources: [], down: [] }, last: 0 });
/** The tools Claude has while it answers a follow-up. They do what the buttons do. */
function kitFor(t: Thread, question: string, d: Deps): Kit {
  const show = (name: string, args: object = {}) => host.perform(name, { ...args, thread: t.id });
  return {
    tools: (jobs, more) => chatTools(t, {
      d, question, show, hide: (p, on) => hide(t, p, on), keep: (p, on) => keepStudy(t, p, on), watch: (on) => setWatch(t, on),
      async export(kind) { const r = await show("order").catch(() => null); shownPapers(t, r?.shown); void exportTable(t.id, kind, r?.shown).catch((e: Error) => { t.notice = e.message; host.threads.push(t, true); }); },
      column(text) { const c = makeColumn(t, text); t.columns.push(c); return { id: c.id, title: c.title, done() { if (!t.papers.some((p) => c.id in p.cells)) t.columns = t.columns.filter((x) => x !== c); } }; },
    }, jobs, more),
    async screen() { const r = await show("look"); return r?.open ? `On screen: study ${r.open} is open${r.col ? `, at the entry ${r.col}` : ""}. "This study" means that one.\n` : ""; },
  };
}
function ask(id: unknown, question: string): Thread {
  const old = id == null ? null : mustFind(id), t: Thread = old ?? blank(question);
  const signal = host.threads.begin(t), talk = transcript(t.items), d = deps(t, signal); sweep(); delete t.problem;
  // If the first question never found any papers, asking again starts over.
  const again = old && (t.papers.length > 0 || t.saved);
  if (old && t.talk) { const a = newAnswer("reply") as Answer; t.items.push({ type: "question", text: question }, a); void chat(question, talk, a, d).catch(console.error).finally(() => host.threads.finish(t)); }
  else if (again) { const a = newAnswer("reply") as Answer; t.items.push({ type: "question", text: question }, a); void reply(t, question, talk, a, d, kitFor(t, question, d)).catch(console.error).finally(() => host.threads.finish(t)); }
  else { const quick = newAnswer("quick") as Answer, deep = newAnswer("deep") as Answer; t.items = [{ type: "question", text: question }, quick, deep]; t.title = titleFrom(question, 90); void research(t, question, quick, deep, d).catch(console.error).finally(() => host.threads.finish(t)); }
  host.threads.save(); return t;
}
/** Finishes a fuller answer that stopped early, such as when the plan limit was reached. */
function finishAnswer(id: unknown): Thread {
  const t = mustFind(id), at = t.items.findIndex((i) => i.type === "answer" && i.phase === "deep"), deep = t.items[at] as Answer | undefined, before = t.items[at - 1], quick = before?.type === "answer" ? before : null, q = t.items[0];
  if (!deep || q?.type !== "question" || deep.status === "done") throw new Error("That answer is already finished.");
  const signal = host.threads.begin(t); delete deep.error; Object.assign(deep, { status: "working", text: "", activity: [], since: Date.now() });
  void deepen(t, q.text, quick, deep, deps(t, signal)).catch(console.error).finally(() => host.threads.finish(t));
  return t;
}
/** Work that changes the table but isn't a question. */
function onTable(t: Thread, start: string, work: (d: Deps, note: (s: string) => void) => Promise<unknown>): Thread {
  const signal = host.threads.begin(t); t.progress = start; delete t.problem;
  void work(deps(t, signal), (s) => { t.progress = s; host.threads.push(t); })
    .catch((e: Error & { kind?: string }) => { if (!signal.aborted) t.problem = e.message || "Something went wrong."; })
    .finally(() => { t.progress = ""; for (const p of t.papers) if (p.state === "reading") p.state = "waiting"; host.threads.finish(t); });
  return t;
}
function makeColumn(t: Thread, text: string): Column {
  if (!t.papers.length) throw new Error("There are no papers in the table yet.");
  if (t.columns.filter((c) => c.own).length >= 6) throw new Error("A table can hold six columns of your own. Remove one first.");
  return { id: `c${Math.max(0, ...t.columns.map((x) => (x.own ? Number(x.id.slice(1)) : 0))) + 1}`, title: titleFrom(text[0]!.toUpperCase() + text.slice(1), 46), ask: text, own: true };
}
function addColumn(id: unknown, text: string): Thread {
  const t = mustFind(id), c = makeColumn(t, text);
  return onTable(t, `Filling in “${c.title}”`, async (d) => {
    t.columns.push(c);
    try { await fill(t, t.papers.filter((p) => p.state === "done" && !p.hidden), [c], d); }
    finally { if (!t.papers.some((p) => c.id in p.cells)) t.columns = t.columns.filter((x) => x !== c); }
  });
}
async function addPdf(id: unknown): Promise<Thread | null> {
  const t = mustFind(id); if (t.busy) throw new Error("Wait for the current answer to finish, or stop it first.");
  const w = host.window(), o = { title: "Choose a PDF of a paper", properties: ["openFile" as const], filters: [{ name: "PDF", extensions: ["pdf"] }] }, r = await (w ? dialog.showOpenDialog(w, o) : dialog.showOpenDialog(o)), file = r.filePaths[0];
  if (r.canceled || !file) return null;
  if (statSync(file).size > 60e6) throw new Error("That PDF is larger than 60 MB, which is too large to read here.");
  const raw = await pdfText(readFileSync(file)), sections = pdfSections(raw), start = raw.slice(0, 9000);
  if (sections.reduce((n, s) => n + s.text.length, 0) < 500) throw new Error("There is no text in that PDF. It may be a scan, which this app can't read.");
  // Look the paper up by the DOI or arXiv number printed on it, so its citation comes from a database. The title must also match.
  const doi = cleanDoi(start.match(/10\.\d{4,9}\/[^\s"<>]+/)?.[0]), arxiv = start.match(/arXiv:(\d{4}\.\d{4,5})/i)?.[1];
  const fits = (f: Found | null): f is Found => !!f && titleKey(f.title).length > 10 && titleKey(start).includes(titleKey(f.title));
  let found = arxiv ? await library.byArxiv(arxiv).catch(() => null) : null; if (!fits(found) && doi) found = await library.byDoi(doi).catch(() => null);
  const matched = fits(found);
  const name = path.basename(file).slice(0, 120), abstract = (sections.find((s) => /abstract/i.test(s.title))?.text ?? "").slice(0, 3000);
  const about: Found = matched ? { ...found!, abstract: found!.abstract || abstract } : { title: name.replace(/\.pdf$/i, ""), authors: [], year: null, venue: "", labels: [], abstract, url: "", sources: [], cited: null, preprint: false, retracted: false };
  return onTable(t, `Reading ${name}`, async (d, note) => {
    let p = t.papers.find((x) => (matched ? same(x, about) : x.own?.file === name && !x.own.matched));
    if (!p) { if (t.papers.length >= MOST_ROWS) throw new Error(`A table holds at most ${MOST_ROWS} studies.`); p = { ...about, id: `P${++t.last}`, read: "none", state: "waiting", cells: {} }; t.papers.push(p); }
    p.own = { file: name, matched }; p.hidden = false; delete p.copy; texts.set(t, p, sections); note(`Reading ${name}`);
    await fill(t, [p], t.columns, d, { first: true });
  });
}
/** Reads what was left unread, and fills the reader's own columns where a study has no entry yet. */
const readRest = (id: unknown) => {
  const t = mustFind(id), left = t.papers.filter((p) => p.state !== "done" && !p.hidden);
  return onTable(t, "Reading the remaining papers", async (d, note) => {
    await fill(t, left, t.columns, d, { first: true, note });
    for (const c of t.columns.filter((x) => x.own)) await fill(t, t.papers.filter((p) => p.state === "done" && !p.hidden && !(c.id in p.cells)), [c], d, { note });
  });
};
const hide = (t: Thread, p: Paper, on: boolean) => { p.hidden = on; host.threads.save(); host.threads.push(t, true); };

// ---------- looking further ----------
const wide = (id: unknown, rules: unknown, queries: unknown, size: unknown) => {
  const t = mustFind(id), r = cleanRules(rules), q = (Array.isArray(queries) ? queries : []).map((x) => goodText(x, 100)).filter(Boolean).slice(0, 5), n = SIZES.includes(Number(size)) ? Number(size) : SIZES[0]!;
  if (!r.include.length && !r.exclude.length) throw new Error("Write at least one rule first."); if (!q.length) throw new Error("Write at least one search first.");
  return onTable(t, "Searching more widely", (d, note) => searchWidely(t, r, q, n, d, note));
};
const quietly = <T,>(t: Thread, f: (d: Deps) => Promise<T>) => f(deps(t, AbortSignal.timeout(60_000)));
/** Turning it on notes what exists already, so only later papers count as new. */
function setWatch(t: Thread, on: boolean) {
  if (!on) delete t.watch;
  else if (!t.watch) { if (host.threads.list().filter((x) => x.watch).length >= 12) throw new Error("Twelve questions are being watched already. Stop watching one first."); t.watch = { since: Date.now(), last: 0, seen: [] }; const d = deps(t, AbortSignal.timeout(90_000)); void lookForNew(t, d).catch((e) => console.log("The first look didn't work and will be tried again:", (e as Error).message)).finally(() => host.threads.save()); }
  host.threads.save(); host.threads.push(t, true);
}
/** Looks once a day for each watched question while the app is open. */
let looking = false;
async function look() {
  if (looking) return; looking = true;
  try {
    for (const t of host.threads.list().filter((x) => x.watch && Date.now() - x.watch.last > SPACING)) {
      if (t.busy || !host.threads.find(t.id)) continue;
      const signal = host.threads.begin(t); t.progress = "Looking for new studies"; host.threads.push(t);
      try {
        const names = labels(t.papers), r = await lookForNew(t, deps(t, signal));
        if (r.retracted.length) t.notice = `${r.retracted.map((x) => names[x] ?? "A study").join(" and ")} ${r.retracted.length === 1 ? "has" : "have"} been retracted since you last looked. The answer may lean on ${r.retracted.length === 1 ? "it" : "them"}, so it is worth writing again.`;
      } catch { /* no internet or no searches left: it is tried again next time */ } finally { t.progress = ""; host.threads.finish(t); }
    }
  } finally { looking = false; }
}

const KINDS: Record<string, [string, string]> = { csv: ["CSV spreadsheet", "csv"], bibtex: ["BibTeX", "bib"], ris: ["RIS", "ris"], report: ["Word document", "docx"] };
/** The studies in the order on screen. Without an order, all that aren't hidden. */
function shownPapers(t: Thread, order: unknown): Paper[] {
  const shown = t.papers.filter((p) => !p.hidden), papers = Array.isArray(order) ? order.flatMap((id) => shown.find((p) => p.id === id) ?? []) : shown;
  if (!papers.length) throw new Error("There are no studies on screen to export. Show some first."); return papers;
}
async function saveAs(title: string, kind: string, content: () => string | Buffer): Promise<string | null> {
  const [name, ext] = KINDS[kind]!, o = { title: "Save the file", defaultPath: `${title.replace(/[^\p{L}\p{N} -]/gu, "").trim().slice(0, 60).trim() || "papers"}.${ext}`, filters: [{ name, extensions: [ext] }] };
  const w = host.window(), r = await (w ? dialog.showSaveDialog(w, o) : dialog.showSaveDialog(o)); if (r.canceled || !r.filePath) return null;
  try { writeFileSync(r.filePath, content()); } catch (e) { throw new Error(["EACCES", "EPERM", "EROFS"].includes((e as NodeJS.ErrnoException).code ?? "") ? "That folder can't be written to. Choose another one." : (e as NodeJS.ErrnoException).code === "EBUSY" ? "That file is open in another program. Close it there, then try again." : `The file couldn't be saved. ${(e as Error).message}`); }
  return path.basename(r.filePath);
}
async function exportTable(id: unknown, kind: unknown, order: unknown): Promise<string | null> {
  const t = mustFind(id), papers = shownPapers(t, order), k = String(kind) in KINDS ? String(kind) : "csv";
  return saveAs(t.title, k, () => { if (k !== "report") return k === "bibtex" ? bibtex(papers) : k === "ris" ? ris(papers) : csv(papers, t.columns); const p = pool.get(t); return report(t, papers, p.wide, noteOf(p, 0)); });
}

function wire() {
  const { handle } = host, seen = (t: Thread | null) => t && host.threads.view(t); // the interface always gets a question in the same form
  handle("ask", (id, q) => { const text = goodText(q, 1000); if (!text) throw new Error("Type a question first."); return seen(ask(typeof id === "string" ? id : null, text)); });
  handle("read-rest", (id) => seen(readRest(id)));
  handle("finish-answer", (id) => seen(finishAnswer(id)));
  handle("add-column", (id, x) => { const text = goodText(x, 300).replace(/[<>\n]/g, " "); if (!text.trim()) throw new Error("Describe what the column should show first."); return seen(addColumn(id, text.trim())); });
  handle("remove-column", (id, c) => { const t = mustFind(id); if (t.busy) throw new Error("Wait for the current work to finish, or stop it first."); if (!t.columns.some((x) => x.id === c && x.own)) return; t.columns = t.columns.filter((x) => x.id !== c); for (const p of t.papers) delete p.cells[c]; host.threads.save(); host.threads.push(t, true); });
  handle("hide", (id, p, on) => { const t = mustFind(id); hide(t, paperIn(t, p), !!on); });
  handle("rewrite", (id) => { const t = mustFind(id); return seen(onTable(t, "", (d) => rewrite(t, d))); });
  handle("suggest-rules", (id) => { const t = mustFind(id); return quietly(t, (d) => suggestRules(t, d)); });
  handle("search-widely", (...a: unknown[]) => seen(wide(a[0], a[1], a[2], a[3])));
  handle("found", (id) => { const t = mustFind(id), p = pool.get(t); return { wide: p.wide ?? null, items: p.items.filter((c) => !c.added) }; });
  handle("related", async (id, p, how) => { const t = mustFind(id), study = paperIn(t, p); if (!["cites", "cited", "similar"].includes(how)) throw new Error("Choose which papers to look for."); return quietly(t, (d) => relatedTo(t, study, how, d)).catch((e: Error & { status?: number }) => { throw new Error(e.status === 429 ? "OpenAlex's free requests for today are used up. A free key, added in Settings, gives you more." : e.status !== undefined || ["TypeError", "TimeoutError"].includes(e.name) ? "OpenAlex didn't answer. Check your internet connection, then try again." : e.message); }); });
  handle("add-found", (id, ids) => { const t = mustFind(id), l = (Array.isArray(ids) ? ids : []).map(String); if (!l.length) throw new Error("Tick at least one paper first."); return seen(onTable(t, "Adding papers", (d, note) => addFound(t, l, d, note))); });
  handle("verdict", (id, c, v) => { const t = mustFind(id), p = pool.get(t), x = p.items.find((y) => y.id === c); if (!x || !["keep", "maybe", "out"].includes(v)) return; x.verdict = v; x.byReader = true; delete x.rule; pool.set(t, p); });
  handle("seen-new", (id) => { const t = mustFind(id), p = pool.get(t); if (!p.items.some((c) => c.fresh)) return; for (const c of p.items) delete c.fresh; pool.set(t, p); });
  handle("watch", (id, on) => setWatch(mustFind(id), !!on));
  handle("dismiss", (id) => { const t = mustFind(id); delete t.notice; delete t.problem; host.threads.save(); host.threads.push(t, true); });
  handle("saved", () => kept);
  handle("save-study", (id, p, on) => { const t = mustFind(id); keepStudy(t, paperIn(t, p), !!on); });
  handle("forget", forget);
  handle("ask-saved", (ids, q) => { const text = goodText(q, 1000); if (!text) throw new Error("Type a question first."); return seen(askSaved(ids, text)); });
  handle("export-saved", (kind, ids) => { const l = (Array.isArray(ids) ? ids : []).flatMap((x) => kept.find((s) => s.id === x)?.paper ?? []); if (!l.length) throw new Error("There are no saved studies to export."); return saveAs("Saved studies", kind === "bibtex" ? "bibtex" : "ris", () => (kind === "bibtex" ? bibtex(l) : ris(l))); });
  handle("cite", (id, p, style) => cite(paperIn(mustFind(id), p), style === "mla" ? "mla" : "apa"));
  handle("export-table", exportTable);
  handle("add-pdf", async (id) => seen(await addPdf(id)));
  handle("save-key", async (k) => { const key = goodText(k, 200); if (!key || /\s/.test(key)) throw new Error("Paste the key first."); await checkOpenAlexKey(key, AGENT); secrets.save({ openalex: key }); });
  handle("remove-key", () => secrets.remove("openalex"));
}

const goodPaper = (p: any): p is Paper => typeof p?.id === "string" && typeof p.title === "string" && Array.isArray(p.authors);
/** Fills in what a saved question lacks, because one damaged entry must not stop the whole app from opening. */
function mend(t: Thread) {
  const s = (t.search ?? {}) as Partial<Thread["search"]>; t.title = String(t.title ?? "Untitled question"); t.claim ??= ""; t.progress = ""; t.items = t.items.filter((i) => i && typeof i.text === "string"); for (const i of t.items) if (i.type === "answer" && !Array.isArray(i.activity)) i.activity = [];
  t.search = { ...s, records: s.records ?? 0, unique: s.unique ?? 0, sources: s.sources ?? [], down: s.down ?? [] };
  t.columns = Array.isArray(t.columns) && t.columns.length ? t.columns.filter((c) => c?.id) : [...COLUMNS]; t.papers = (Array.isArray(t.papers) ? t.papers : []).filter(goodPaper);
  for (const p of t.papers) { if (p.state === "reading") p.state = "waiting"; /* the app closed while it was reading */ p.cells ??= {}; p.labels ??= []; p.sources ??= []; p.abstract ??= ""; p.venue ??= ""; p.url ??= ""; for (const [k, c] of Object.entries(p.cells)) if (c && (typeof c.value !== "string" || !Array.isArray(c.quotes))) delete p.cells[k]; }
  t.last = Math.max(Number(t.last) || 0, ...t.papers.map((p) => Number(p.id.slice(1)) || 0));
}

startApp<Settings, Thread>({
  dir: path.dirname(fileURLToPath(import.meta.url)), background: "#3b2f29",
  window: { minWidth: 880, minHeight: 600 },
  defaults: () => ({ thinking: "medium" }),
  personal: { about: ABOUT, instructions: () => [
    { title: "First answer", when: "Used for the quick answer from the abstracts.", system: QUICK, chat: true },
    { title: "Fuller answer", when: "Used for the longer answer below it, once the table is filled in.", system: DEEP, chat: false },
    { title: "Follow-up questions", when: "Used when you ask more about a table.", system: REPLY, chat: true },
    { title: "Questions about the app", when: "Used when your question is about this app and not about research.", system: APP, chat: true },
  ] },
  extraSettings: () => ({ hasKey: !!secrets.all().openalex }),
  summary: (t) => ({ papers: t.papers.length, fresh: t.pool?.fresh ?? 0 }),
  setup(h) {
    host = h; secrets = new SecretStore(h.data("keys.json"), { openalex: "OPENALEX_API_KEY" });
    mkdirSync(h.data("pdf-text"), { recursive: true }); mkdirSync(h.data("found"), { recursive: true });
    library = new Library(new Fetcher(new DiskCache(h.data("cache", "web"), 80e6)), () => secrets.all().openalex);
    fullTexts = new DiskCache(h.data("cache", "text"), 60e6);
    for (const t of h.threads.list()) mend(t);
    kept = ((x: unknown) => (Array.isArray(x) ? x : []))(keptFile().read()).filter((s: any) => typeof s?.id === "string" && goodPaper(s.paper));
    // What is worked out from the table is sent along with it, so it is worked out in one place.
    h.threads.view = (t) => { const names = labels(t.papers); return { ...t, names, split: splitOf(t.papers, names, t.overlap), ...(t.watch ? { watch: { since: t.watch.since, last: t.watch.last } } : {}) }; };
    sweep(); wire();
    setTimeout(() => void look(), 15_000).unref(); setInterval(() => void look(), 3600_000).unref();
  },
  closed: sweep,
});
