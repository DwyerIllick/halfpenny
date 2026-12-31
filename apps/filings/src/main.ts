import path from "node:path";
import { fileURLToPath } from "node:url";
import { ABOUT } from "./about.ts";
import { goodText, newAnswer, startApp, titleFrom, transcript, type BaseItem, type Host } from "@suite/desktop";
import type { RunOptions } from "@suite/engine";
import { goodCik, goodCompany, goodDoc, goodFiling, goodRecent, goodSaved, mend } from "./check.ts";
import { Desk, docsOf } from "./desk.ts";
import { about, describeFiling, eventText, type Filing } from "./forms.ts";
import { Library } from "./library.ts";
import { changesPacket, followPacket, passage, passageFirst, passageMore, questionPacket, safe, titleOf, where, type Compared, type Loaded } from "./packet.ts";
import { CHANGES_ASKED, CHANGES_DEEP, CHANGES_QUICK, CHAT, DEEP, FOLLOW, QUESTION_DEEP, QUESTION_QUICK, QUICK, QUICK_ASKED } from "./prompts.ts";
import { DiskCache, docUrl, goodContact, indexUrl, Sec, type Company } from "./sec.ts";
import { filingTools, screenText } from "./tools.ts";
import type { Answer, Settings, Thread } from "./types.ts";
import { firstThenMore, STOPPED, unlessStopped, write, type Hooks } from "./write.ts";

let host: Host<Settings, Thread>, lib: Library, cache: DiskCache;
/** The saved settings, whatever a damaged file holds. */
const prefs = (): Settings => { const s = host.settings(); return { ...s, contact: goodContact(s.contact) ?? "", saved: goodSaved(s.saved), recent: goodRecent(s.recent) }; };

// ---------- companies and their reports ----------
const describe = (f: Filing) => { const a = about(f.form)!; return { ...f, name: a.name, group: a.group, about: a.about, amended: a.amended, event: eventText(f.items) }; };
async function filingView(given: Filing, doc: string) {
  // Conversations from earlier versions named an attachment as if it were the report itself.
  const l = await lib.listing(given.cik).catch(() => null), listed = l?.filings.find((x) => x.accession === given.accession), f = listed ?? given; doc ||= given.doc;
  const name = l?.name ?? `Company ${f.cik}`, d = await lib.document(f, name, doc || f.doc), a = about(f.form)!;
  if (d.doc === f.doc) { const recent = [{ ...f, company: name }, ...prefs().recent.filter((x) => x.accession !== f.accession)].slice(0, 12); host.saveSettings({ recent }); }
  return { filing: f, doc: d.doc, company: name, title: describeFiling(f), about: a.about, group: a.group, event: eventText(f.items), blocks: d.blocks.map(({ k, html, text }) => ({ k, html, text })), outline: d.outline, sections: d.sections, source: docUrl(f.cik, f.accession, d.doc), page: indexUrl(f.cik, f.accession) };
}
const main = (d: Loaded) => d.doc === d.filing.doc;

// ---------- questions and answers ----------
const CHATTY = new Set([QUICK, QUICK_ASKED, CHANGES_QUICK, CHANGES_ASKED, QUESTION_QUICK, FOLLOW, CHAT]);
/** Only the runs that answer the reader's newest message may act on it. The fuller answers just follow the preferences. */
const hooks = (t: Thread, desk?: Desk): Hooks => ({ ...(desk ? { need: (l) => desk.need(l) } : {}), push: () => host.threads.push(t), usage: host.noteUsage, run: (o) => { const q = t.items.findLast((i) => i.type === "question")?.text; return host.claude(q && CHATTY.has(o.system) ? q : undefined)(o); } });
const quick = (system: string, prompt: string): RunOptions => ({ system, prompt, model: "sonnet", effort: "low", timeoutMs: 60_000 });
/** For something the reader typed, which may take several steps in the app. */
const asked = (system: string, prompt: string, desk: Desk): RunOptions => ({ system, prompt, model: "sonnet", effort: host.settings().thinking === "high" ? "medium" : "low", timeoutMs: 300_000, tools: filingTools(desk) });
const deep = (system: string, prompt: string): RunOptions => ({ system, prompt, model: "sonnet", effort: host.settings().thinking, timeoutMs: 300_000 });

