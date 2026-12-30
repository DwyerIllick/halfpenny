import path from "node:path";
import { fileURLToPath } from "node:url";
import { CHAT_SYSTEM, converse } from "@suite/research";
import { ABOUT } from "./about.ts";
import { goodText, newAnswer, startApp, titleFrom, transcript, type BaseItem, type Host } from "@suite/desktop";
import type { RunOptions } from "@suite/engine";
import { clean } from "./clean.ts";
import { figuresText, keyFigures, type Figures } from "./facts.ts";
import { about, describeFiling, eventText, readList, yearEarlier, type Filing } from "./forms.ts";
import { changesPacket, compareSpan, followPacket, load, passage, passageFirst, passageMore, questionPacket, where, type Compared, type Loaded } from "./packet.ts";
import { CHANGES_DEEP, CHANGES_QUICK, DEEP, FOLLOW, QUESTION_DEEP, QUESTION_QUICK, QUICK } from "./prompts.ts";
import { attachments, companies, DiskCache, docUrl, factsUrl, findCompanies, goodContact, indexUrl, listUrl, Sec, SecError, TICKERS, tidyName, type Company } from "./sec.ts";
import type { Answer, Settings, Thread } from "./types.ts";
import { firstThenMore, write, type Hooks } from "./write.ts";

let host: Host<Settings, Thread>, sec: Sec, cache: DiskCache;
const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;

// ---------- companies and their reports ----------
let known: { at: number; list: Company[] } | null = null;
async function allCompanies(): Promise<Company[]> { if (!known || Date.now() - known.at > DAY) known = { at: Date.now(), list: companies(await sec.get(TICKERS, 7 * DAY)) }; return known.list; }

interface Listing { cik: number; name: string; symbol: string; industry: string; filings: Filing[]; older: { name: string; to: string }[]; at: number }
const listings = new Map<number, Listing>();
async function listing(cik: number): Promise<Listing> {
  const had = listings.get(cik); if (had && Date.now() - had.at < 15 * MINUTE) return had;
  const r = JSON.parse(await sec.get(listUrl(cik), 15 * MINUTE));
  const l: Listing = { cik, name: tidyName(String(r.name ?? `Company ${cik}`)), symbol: String(r.tickers?.[0] ?? ""), industry: String(r.sicDescription ?? ""), filings: readList(cik, r.filings?.recent), older: (r.filings?.files ?? []).filter((f: any) => /^CIK\d{10}-submissions-\d{3}\.json$/.test(f?.name)).map((f: any) => ({ name: f.name, to: String(f.filingTo ?? "") })), at: Date.now() };
  listings.set(cik, l); if (listings.size > 30) listings.delete(listings.keys().next().value!);
  return l;
}
/** SEC splits long histories into several files. This reads the next one. */
async function readOlder(l: Listing): Promise<void> {
  const next = l.older[0]; if (!next) return;
  const more = readList(l.cik, JSON.parse(await sec.get(`https://data.sec.gov/submissions/${next.name}`, 30 * DAY)));
  if (l.older[0] !== next) return; l.older.shift(); const have = new Set(l.filings.map((f) => f.accession)); l.filings.push(...more.filter((f) => !have.has(f.accession)));
}
async function earlierOf(f: Filing): Promise<Filing | null> {
  const l = await listing(f.cik), stop = new Date(Date.parse(f.filed) - 560 * DAY).toISOString().slice(0, 10);
  for (let n = 0; n < 20; n++) { const e = yearEarlier(f, l.filings); if (e) return e; if (!l.older.length || l.older[0]!.to < stop) return null; await readOlder(l); }
  return null;
}
const describe = (f: Filing) => { const a = about(f.form)!; return { ...f, name: a.name, group: a.group, about: a.about, amended: a.amended, event: eventText(f.items) }; };

