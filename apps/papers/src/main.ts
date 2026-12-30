import { dialog } from "electron";
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { goodText, JsonFile, newAnswer, SecretStore, startApp, titleFrom, transcript, type Host } from "@suite/desktop";
import { bibtex, cite, csv } from "./cite.ts";
import { pdfSections, pdfText } from "./fulltext.ts";
import { same, titleKey } from "./merge.ts";
import { AGENT, DiskCache, Fetcher, hash } from "./net.ts";
import { ABOUT } from "./about.ts";
import { chat, deepen, fill, reply, research, type Deps } from "./pipeline.ts";
import { APP, COLUMNS, DEEP, QUICK, REPLY } from "./prompts.ts";
import { checkOpenAlexKey, cleanDoi, Library } from "./sources.ts";
import type { Answer, Column, Found, Paper, Section, Settings, Thread } from "./types.ts";

let host: Host<Settings, Thread>, secrets: SecretStore<"openalex">, library: Library, fullTexts: DiskCache;

// ---------- text of papers ----------
/** Text from the reader's own PDFs is kept beside the questions, apart from the cache, and goes away with its question. */
const ownFile = (t: Thread, p: Paper) => new JsonFile<Section[] | null>(host.data("pdf-text", `${hash(t.id)}-${p.id}.json`), () => null);
const texts: Deps["texts"] = {
  get(t, p) { if (p.own) return ownFile(t, p).read(); const b = fullTexts.get(`${p.pmcid ?? p.arxiv}`); try { return b && JSON.parse(b.toString("utf8")); } catch { return null; } },
  set(t, p, s) { if (p.own) ownFile(t, p).write(s); else if (p.pmcid ?? p.arxiv) fullTexts.set(`${p.pmcid ?? p.arxiv}`, JSON.stringify(s)); },
};
function sweep() {
  const live = new Set(host.threads.list().map((t) => hash(t.id)));
  try { for (const f of readdirSync(host.data("pdf-text"))) if (!live.has(f.split("-")[0]!)) rmSync(host.data("pdf-text", f), { force: true }); } catch { /* none yet */ }
}

// ---------- work ----------
/** Finished work is written to disk every few seconds, so little is lost if the computer stops in the middle. */
let saved = 0; const keep = () => { if (Date.now() - saved > 8000) { saved = Date.now(); host.threads.save(); } };
/** Preferences are for what the reader reads. Runs that only fill in the table or plan a search go without them. */
const runFor = (t: Thread): Deps["run"] => (o) => { const q = t.items.findLast((i) => i.type === "question")?.text ?? ""; return host.claude([QUICK, REPLY, APP].includes(o.system) ? q : undefined)([QUICK, REPLY, APP, DEEP].includes(o.system) ? o : { ...o, plain: true }); };
const deps = (t: Thread, signal: AbortSignal): Deps => ({ run: runFor(t), library, texts, usage: (u) => { host.noteUsage(u); host.threads.resetsAt = u.resetsAt ?? host.threads.resetsAt; }, changed: () => { host.threads.push(t); keep(); }, signal, effort: host.settings().thinking, resetsAt: () => host.threads.resetsAt });
const mustFind = (id: unknown) => { const t = host.threads.find(id); if (!t) throw new Error("That question no longer exists."); return t; };
const paperIn = (t: Thread, id: unknown) => { const p = t.papers.find((x) => x.id === id); if (!p) throw new Error("That paper is no longer in the table."); return p; };