/** An interface from before this version, kept through Customize, may not know how to answer. Then Claude works without the screen. */
let answers = true;
async function look(): Promise<any> {
  const seen = host.perform("screen").then((s) => { answers = true; return s ?? null; }, () => null);
  const r = await Promise.race([seen, new Promise<undefined>((ok) => setTimeout(ok, answers ? 3000 : 200))]); if (r === undefined) answers = false; return r ?? null;
}
const deskFor = (t: Thread, a: Answer) => new Desk({ lib, thread: t, answer: a, perform: (name, args) => (answers ? host.perform(name, args) : Promise.resolve({ shown: false, why: "this window's interface was changed with Customize in an older version of the app, and that one can't be operated." })), save: (c: Company) => { const { saved } = prefs(); if (!saved.some((x) => x.cik === c.cik)) host.saveSettings({ saved: [...saved, goodCompany(c)] }); if (answers) void host.perform("refresh").catch(() => {}); } });
/** What the reader sees at this moment, for a message that may be about it. */
async function screen(desk: Desk): Promise<string> { const seen = screenText(desk, await look(), async (f, doc) => { try { const g = goodFiling(f); return await lib.document(g, await lib.name(g), goodDoc(doc) || g.doc); } catch { return null; } }).catch(() => ""); return Promise.race([seen, new Promise<string>((ok) => setTimeout(ok, 5000, ""))]); }

function start(about: Thread["about"], title: string, question: string) {
  const first = newAnswer("first") as Answer, more = newAnswer("more") as Answer;
  const t: Thread = { id: crypto.randomUUID(), when: Date.now(), busy: true, title, about, items: [...(question ? [{ type: "question" as const, text: question }] : []), first, more] };
  return { t, first, more, signal: host.threads.begin(t) };
}
const run = (t: Thread, work: Promise<void>) => { void work.catch((e) => { if ((e as Error).message === STOPPED) return; const a = t.items.find((i): i is Answer => i.type === "answer" && i.status === "working"); if (a) Object.assign(a, { status: "error", error: (e as Error).message }); }).finally(() => { t.items = t.items.filter((i) => i.type !== "answer" || i.phase !== "more" || i.status !== "done" || i.text); host.threads.finish(t); }); return t; };
const short = (d: Loaded) => `${lib.had(d.filing.cik)?.symbol || d.company}, ${d.filing.form} ${d.filing.period.slice(0, 4)}`;

type Work = Omit<Parameters<typeof firstThenMore>[2], "signal"> & { desk: Desk };
const pair = (s: { t: Thread; first: Answer; more: Answer; signal: AbortSignal }, w: Work) => run(s.t, firstThenMore(s.first, s.more, { ...w, signal: s.signal }, hooks(s.t, w.desk)));
/** The desk both answers share. The first may operate the app when the reader typed something, and the second may only read. */
function shared(t: Thread, first: Answer, more: Answer, d: Loaded) {
  const desk = deskFor(t, first), quiet = deskFor(t, more); desk.loaded.set("c", d); quiet.loaded.set("c", d);
  return { desk, reading: () => filingTools(quiet, "read"), finders: () => ({ ...quiet.finders(), ...desk.finders() }), enough: () => desk.acted || !!first.marks?.length };
}