// ---------- documents ----------
const open = new Map<string, Promise<Loaded>>();
const plainForm = (f: Filing) => f.form.replace(/\/A$/, "");
/** `main` is false for an attachment, whose layout says nothing about the report's own sections. */
function document(f: Filing, company: string, doc = f.doc): Promise<Loaded> {
  const key = `${f.accession}/${doc}`, had = open.get(key); if (had) { open.delete(key); open.set(key, had); return had; }
  if (/\.(pdf|xml|xsd|zip|jpg|gif|paper)$/i.test(doc)) return Promise.reject(new Error("This report was filed as a file type the reader can’t show. Use the link to open it on SEC’s site."));
  const p = sec.get(docUrl(f.cik, f.accession, doc)).then((raw) => { const { blocks } = clean(raw); if (!blocks.length) throw new Error("This document has no text the reader can show. Use the link to open it on SEC’s site."); return load({ ...f, doc }, company, blocks, doc === f.doc ? plainForm(f) : ""); });
  open.set(key, p); p.catch(() => open.delete(key)); while (open.size > 8) open.delete(open.keys().next().value!); return p;
}
async function company(f: Filing) { return (await listing(f.cik).catch(() => null))?.name ?? `Company ${f.cik}`; }
async function filingView(f: Filing, doc: string) {
  const name = await company(f), d = await document(f, name, doc || f.doc), a = about(f.form)!;
  if (!doc || doc === f.doc) { const recent = [{ ...f, company: name }, ...host.settings().recent.filter((x) => x.accession !== f.accession)].slice(0, 12); host.saveSettings({ recent }); }
  return { filing: f, doc: d.filing.doc, company: name, title: describeFiling(f), about: a.about, group: a.group, event: eventText(f.items), blocks: d.blocks.map(({ k, html, text }) => ({ k, html, text })), outline: d.outline, sections: d.sections, source: docUrl(f.cik, f.accession, d.filing.doc), page: indexUrl(f.cik, f.accession) };
}
async function figures(cik: number): Promise<Figures | null> {
  try { return keyFigures(JSON.parse(await sec.get(factsUrl(cik), DAY))); } catch (e) { if (e instanceof SecError && e.code === "missing") return null; throw e; }
}
const figuresFor = (f: Filing) => figures(f.cik).then((x) => { if (!x) return ""; const keep = x.ends.map((e, i) => [e, i] as const).filter(([e]) => e <= f.period).map(([, i]) => i); return keep.length ? figuresText({ ...x, ends: keep.map((i) => x.ends[i]!), rows: x.rows.map((r) => ({ ...r, values: keep.map((i) => r.values[i]!) })) }) : ""; }, () => "");

async function compareWith(d: Loaded, target: { section: string } | { from: number; to: number }, earlier?: Filing): Promise<{ old: Loaded; x: Compared }> {
  const before = earlier ?? (await earlierOf(d.filing));
  if (!before) throw new Error(about(d.filing.form)?.group === "news" ? "News reports each cover a different event, so there is no report from last year to compare with. Try an annual or quarterly report." : "There is no report from a year earlier to compare this one with.");
  const old = await document(before, d.company), section = "section" in target ? d.sections.find((s) => s.key === target.section) : null;
  if ("section" in target && !section) throw new Error("That section wasn’t found.");
  return { old, x: compareSpan(d, old, section ? { section } : { passage: { from: (target as { from: number }).from, to: (target as { to: number }).to + 1 } }) };
}