function ask(id: unknown, question: string): Thread {
  const old = id == null ? null : mustFind(id), t: Thread = old ?? { id: crypto.randomUUID(), title: titleFrom(question, 90), when: Date.now(), busy: false, items: [], claim: "", papers: [], columns: [...COLUMNS], progress: "", search: { records: 0, unique: 0, sources: [], down: [] }, last: 0 };
  const signal = host.threads.begin(t), talk = transcript(t.items), d = deps(t, signal); sweep(); delete t.problem;
  // If the first question never found any papers, asking again starts over.
  const again = old && t.papers.length > 0;
  if (old && t.talk) { const a = newAnswer("reply") as Answer; t.items.push({ type: "question", text: question }, a); void chat(question, talk, a, d).catch(console.error).finally(() => host.threads.finish(t)); }
  else if (again) { const a = newAnswer("reply") as Answer; t.items.push({ type: "question", text: question }, a); void reply(t, question, talk, a, d).catch(console.error).finally(() => host.threads.finish(t)); }
  else { const quick = newAnswer("quick") as Answer, deep = newAnswer("deep") as Answer; t.items = [{ type: "question", text: question }, quick, deep]; t.title = titleFrom(question, 90); void research(t, question, quick, deep, d).catch(console.error).finally(() => host.threads.finish(t)); }
  host.threads.save(); return t;
}
/** Finishes a fuller answer that stopped early, such as when the plan limit was reached. */
function finishAnswer(id: unknown): Thread {
  const t = mustFind(id), at = t.items.findIndex((i) => i.type === "answer" && i.phase === "deep"), deep = t.items[at] as Answer | undefined, quick = t.items[at - 1] as Answer | undefined, q = t.items[0];
  if (!deep || !quick || q?.type !== "question" || deep.status === "done") throw new Error("That answer is already finished.");
  const signal = host.threads.begin(t); delete deep.error; Object.assign(deep, { status: "working", text: "", activity: [] });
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
function addColumn(id: unknown, text: string): Thread {
  const t = mustFind(id), own = t.columns.filter((c) => c.own).length;
  if (!t.papers.length) throw new Error("There are no papers in the table yet.");
  if (own >= 6) throw new Error("A table can hold six columns of your own. Remove one first.");
  const c: Column = { id: `c${Math.max(0, ...t.columns.map((x) => (x.own ? Number(x.id.slice(1)) : 0))) + 1}`, title: titleFrom(text[0]!.toUpperCase() + text.slice(1), 46), ask: text, own: true };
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
    let p = matched ? t.papers.find((x) => same(x, about)) : undefined;
    if (!p) { p = { ...about, id: `P${++t.last}`, read: "none", state: "waiting", cells: {} }; t.papers.push(p); }
    p.own = { file: name, matched }; p.hidden = false; texts.set(t, p, sections); note(`Reading ${name}`);
    await fill(t, [p], t.columns, d, { first: true });
  });
}
const readRest = (id: unknown) => { const t = mustFind(id), left = t.papers.filter((p) => p.state !== "done"); return onTable(t, "Reading the remaining papers", (d, note) => fill(t, left, t.columns, d, { first: true, note })); };

async function exportTable(id: unknown, kind: unknown, order: unknown): Promise<string | null> {
  const t = mustFind(id), shown = t.papers.filter((p) => !p.hidden), want = Array.isArray(order) ? order : [], papers = shown.sort((a, b) => (want.indexOf(a.id) + 1 || 1e6) - (want.indexOf(b.id) + 1 || 1e6)), bib = kind === "bibtex";
  if (!papers.length) throw new Error("There are no papers to export.");
  const o = { title: "Save the table", defaultPath: `${t.title.replace(/[^\p{L}\p{N} -]/gu, "").trim().slice(0, 60) || "papers"}.${bib ? "bib" : "csv"}`, filters: [bib ? { name: "BibTeX", extensions: ["bib"] } : { name: "CSV spreadsheet", extensions: ["csv"] }] };
  const w = host.window(), r = await (w ? dialog.showSaveDialog(w, o) : dialog.showSaveDialog(o)); if (r.canceled || !r.filePath) return null;
  writeFileSync(r.filePath, bib ? bibtex(papers) : csv(papers, t.columns)); return path.basename(r.filePath);
}

function wire() {
  const { handle } = host;
  handle("ask", (id, q) => { const text = goodText(q, 1000); if (!text) throw new Error("Type a question first."); return ask(typeof id === "string" ? id : null, text); });
  handle("read-rest", readRest);
  handle("finish-answer", finishAnswer);
  handle("add-column", (id, x) => { const text = goodText(x, 300).replace(/[<>\n]/g, " "); if (!text.trim()) throw new Error("Describe what the column should show first."); return addColumn(id, text.trim()); });
  handle("remove-column", (id, c) => { const t = mustFind(id); if (t.busy) throw new Error("Wait for the current work to finish, or stop it first."); if (!t.columns.some((x) => x.id === c && x.own)) return; t.columns = t.columns.filter((x) => x.id !== c); for (const p of t.papers) delete p.cells[c]; host.threads.save(); host.threads.push(t, true); });
  handle("hide", (id, p, on) => { const t = mustFind(id); paperIn(t, p).hidden = !!on; host.threads.save(); host.threads.push(t, true); });
  handle("cite", (id, p, style) => cite(paperIn(mustFind(id), p), style === "mla" ? "mla" : "apa"));
  handle("export-table", exportTable);
  handle("add-pdf", addPdf);
  handle("save-key", async (k) => { const key = goodText(k, 200); if (!key || /\s/.test(key)) throw new Error("Paste the key first."); await checkOpenAlexKey(key, AGENT); secrets.save({ openalex: key }); });
  handle("remove-key", () => secrets.remove("openalex"));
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
  summary: (t) => ({ papers: t.papers.length }),
  setup(h) {
    host = h; secrets = new SecretStore(h.data("keys.json"), { openalex: "OPENALEX_API_KEY" });
    mkdirSync(h.data("pdf-text"), { recursive: true });
    library = new Library(new Fetcher(new DiskCache(h.data("cache", "web"), 80e6)), () => secrets.all().openalex);
    fullTexts = new DiskCache(h.data("cache", "text"), 60e6);
    for (const t of h.threads.list()) { t.progress = ""; for (const p of t.papers) if (p.state === "reading") p.state = "waiting"; } // the app closed while it was reading
    sweep(); wire();
  },
  closed: sweep,
});