/** Each of these gathers what a pair of answers needs. They are used for new questions, and again to finish one that was cut off. */
function passageWork(d: Loaded, from: number, to: number, picked: string, question: string, t: Thread, first: Answer, more: Answer): Work {
  // The earlier report is fetched while the first answer is being written.
  const p = passage(d, from, to, picked), older = main(d) ? lib.compareWith(d, { from, to }).then(({ old, x }) => ({ d: old, c: x.comparison }), () => null) : Promise.resolve(null), nums = lib.figuresFor(d.filing), s = shared(t, first, more, d); let old: Awaited<typeof older> = null;
  const prompt = passageFirst(d, p, question).prompt;
  return {
    ...s, quick: async () => (question ? asked(QUICK_ASKED, [prompt, await screen(s.desk)].filter(Boolean).join("\n"), s.desk) : quick(QUICK, prompt)),
    deep: async (said) => { old = await Promise.race([older, new Promise<null>((r) => setTimeout(r, 12_000, null))]); if (old) { t.about!.earlier = old.d.filing; s.desk.loaded.set("e", old.d); } const m = passageMore(d, p, question, said, await nums, old); return { run: { ...deep(DEEP, m.prompt), tools: s.reading() }, read: m.read }; },
  };
}
function reportWork(d: Loaded, question: string, t: Thread, first: Answer, more: Answer): Work {
  const nums = lib.figuresFor(d.filing), s = shared(t, first, more, d);
  return {
    ...s, quick: async () => { const seen = await screen(s.desk), one = questionPacket(d, question, 14_000, await Promise.race([nums, new Promise<string>((r) => setTimeout(r, 400, ""))])); first.read = one.read; return asked(QUESTION_QUICK, [one.prompt, seen].filter(Boolean).join("\n"), s.desk); },
    deep: async (said) => { const m = questionPacket(d, question, 45_000, await nums, said); return { run: { ...deep(QUESTION_DEEP, m.prompt), tools: s.reading() }, read: m.read }; },
  };
}
function changesWork(d: Loaded, old: Loaded, x: Compared, question: string, t: Thread, first: Answer, more: Answer): Work {
  const nums = lib.figuresFor(d.filing), s = shared(t, first, more, d), prompt = changesPacket(d, old, x, question, 22_000, ""); s.desk.loaded.set("e", old);
  return { ...s, quick: async () => (question ? asked(CHANGES_ASKED, [prompt, await screen(s.desk)].filter(Boolean).join("\n"), s.desk) : quick(CHANGES_QUICK, prompt)), deep: async (said) => ({ run: { ...deep(CHANGES_DEEP, changesPacket(d, old, x, question, 60_000, await nums, said)), tools: s.reading() }, read: [{ side: "c", block: x.now.from, title: `${x.title}, this report` }, ...(x.was ? [{ side: "e", block: x.was.from, title: `${x.title}, report for ${old.filing.period.slice(0, 4)}` }] : [])] }) };
}
const source = (d: Loaded) => ({ filing: d.filing, ...(main(d) ? {} : { doc: d.doc }), company: d.company, title: titleOf(d) });
function explain(d: Loaded, from: number, to: number, picked: string, question: string): Thread {
  const about_ = source(d), p = passage(d, from, to, picked); if (p.text.length > 24_000) throw new Error("That is too much to explain at once. Highlight up to about ten pages.");
  const s = start({ kind: "passage", ...about_, from, to, text: p.text, where: where(d, from) }, titleFrom(`${short(d)}: ${question || p.text}`, 70), question);
  return pair(s, passageWork(d, from, to, p.text, question, s.t, s.first, s.more));
}
function askReport(d: Loaded, question: string): Thread {
  const s = start({ kind: "report", ...source(d) }, titleFrom(`${short(d)}: ${question}`, 70), question);
  return pair(s, reportWork(d, question, s.t, s.first, s.more));
}
function explainChanges(d: Loaded, old: Loaded, x: Compared, target: { from?: number; to?: number }, question: string): Thread {
  const s = start({ kind: "changes", ...source(d), from: target.from ?? x.now.from, to: target.to ?? x.now.to - 1, where: x.title, earlier: old.filing, ...(target.from === undefined ? {} : { text: d.blocks[target.from]!.text.slice(0, 300) }) }, titleFrom(`${short(d)}, changes: ${question || x.title}`, 70), question);
  return pair(s, changesWork(d, old, x, question, s.t, s.first, s.more));
}
/** Finishes answers that were cut off by a plan limit, an error or the reader. `n` is the answer's place in the thread. */
function retry(id: unknown, n: unknown): Thread {
  const t = host.threads.find(id), a = t?.items[Number(n)]; if (!t || a?.type !== "answer" || (a.status !== "error" && a.status !== "stopped")) throw new Error("There is nothing left to finish here.");
  if (a.phase === "reply") { const q = t.items[Number(n) - 1]; if (q?.type !== "question") throw new Error("There is nothing left to finish here."); const signal = host.threads.begin(t); a.status = "working"; delete a.error; return run(t, reply(t, a, q.text, t.items.slice(0, Number(n) - 1), signal)); }
  const of = (p: string) => t.items.find((i): i is Answer => i.type === "answer" && i.phase === p), first = of("first"), more = of("more"), info = t.about; if (!first || !more || !info) throw new Error("There is nothing left to finish here.");
  const question = t.items[0]?.type === "question" ? t.items[0].text : "", signal = host.threads.begin(t); for (const x of [first, more]) if (x.status !== "done") { x.status = "working"; delete x.error; }
  return run(t, (async () => {
    const d = await unlessStopped(signal, lib.document(info.filing, info.company, info.doc)), { from = 0, to = 0 } = info; let w: Work;
    if (info.kind === "passage") w = passageWork(d, from, to, info.text ?? "", question, t, first, more);
    else if (info.kind === "report") w = reportWork(d, question, t, first, more);
    else { const s = info.text === undefined ? d.sections.find((y) => y.from === from) : null, { old, x } = await unlessStopped(signal, lib.compareWith(d, s ? { section: s.key } : { from, to }, info.earlier)); w = changesWork(d, old, x, question, t, first, more); }
    await firstThenMore(first, more, { ...w, signal }, hooks(t, w.desk));
  })());
}
async function ask(id: string | null, question: string): Promise<Thread> {
  const t: Thread = host.threads.find(id) ?? { id: crypto.randomUUID(), when: Date.now(), busy: false, items: [], title: titleFrom(question) };
  const before = [...t.items], signal = host.threads.begin(t), a = newAnswer("reply") as Answer;
  t.items.push({ type: "question", text: question }, a); host.threads.save();
  return run(t, reply(t, a, question, before, signal));
}
async function reply(t: Thread, a: Answer, question: string, before: Thread["items"], signal: AbortSignal): Promise<void> {
  const talk = transcript(before.map((i): BaseItem => (i.type === "answer" ? { ...i, text: i.raw ?? i.text } : i))), desk = deskFor(t, a), seen = await unlessStopped(signal, screen(desk)), docs = docsOf(t);
  const hands = Object.keys(docs).length ? `<reports note="Reports used in this conversation, by letter">\n${Object.entries(docs).map(([k, x]) => `${k}: ${safe(x.company)}, ${x.title}`).join("\n")}\n</reports>` : "";
  if (!t.about) {
    const prompt = [`<today>${new Date().toISOString().slice(0, 10)}</today>`, hands, seen, talk && `<conversation>\n${talk}\n</conversation>`, `<question>\n${safe(question)}\n</question>`].filter(Boolean).join("\n");
    await write(a, { ...asked(CHAT, prompt, desk), web: true, signal }, () => desk.finders(), hooks(t, desk)); return;
  }
  const { filing, kind, from, to, text, doc } = t.about, d = await unlessStopped(signal, lib.document(filing, t.about.company, doc)), fits = from !== undefined && to !== undefined && to < d.blocks.length, p = fits && kind === "passage" ? passage(d, from, to, text ?? "") : null; desk.loaded.set("c", d);
  const old = t.about.earlier && fits && main(d) ? await unlessStopped(signal, lib.compareWith(d, { from, to }, t.about.earlier).then((r) => ({ d: r.old, x: r.x }), () => null)) : null; if (old) desk.loaded.set("e", old.d);
  const m = followPacket(d, question, talk, p, await unlessStopped(signal, lib.figuresFor(filing)), old); a.read = m.read;
  await write(a, { ...asked(FOLLOW, [hands, seen, m.prompt].filter(Boolean).join("\n"), desk), web: true, signal }, () => desk.finders(), hooks(t, desk));
}