// ---------- questions and answers ----------
const CHATTY = new Set([QUICK, CHANGES_QUICK, QUESTION_QUICK, FOLLOW, CHAT_SYSTEM]);
/** Only the runs that answer the reader's newest message may act on it. The fuller answers just follow the preferences. */
const hooks = (t: Thread): Hooks => ({ push: () => host.threads.push(t), usage: host.noteUsage, run: (o) => { const q = t.items.findLast((i) => i.type === "question")?.text; return host.claude(q && CHATTY.has(o.system) ? q : undefined)(o); } });
const quick = (system: string, prompt: string): RunOptions => ({ system, prompt, model: "sonnet", effort: "low", timeoutMs: 60_000 });
const deep = (system: string, prompt: string): RunOptions => ({ system, prompt, model: "sonnet", effort: host.settings().thinking, timeoutMs: 300_000 });
function start(about: Thread["about"], title: string, question: string) {
  const first = newAnswer("first") as Answer, more = newAnswer("more") as Answer;
  const t: Thread = { id: crypto.randomUUID(), when: Date.now(), busy: true, title, about, items: [...(question ? [{ type: "question" as const, text: question }] : []), first, more] };
  return { t, first, more, signal: host.threads.begin(t) };
}
const run = (t: Thread, work: Promise<void>) => { void work.catch((e) => { const a = t.items.find((i): i is Answer => i.type === "answer" && i.status === "working"); if (a) Object.assign(a, { status: "error", error: (e as Error).message }); }).finally(() => host.threads.finish(t)); return t; };
const short = (d: Loaded) => `${listings.get(d.filing.cik)?.symbol || d.company}, ${d.filing.form} ${d.filing.period.slice(0, 4)}`;

type Work = Parameters<typeof firstThenMore>[2];
const pair = (s: { t: Thread; first: Answer; more: Answer; signal: AbortSignal }, w: Omit<Work, "signal">) => run(s.t, firstThenMore(s.first, s.more, { ...w, signal: s.signal }, hooks(s.t)));

/** Each of these gathers what a pair of answers needs. They are used for new questions, and again to finish one that was cut off. */
function passageWork(d: Loaded, from: number, to: number, picked: string, question: string, t: () => Thread): Omit<Work, "signal"> {
  // The earlier report is fetched while the first answer is being written.
  const p = passage(d, from, to, picked), older = main(d) ? compareWith(d, { from, to }).then(({ old, x }) => ({ d: old, c: x.comparison }), () => null) : Promise.resolve(null), nums = figuresFor(d.filing); let old: Awaited<typeof older> = null;
  return {
    quick: quick(QUICK, passageFirst(d, p, question).prompt), finders: () => ({ c: d.finder, ...(old ? { e: old.d.finder } : {}) }),
    deep: async (said) => { old = await Promise.race([older, new Promise<null>((r) => setTimeout(r, 12_000, null))]); if (old) t().about!.earlier = old.d.filing; const m = passageMore(d, p, question, said, await nums, old); return { run: deep(DEEP, m.prompt), read: m.read }; },
  };
}
function reportWork(d: Loaded, question: string, t: () => Thread): Omit<Work, "signal"> {
  const nums = figuresFor(d.filing), one = questionPacket(d, question, 14_000, ""), first = () => t().items.find((i): i is Answer => i.type === "answer" && i.phase === "first");
  return { get quick() { const a = first(); if (a) a.read = one.read; return quick(QUESTION_QUICK, one.prompt); }, finders: () => ({ c: d.finder }), deep: async (said) => { const m = questionPacket(d, question, 45_000, await nums, said); return { run: deep(QUESTION_DEEP, m.prompt), read: m.read }; } };
}
function changesWork(d: Loaded, old: Loaded, x: Compared, question: string): Omit<Work, "signal"> {
  const nums = figuresFor(d.filing);
  return { quick: quick(CHANGES_QUICK, changesPacket(d, old, x, question, 22_000, "")), finders: () => ({ c: d.finder, e: old.finder }), deep: async (said) => ({ run: deep(CHANGES_DEEP, changesPacket(d, old, x, question, 60_000, await nums, said)), read: [{ side: "c", block: x.now.from, title: `${x.title}, this report` }, ...(x.was ? [{ side: "e" as const, block: x.was.from, title: `${x.title}, report for ${old.filing.period.slice(0, 4)}` }] : [])] }) };
}
function explain(d: Loaded, from: number, to: number, picked: string, question: string): Thread {
  const p = passage(d, from, to, picked); if (p.text.length > 24_000) throw new Error("That is too much to explain at once. Highlight up to about ten pages.");
  const s = start({ kind: "passage", filing: d.filing, company: d.company, title: describeFiling(d.filing), from, to, text: p.text, where: where(d, from) }, titleFrom(`${short(d)}: ${question || p.text}`, 70), question);
  return pair(s, passageWork(d, from, to, p.text, question, () => s.t));
}
const main = (d: Loaded) => { const l = listings.get(d.filing.cik)?.filings.find((f) => f.accession === d.filing.accession); return !l || l.doc === d.filing.doc; };
function askReport(d: Loaded, question: string): Thread {
  const s = start({ kind: "report", filing: d.filing, company: d.company, title: describeFiling(d.filing) }, titleFrom(`${short(d)}: ${question}`, 70), question);
  return pair(s, reportWork(d, question, () => s.t));
}
function explainChanges(d: Loaded, old: Loaded, x: Compared, target: { from?: number; to?: number }, question: string): Thread {
  const s = start({ kind: "changes", filing: d.filing, company: d.company, title: describeFiling(d.filing), from: target.from ?? x.now.from, to: target.to ?? x.now.to - 1, where: x.title, earlier: old.filing, ...(target.from === undefined ? {} : { text: d.blocks[target.from]!.text.slice(0, 300) }) }, titleFrom(`${short(d)}, changes: ${question || x.title}`, 70), question);
  return pair(s, changesWork(d, old, x, question));
}
/** Finishes answers that were cut off by a plan limit, an error or the reader. `n` is the answer's place in the thread. */
function retry(id: unknown, n: unknown): Thread {
  const t = host.threads.find(id), a = t?.items[Number(n)]; if (!t || a?.type !== "answer" || (a.status !== "error" && a.status !== "stopped")) throw new Error("There is nothing left to finish here.");
  if (a.phase === "reply") { const q = t.items[Number(n) - 1]; if (q?.type !== "question") throw new Error("There is nothing left to finish here."); const signal = host.threads.begin(t); a.status = "working"; delete a.error; return run(t, reply(t, a, q.text, t.items.slice(0, Number(n) - 1), signal)); }
  const of = (p: string) => t.items.find((i): i is Answer => i.type === "answer" && i.phase === p), first = of("first"), more = of("more"), info = t.about; if (!first || !more || !info) throw new Error("There is nothing left to finish here.");
  const question = t.items[0]?.type === "question" ? t.items[0].text : "", signal = host.threads.begin(t); for (const x of [first, more]) if (x.status !== "done") { x.status = "working"; delete x.error; }
  return run(t, (async () => {
    const d = await document(info.filing, info.company), { from = 0, to = 0 } = info; let w: Omit<Work, "signal">;
    if (info.kind === "passage") w = passageWork(d, from, to, info.text ?? "", question, () => t);
    else if (info.kind === "report") w = reportWork(d, question, () => t);
    else { const s = info.text === undefined ? d.sections.find((y) => y.from === from) : null, { old, x } = await compareWith(d, s ? { section: s.key } : { from, to }, info.earlier); w = changesWork(d, old, x, question); }
    await firstThenMore(first, more, { ...w, signal }, hooks(t));
  })());
}
async function ask(id: string | null, question: string): Promise<Thread> {
  const t: Thread = host.threads.find(id) ?? { id: crypto.randomUUID(), when: Date.now(), busy: false, items: [], title: titleFrom(question) };
  const before = [...t.items], signal = host.threads.begin(t), a = newAnswer("reply") as Answer;
  t.items.push({ type: "question", text: question }, a); host.threads.save();
  return run(t, reply(t, a, question, before, signal));
}
async function reply(t: Thread, a: Answer, question: string, before: Thread["items"], signal: AbortSignal): Promise<void> {
  const talk = transcript(before.map((i): BaseItem => (i.type === "answer" ? { ...i, text: i.raw ?? i.text } : i)));
  if (!t.about) { await write(a, { ...converse({ talk, question, effort: host.settings().thinking }), signal }, {}, hooks(t)); return; }
  const { filing, kind, from, to, text } = t.about, d = await document(filing, t.about.company), p = from !== undefined && to !== undefined && kind === "passage" ? passage(d, from, to, text ?? "") : null;
  const old = t.about.earlier && from !== undefined && to !== undefined ? await compareWith(d, { from, to }, t.about.earlier).then((r) => ({ d: r.old, x: r.x }), () => null) : null;
  const m = followPacket(d, question, talk, p, await figuresFor(filing), old); a.read = m.read;
  await write(a, { system: FOLLOW, prompt: m.prompt, model: "sonnet", effort: host.settings().thinking === "high" ? "medium" : "low", web: true, timeoutMs: 180_000, signal }, { c: d.finder, ...(old ? { e: old.d.finder } : {}) }, hooks(t));
}