// ---------- calls from the interface ----------
async function opened(o: any) { const f = goodFiling(o?.filing); return lib.document(f, await lib.name(f), goodDoc(o?.doc) || f.doc); }
function range(d: Loaded, o: any) { const from = Number(o?.from), to = Number(o?.to); if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < from || to >= d.blocks.length) throw new Error("Highlight part of the report first."); return { from, to }; }
const target = (d: Loaded, o: any) => (typeof o?.section === "string" ? { section: o.section } : range(d, o));

function wire(sec: Sec) {
  const { handle } = host;
  handle("search-companies", (q) => lib.search(goodText(q, 80)));
  handle("company", async (cik, older) => {
    const l = await lib.listing(goodCik(cik)), kinds: unknown[] = older === "main" ? ["annual", "quarterly"] : older === "all" ? [] : [older], count = () => l.filings.filter((f) => !kinds.length || kinds.includes(about(f.form)!.group)).length;
    if (typeof older === "string") { const n = count(); for (let k = 0; k < 8 && l.older.length && count() < n + 4; k++) await lib.readOlder(l); } // some banks file thousands of notices a month
    return { cik: l.cik, name: l.name, symbol: l.symbol, industry: l.industry, filings: l.filings.map(describe), more: l.older.length > 0 }; });
  handle("open-filing", (f, doc) => filingView(goodFiling(f), goodDoc(doc)));
  handle("find-filing", async (cik, accession) => { const f = await lib.filing(goodCik(cik), String(accession)); if (!f) throw new Error("That report isn’t among the kinds this app can open."); return describe(f); });
  handle("attachments", (f) => lib.attachments(goodFiling(f)));
  handle("figures", (cik) => lib.figures(goodCik(cik)));
  handle("compare", async (o: any) => {
    const d = await opened(o), { old, x } = await lib.compareWith(d, target(d, o));
    const show = (l: Loaded, i: number | null) => (i === null ? null : { block: i, k: l.blocks[i]!.k, html: l.blocks[i]!.html });
    return { earlier: old.filing, earlierTitle: describeFiling(old.filing), title: x.title, matched: x.was !== null, counts: x.comparison.counts, changes: x.comparison.changes.map((c) => ({ ...c, now: show(d, c.now), was: c.kind === "same" ? null : show(old, c.was) })) };
  });
  handle("explain", async (o: any) => { const d = await opened(o), r = range(d, o); return explain(d, r.from, r.to, goodText(o.text, 40_000), goodText(o.question)); });
  handle("ask-report", async (o: any) => { const q = goodText(o?.question); if (!q) throw new Error("Type a question first."); return askReport(await opened(o), q); });
  handle("explain-changes", async (o: any) => { const d = await opened(o), t = target(d, o), { old, x } = await lib.compareWith(d, t); if (!x.comparison.changes.length) throw new Error("The earlier report has no matching part to compare with."); return explainChanges(d, old, x, "from" in t ? t : {}, goodText(o.question)); });
  handle("ask", (id, q) => { const text = goodText(q); if (!text) throw new Error("Type a question first."); return ask(typeof id === "string" ? id : null, text); });
  handle("retry", (id, n) => retry(id, n));
  handle("save-contact", async (s) => {
    const text = goodText(s, 200); if (!text) { host.saveSettings({ contact: "" }); return; }
    const c = goodContact(text); if (!c) throw new Error("That doesn’t look like an email address.");
    await sec.tryContact(c); lib.forgetNames(); host.saveSettings({ contact: c });
  });
  handle("clear-downloads", () => { cache.clear(); lib.clear(); });
}