// ---------- calls from the interface ----------
const goodCik = (c: unknown) => { const n = Number(c); if (!Number.isInteger(n) || n < 1 || n > 9_999_999_999) throw new Error("Unknown company."); return n; };
const date = (s: unknown) => (/^\d{4}-\d\d-\d\d$/.test(String(s)) ? String(s) : "");
const goodDoc = (s: unknown) => { const t = String(s ?? ""); if (t && !/^[\w-][\w.\-]{0,150}$/.test(t)) throw new Error("Unknown document."); return t; };
function goodFiling(f: any): Filing {
  if (!f || !/^\d{10}-\d{2}-\d{6}$/.test(f.accession) || !about(String(f.form))) throw new Error("Unknown report.");
  return { cik: goodCik(f.cik), accession: f.accession, doc: goodDoc(f.doc), form: String(f.form), filed: date(f.filed), period: date(f.period) || date(f.filed), items: (Array.isArray(f.items) ? f.items : []).map(String).filter((x: string) => /^\d\.\d\d$/.test(x)).slice(0, 12) };
}
const goodCompany = (c: any): Company => ({ cik: goodCik(c?.cik), symbol: String(c?.symbol ?? "").slice(0, 12), name: String(c?.name ?? "").slice(0, 120) });
async function opened(o: any) { const f = goodFiling(o?.filing); return document(f, await company(f), goodDoc(o?.doc) || f.doc); }
function range(d: Loaded, o: any) { const from = Number(o?.from), to = Number(o?.to); if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < from || to >= d.blocks.length) throw new Error("Highlight part of the report first."); return { from, to }; }
const target = (d: Loaded, o: any) => (typeof o?.section === "string" ? { section: o.section } : range(d, o));

function wire() {
  const { handle } = host;
  handle("search-companies", async (q) => {
    const text = goodText(q, 80), number = text.match(/^(?:cik\s*)?(\d{4,10})$/i); // a company's SEC number works without the name list
    if (number) { const l = await listing(goodCik(number[1])); return [{ cik: l.cik, symbol: l.symbol, name: l.name }]; }
    return findCompanies(await allCompanies(), text);
  });
  handle("company", async (cik, older) => {
    const l = await listing(goodCik(cik)), kinds: unknown[] = older === "main" ? ["annual", "quarterly"] : older === "all" ? [] : [older], count = () => l.filings.filter((f) => !kinds.length || kinds.includes(about(f.form)!.group)).length;
    if (typeof older === "string") { const n = count(); for (let k = 0; k < 8 && l.older.length && count() < n + 4; k++) await readOlder(l); } // some banks file thousands of notices a month
    return { cik: l.cik, name: l.name, symbol: l.symbol, industry: l.industry, filings: l.filings.map(describe), more: l.older.length > 0 }; });
  handle("open-filing", (f, doc) => filingView(goodFiling(f), goodDoc(doc)));
  handle("find-filing", async (cik, accession) => { const l = await listing(goodCik(cik)); for (let k = 0; k < 20; k++) { const f = l.filings.find((x) => x.accession === accession); if (f) return describe(f); if (!l.older.length) break; await readOlder(l); } throw new Error("That report isn’t among the kinds this app can open."); });
  handle("attachments", async (f) => { const g = goodFiling(f); return attachments(await sec.get(indexUrl(g.cik, g.accession)), g.doc); });
  handle("figures", (cik) => figures(goodCik(cik)));
  handle("compare", async (o: any) => {
    const d = await opened(o); if (!main(d)) throw new Error("Only the report itself can be compared, not its attachments."); const { old, x } = await compareWith(d, target(d, o));
    const show = (l: Loaded, i: number | null) => (i === null ? null : { block: i, k: l.blocks[i]!.k, html: l.blocks[i]!.html });
    return { earlier: old.filing, earlierTitle: describeFiling(old.filing), title: x.title, matched: x.was !== null, counts: x.comparison.counts, changes: x.comparison.changes.map((c) => ({ ...c, now: show(d, c.now), was: c.kind === "same" ? null : show(old, c.was) })) };
  });
  handle("explain", async (o: any) => { const d = await opened(o), r = range(d, o); return explain(d, r.from, r.to, goodText(o.text, 40_000), goodText(o.question)); });
  handle("ask-report", async (o: any) => { const q = goodText(o?.question); if (!q) throw new Error("Type a question first."); return askReport(await opened(o), q); });
  handle("explain-changes", async (o: any) => { const d = await opened(o), t = target(d, o), { old, x } = await compareWith(d, t); if (!x.comparison.changes.length) throw new Error("The earlier report has no matching part to compare with."); return explainChanges(d, old, x, "from" in t ? t : {}, goodText(o.question)); });
  handle("ask", (id, q) => { const text = goodText(q); if (!text) throw new Error("Type a question first."); return ask(typeof id === "string" ? id : null, text); });
  handle("retry", (id, n) => retry(id, n));
  handle("save-contact", async (s) => {
    const text = goodText(s, 200); if (!text) { host.saveSettings({ contact: "" }); return; }
    const c = goodContact(text); if (!c) throw new Error("That doesn’t look like an email address.");
    await sec.tryContact(c); known = null; host.saveSettings({ contact: c });
  });
  handle("clear-downloads", () => { cache.clear(); open.clear(); listings.clear(); known = null; });
}

startApp<Settings, Thread>({
  dir: path.dirname(fileURLToPath(import.meta.url)), background: "#3a2c36",
  defaults: () => ({ thinking: "medium", contact: "", saved: [], recent: [] }),
  acceptSettings(now, s) { if (Array.isArray(s.saved)) now.saved = s.saved.slice(0, 60).map(goodCompany); if (Array.isArray(s.recent) && !s.recent.length) now.recent = []; },
  extraSettings: () => ({ downloads: cache.size() }),
  personal: { about: ABOUT, instructions: () => [
    { title: "General questions and chats", when: "Used when you ask a general question.", system: CHAT_SYSTEM, chat: true },
    { title: "First answer about a passage", when: "Used for the quick answer when you highlight something.", system: QUICK, chat: true },
    { title: "Fuller answer about a passage", when: "Used for the longer answer below it.", system: DEEP, chat: false },
    { title: "First answer about changes", when: "Used for the quick answer about what changed since last year.", system: CHANGES_QUICK, chat: true },
    { title: "Fuller answer about changes", when: "Used for the longer answer below it.", system: CHANGES_DEEP, chat: false },
    { title: "First answer about a whole report", when: "Used for the quick answer to a question about the report.", system: QUESTION_QUICK, chat: true },
    { title: "Fuller answer about a whole report", when: "Used for the longer answer below it.", system: QUESTION_DEEP, chat: false },
    { title: "Follow-up questions", when: "Used when you ask more below an answer.", system: FOLLOW, chat: true },
  ] },
  summary: (t) => (t.about ? { kind: t.about.kind } : {}),
  setup(h) { host = h; cache = new DiskCache(h.data("downloads")); sec = new Sec(cache, () => goodContact(h.settings().contact)); wire(); },
});