startApp<Settings, Thread>({
  dir: path.dirname(fileURLToPath(import.meta.url)), background: "#3a2c36",
  defaults: () => ({ thinking: "medium", contact: "", saved: [], recent: [] }),
  acceptSettings(now, s) { if (Array.isArray(s.saved)) now.saved = goodSaved(s.saved); if (Array.isArray(s.recent) && !s.recent.length) now.recent = []; },
  extraSettings: () => { const { saved, recent, contact } = prefs(); return { saved, recent, contact, downloads: cache.size() }; },
  personal: { about: ABOUT, instructions: () => [
    { title: "General questions and chats", when: "Used when you ask something without starting from a report.", system: CHAT, chat: true },
    { title: "First answer about a passage", when: "Used for the quick answer when you highlight something.", system: QUICK, chat: true },
    { title: "First answer about a passage, when you typed something", when: "Used when you highlight something and type a question or a request.", system: QUICK_ASKED, chat: true },
    { title: "Fuller answer about a passage", when: "Used for the longer answer below it.", system: DEEP, chat: false },
    { title: "First answer about changes", when: "Used for the quick answer about what changed since last year.", system: CHANGES_QUICK, chat: true },
    { title: "First answer about changes, when you typed something", when: "Used when you type a question or a request about what changed.", system: CHANGES_ASKED, chat: true },
    { title: "Fuller answer about changes", when: "Used for the longer answer below it.", system: CHANGES_DEEP, chat: false },
    { title: "First answer about a whole report", when: "Used for the quick answer to a question about the report.", system: QUESTION_QUICK, chat: true },
    { title: "Fuller answer about a whole report", when: "Used for the longer answer below it.", system: QUESTION_DEEP, chat: false },
    { title: "Follow-up questions", when: "Used when you ask more below an answer.", system: FOLLOW, chat: true },
  ] },
  summary: (t) => (t.about ? { kind: t.about.kind } : {}),
  setup(h) { host = h; cache = new DiskCache(h.data("downloads")); const sec = new Sec(cache, () => goodContact(h.settings().contact)); lib = new Library(sec); for (const t of h.threads.list()) mend(t); wire(sec); },
});
