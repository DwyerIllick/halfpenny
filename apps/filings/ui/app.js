import { html, render, useEffect, useRef, useState } from "./shell/preact.js";
import { IconButton } from "./shell/icons.js";
import { AppBar, Divider, PanelHead, Rail, Toast, useLayout, usePerform, useSuite } from "./shell/kit.js";
import { ClaudeNotice, problem, Shell } from "./shell/shell.js";
import { Answers } from "./answers.js";
import { Changes } from "./changes.js";
import { Contact } from "./contact.js";
import { createDocument } from "./document.js";
import { FiguresView } from "./figures.js";
import { Sidebar } from "./sidebar.js";

const FIRST = [["AAPL", "Apple"], ["NKE", "Nike"], ["DIS", "Disney"]];
const api = window.suite, SIZES = [14, 15, 16, 17, 18.5, 20, 22, 25];
const LAYOUT = { side: 250, reader: 400, contents: 230, showContents: true, letters: 3, sideBySide: false, min: {}, big: null };
/** Tells the documents of a report apart. */
const keyOf = (f, file) => `${f.accession}/${file || f.doc}`, pause = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const LETTERS = { smallest: () => 0, smaller: (n) => Math.max(0, n - 1), normal: () => LAYOUT.letters, larger: (n) => Math.min(SIZES.length - 1, n + 1), largest: () => SIZES.length - 1 };
const megabytes = (n) => `${(n / 1e6).toFixed(n < 1e7 ? 1 : 0)} MB`;

function App() {
  const suite = useSuite(), { sheet, setSheet, settings, setSettings, claude, usage, tell, setNote } = suite, { layout, lay, minimize, expand } = useLayout(LAYOUT);
  const [chosen, setChosen] = useState(null), [company, setCompany] = useState(null), [doc, setDoc] = useState(null), [loading, setLoading] = useState(""), [error, setError] = useState(""), [files, setFiles] = useState([]);
  const [view, setView] = useState("report"), [place, setPlace] = useState(0), [picked, setPicked] = useState(null), [question, setQuestion] = useState(""), [find, setFind] = useState(""), [hits, setHits] = useState(null), [back, setBack] = useState(null);
  const [cmp, setCmp] = useState({ where: {} }), [figs, setFigs] = useState({}), [threads, setThreads] = useState([]), [thread, setThread] = useState(null), [chat, setChat] = useState(false), [sending, setSending] = useState(false), [wide, setWide] = useState(innerWidth), [middle, setMiddle] = useState(999), [peek, setPeek] = useState({}), [marked, setMarked] = useState({});
  const box = useRef(), page = useRef(null), openId = useRef(null), wanted = useRef(0), chosenCik = useRef(null), comparing = useRef(0), now = useRef({}); now.current = { doc, view, thread, question, picked, marked, back, place };
  // Claude may move the screen only for the conversation on it, and only until the reader goes somewhere else by hand. `hand` is when the reader last touched the report.
  const took = useRef(null), hand = useRef(0), asking = useRef(null), mine = () => { took.current = openId.current; };
  // In a small window the report gets the room: the list of reports and the contents stay out of the way until asked for.
  const narrow = wide < 1080 && !!doc, tight = middle < 600;
  useEffect(() => { const f = () => setWide(innerWidth), o = new ResizeObserver(([e]) => setMiddle(e.contentRect.width)); addEventListener("resize", f); o.observe(document.querySelector(".center")); return () => { removeEventListener("resize", f); o.disconnect(); }; }, []);
  useEffect(() => setPeek({}), [narrow, tight, doc]);
  useEffect(() => page.current?.keep(), [layout.letters]); // larger letters move every line
  const refreshThreads = () => api.threads().then(setThreads);
  useEffect(() => { refreshThreads(); page.current = createDocument(box.current, { select: (s) => { setPicked(s); if (s) setNote(""); }, place: setPlace, hand: () => { hand.current = Date.now(); }, jump: (i) => page.current.go(i) }); return api.onThread((t) => { if (t.id === openId.current) setThread(t); if (!t.busy) refreshThreads(); }); }, []);

  const choose = async (c) => { setChosen(c); setCompany(null); chosenCik.current = c?.cik ?? null; if (!c) return; try { const r = await api.company(c.cik); if (chosenCik.current === c.cik) { setCompany(r); setChosen({ cik: r.cik, name: r.name, symbol: r.symbol }); } } catch (e) { if (chosenCik.current === c.cik) { setChosen(null); tell(e); } } };
  /** `then` runs once the text is on the page. */
  const openFiling = async (f, { file = "", then, keepThread = false, keepBack = false } = {}) => {
    const id = ++wanted.current; if (!keepBack) setBack(null);
    const had = now.current.doc; if (had && keyOf(had.filing, had.doc) === keyOf(f, file)) { setView("report"); setLoading(""); setError(""); if (then) setTimeout(() => then(had), 0); return true; }
    setLoading("Getting the report from SEC…"); setError(""); setView("report"); setPicked(null); setFind(""); setHits(null); if (!keepThread && now.current.thread?.about) { openId.current = null; setThread(null); setChat(false); } // a general conversation can go on beside any report
    try {
      const d = await api.openFiling(f, file); if (id !== wanted.current) return false;
      if (d.filing.accession !== had?.filing.accession) { setFiles([]); if (["news", "annual", "proxy"].includes(d.group)) api.attachments(d.filing).then((l) => { if (now.current.doc?.filing.accession === d.filing.accession) setFiles(l); }, () => {}); }
      setDoc(d); now.current.doc = d; comparing.current++; setCmp({ where: {} }); setPlace(0); setLoading(""); page.current.show(d.blocks); const m = now.current.marked[keyOf(d.filing, d.doc)]; if (m) { page.current.marks(m.list); putMarked({ ...now.current.marked, [keyOf(d.filing, d.doc)]: { ...m, at: -1 } }); } if (chosenCik.current !== f.cik) choose({ cik: f.cik, name: d.company, symbol: "" }); suite.refresh(); if (then) setTimeout(() => then(d), 0); return true;
    } catch (e) { if (id === wanted.current) { setLoading(""); setError(problem(e)); setDoc(null); now.current.doc = null; page.current.show([]); } return false; }
  };
  const compare = async (where, d = doc) => {
    setView("changes"); setCmp({ where, loading: true });
    const id = ++comparing.current; let next; try { next = { where, data: await api.compare({ filing: d.filing, doc: d.doc, ...where }) }; } catch (e) { next = { where, error: problem(e) }; } if (id === comparing.current) setCmp(next); return next; // only the newest one counts
  };
  const figures = async () => { setView("figures"); const cik = now.current.doc.filing.cik; if (figs.cik === cik && (figs.data || figs.loading)) return; setFigs({ cik, loading: true }); let next; try { next = { cik, data: await api.figures(cik) }; } catch (e) { next = { cik, error: problem(e) }; } setFigs((f) => (f.cik === cik ? next : f)); };
  const sectionHere = doc?.sections.findLast((s) => s.from <= place && s.key !== "start") ?? doc?.sections.find((s) => s.key !== "start") ?? doc?.sections[0]; // the cover page is seldom what someone wants to compare
  const showChanges = () => compare(picked ? { from: picked.from, to: picked.to } : { section: sectionHere.key });

  /** The report behind a letter in an answer: c is the one the conversation is about, e the one from a year earlier. */
  const docOf = (side, t = now.current.thread) => { const a = t?.about, x = t?.docs?.[side]; return x ? { filing: x.filing, file: x.doc } : side === "e" ? (a?.earlier ?? cmp.data?.earlier) && { filing: a?.earlier ?? cmp.data.earlier } : side === "c" && a ? { filing: a.filing, file: a.doc } : null; };
  /** Opens a report in place of the one on screen, and remembers the way back. Gives false when something else was opened meanwhile. */
  const visit = (f, file) => new Promise((done) => {
    const from = now.current.doc, b = now.current.back, moved = from && keyOf(from.filing, from.doc) !== keyOf(f, file); if (layout.big === "reader") lay({ big: null });
    if (b && keyOf(b.filing, b.file) === keyOf(f, file)) setBack(null); else if (moved && !b) setBack({ filing: from.filing, file: from.doc, y: page.current.position(), company: from.company, title: `${from.filing.form} for ${from.filing.period.slice(0, 4)}` });
    openFiling(f, { file, keepThread: true, keepBack: true, then: () => done(true) }).then((ok) => { if (!ok) done(false); });
  });
  /** Follows a quote or a "part read" to its place. */
  const go = async (side, block, quote) => { const x = docOf(side); if (!x) return; mine(); if (await visit(x.filing, x.file)) page.current.go(block, quote); };
  const goBack = () => { const b = back; setBack(null); return new Promise((done) => openFiling(b.filing, { file: b.file, keepThread: true, then: () => { page.current.restore(b.y); done(true); } }).then((ok) => { if (!ok) done(false); })); };
  const showBlock = async (side, block) => { mine(); if (side === "c") { setView("report"); setTimeout(() => page.current.go(block), 0); } else if (await visit(cmp.data.earlier)) page.current.go(block); };

  // ---------- passages Claude marked ----------
  const putMarked = (m) => { now.current.marked = m; setMarked(m); }, listed = (list, at) => ({ list, at });
  /** The marks of a conversation by document. In each, the newest answer that marked something counts. */
  const marksOf = (t, only) => { const out = {}; for (const i of only ? [only] : t?.items ?? []) { const by = {}; for (const m of i.marks ?? []) { const x = docOf(m.side, t); if (x) (by[keyOf(x.filing, x.file)] ??= []).push(m); } for (const k in by) out[k] = listed(by[k], -1); } return out; };
  /** Selects one marked passage in the open report, as if the reader had highlighted it. A question being typed keeps its own passage. */
  const showMark = (at, move = true) => { const d = now.current.doc, key = d && keyOf(d.filing, d.doc), m = now.current.marked[key]; if (!m) return; const typed = now.current.question.trim(), s = page.current.marks(m.list, typed ? -1 : at, move); if (s) setPicked({ ...s, marked: true }); else if (typed && move) page.current.go(m.list[at].from, m.list[at].text); putMarked({ ...now.current.marked, [key]: listed(m.list, at) }); };
  const clearMarks = () => { const d = now.current.doc; if (!d) return; const { [keyOf(d.filing, d.doc)]: _, ...rest } = now.current.marked; putMarked(rest); page.current.marks([]); if (now.current.picked?.marked) { page.current.passage(null); setPicked(null); } };
  const goMark = async (item, n) => { mine(); const m = item.marks[n], x = docOf(m.side); if (!x) return; putMarked({ ...now.current.marked, ...marksOf(now.current.thread, item) }); if (await visit(x.filing, x.file)) showMark(item.marks.filter((y) => y.side === m.side).indexOf(m)); };

  // ---------- what Claude may do here ----------
  const BUSY = { shown: false, why: "the reader is looking at something else now." }, may = (a) => openId.current === a.thread && took.current !== a.thread;
  const act = (f) => async (a) => { await asking.current; return may(a) ? f(a) : BUSY; };
  const at = async (a, f) => ((await visit(a.filing, a.doc)) && may(a) ? f?.() ?? { shown: true } : BUSY);
  usePerform({
    screen: () => ({ report: reading ? { filing: doc.filing, doc: doc.doc } : null, view, place, picked: picked && { from: picked.from, to: picked.to }, company: chosen?.name ?? null }),
    refresh: () => suite.refresh(),
    open: act((a) => at(a, () => { if (Number.isInteger(a.block)) { page.current.clearCited(); page.current.go(a.block); } })),
    mark: async (a) => {
      await asking.current; if (openId.current !== a.thread) return BUSY; const first = a.groups[0], key = keyOf(first.filing, first.doc), had = now.current.marked[key], more = !!had && had.at >= 0 && had.list.every((m) => first.marks.some((x) => x.side === m.side && x.from === m.from && x.text === m.text));
      putMarked({ ...now.current.marked, ...Object.fromEntries(a.groups.map((g) => [keyOf(g.filing, g.doc), listed(g.marks, -1)])) });
      if (!may(a)) { const d = now.current.doc; if (d && keyOf(d.filing, d.doc) === key) page.current.marks(first.marks); return { shown: false, why: "the reader is looking at something else now. The passages are marked and can be opened from your answer." }; }
      return at({ ...first, thread: a.thread }, () => { const calm = !more && Date.now() - hand.current > 3000; showMark(more ? had.at : 0, calm); if (more) return { shown: true, why: "The new ones were added to those already there, and the page stayed where it was." }; return calm ? { shown: true } : { shown: true, why: "The reader was scrolling, so the page stayed where it was." }; });
    },
    clear: act(() => { clearMarks(); page.current.clearCited(); return { shown: true }; }),
    find: act((a) => at(a, () => { const n = search(a.words)?.count ?? 0; return n ? { shown: true, why: `They appear ${n} ${n === 1 ? "time" : "times"}.` } : { shown: false, why: "those exact words don't appear in the text." }; })),
    changes: act((a) => at(a, () => compare(a.where, now.current.doc).then((r) => (r.error ? { shown: false, why: r.error } : { shown: true })))),
    figures: act(async (a) => { if (now.current.doc?.filing.cik !== a.cik) return { shown: false, why: "no report of that company is open." }; await figures(); return { shown: true }; }),
    back: act(async () => (now.current.back ? ((await goBack()) ? { shown: true } : BUSY) : { shown: false, why: "there is no earlier report to go back to." })),
    layout: act(async (a) => {
      if (a.text_size) lay({ letters: LETTERS[a.text_size](layout.letters) }); if (a.changes_layout) lay({ sideBySide: a.changes_layout === "side by side" });
      if (a.contents_list !== undefined) (tight ? setPeek({ ...peek, contents: a.contents_list }) : lay({ showContents: a.contents_list }));
      if (a.reports_panel !== undefined) { if (narrow) setPeek({ ...peek, side: a.reports_panel }); lay({ min: { ...layout.min, side: !a.reports_panel }, big: null }); }
      if (a.expand) lay({ big: { report: "document", explanation: "reader", neither: null }[a.expand] });
      if (a.view && !reading) return { shown: false, why: "no report is open." }; if (a.view === "report") setView("report"); if (a.view === "figures") await figures();
      if (a.view === "changes") { if (!comparable) return { shown: false, why: "this kind of report has no earlier one to compare with." }; const r = await showChanges(); if (r?.error) return { shown: false, why: r.error }; }
      return { shown: true };
    }),
  });

  const setOpen = (t) => { openId.current = t?.id ?? null; took.current = null; now.current.thread = t; setThread(t); setNote(""); }, reveal = () => { if (layout.min.reader || layout.big) lay({ min: { ...layout.min, reader: false }, big: null }); };
  const reopen = (t = thread) => { const a = t?.about; if (a) return openFiling(a.filing, { file: a.doc, keepThread: true, then: (d) => { page.current.clearCited(); if (a.kind === "changes") { const s = !a.text && d.sections.find((x) => x.from === a.from); return compare(s ? { section: s.key } : { from: a.from, to: a.to }, d); } if (a.kind === "passage") { page.current.passage(a, true); setPicked({ from: a.from, to: a.to, text: a.text }); } } }); };
  const openThread = async (id) => {
    const t = await api.thread(id); if (!t) return refreshThreads(); setChat(!t.about); setOpen(t); reveal(); putMarked(marksOf(t)); page.current.marks([]);
    const last = t.items.findLast((i) => i.marks?.length); if (t.about && !last) return reopen(t); if (!last) return; const x = docOf(last.marks[0].side, t); if (x && (await visit(x.filing, x.file)) && openId.current === id) showMark(0); else if (t.about && openId.current === id && !x) reopen(t);
  };
  /** Starts an answer. What Claude does on screen waits until the conversation it belongs to is there. */
  const begin = async (start) => { const p = start(); asking.current = p.then(() => {}, () => {}); try { const t = await p; setOpen(t); refreshThreads(); return t; } catch (e) { tell(e); return null; } };
  const ask = (q) => { const id = thread?.id ?? null; reveal(); return begin(() => api.ask(id, q)); }, retry = (n) => begin(() => api.retry(thread.id, n));
  const tryOne = async (symbol) => { try { const c = (await api.searchCompanies(symbol)).find((x) => x.symbol === symbol); if (c) choose(c); } catch (e) { tell(e); } };
  const removeThread = async (id) => { await api.deleteThread(id); if (id === openId.current) setOpen(null); refreshThreads(); };
  const newChat = () => { setOpen(null); setChat(true); reveal(); }, surprise = () => { newChat(); begin(() => api.ask(null, "Pull up an interesting company’s annual report, highlight the parts worth reading, and break it down for me.")); };
  const toggleSaved = async (c) => { const s = settings.saved, next = s.some((x) => x.cik === c.cik) ? s.filter((x) => x.cik !== c.cik) : [...s, { cik: c.cik, symbol: c.symbol, name: c.name }]; setSettings({ ...settings, saved: next }); await api.saveSettings({ saved: next }).catch(tell); };
  const send = async (e) => {
    e.preventDefault(); if (sending || !can) return; const o = { filing: doc.filing, doc: doc.doc, question }; setSending(true);
    const t = await begin(() => (view === "changes" ? api.explainChanges({ ...o, ...cmp.where }) : picked ? api.explain({ ...o, ...picked }) : api.askReport(o))); if (t) { setQuestion(""); setChat(false); reveal(); } setSending(false);
  };
  const search = (w) => { setFind(w); const r = w.trim().length > 1 ? page.current.find(w) : (page.current.find(""), null); setHits(r); return r; };
  useEffect(() => { const f = (e) => { if ((e.metaKey || e.ctrlKey) && e.key === "f" && now.current.doc) { e.preventDefault(); setView("report"); setTimeout(() => { const i = document.querySelector("#find-in"); i?.focus(); i?.select(); }, 0); } }; addEventListener("keydown", f); return () => removeEventListener("keydown", f); }, []);

  const big = layout.big, hide = { side: (narrow ? !peek.side : layout.min.side) || !!big, reader: layout.min.reader || big === "document" }, center = big !== "reader", ready = !!settings?.contact, reading = doc && !loading && !error, comparable = doc && doc.group !== "news" && doc.group !== "offering" && doc.doc === doc.filing.doc;
  const can = reading && claude?.state === "ready" && (view === "changes" ? cmp.data?.changes.length > 0 : picked || question.trim());
  const marks = view === "report" && reading ? marked[keyOf(doc.filing, doc.doc)] : null, stepMark = (d) => { hand.current = Date.now(); showMark(marks.at < 0 && d < 0 ? marks.list.length - 1 : (marks.at + d + marks.list.length) % marks.list.length); };
  const here = doc?.outline.findLast((o) => o.block <= place)?.block, contents = (tight ? peek.contents : layout.showContents) && view === "report" && doc?.outline.length > 1;
  useEffect(() => { document.querySelector(".contents .here")?.scrollIntoView({ block: "nearest" }); }, [here, contents]);
  return html`<div class="app">
    <${AppBar} name="Halfpenny Filings" suite=${suite} /><${ClaudeNotice} claude=${claude} update=${suite.setClaude} />
    <main style=${{ "--side": `${layout.side}px`, "--reader": `${layout.reader}px`, "--contents": `${layout.contents}px`, "--letters": `${SIZES[layout.letters]}px` }} class=${big ? `big-${big}` : ""}>
      ${hide.side ? html`<${Rail} icon="list" label="Reports" open=${() => { setPeek({ ...peek, side: true }); lay({ min: { ...layout.min, side: false }, big: null }); }} />` : html`<div class="panel side"><${PanelHead} title="Reports" minimize=${() => (narrow ? setPeek({ ...peek, side: false }) : minimize("side", true))} />
        <${Sidebar} ...${{ ready, company, setCompany, chosen, choose, openThread, removeThread, newChat, threads, toggleSaved }} openFiling=${(f) => { mine(); openFiling(f); }} current=${doc?.filing.accession} saved=${settings?.saved ?? []} recent=${settings?.recent ?? []} threadId=${thread?.id} setUp=${() => setSheet("settings")} /></div>
        <${Divider} vertical label="Reports width" value=${layout.side} min=${190} max=${() => 420} set=${(side) => lay({ side })} reset=${() => lay({ side: LAYOUT.side })} />`}
      <div class="center" hidden=${!center}>
        ${doc && html`<div class="doc-head"><div class="doc-title"><h1 title=${doc.about}>${doc.company}</h1><p class="soft">${doc.title}${doc.event ? `. ${doc.event}` : ""}</p></div>
          <${IconButton} name=${big === "document" ? "shrink" : "expand"} label=${big === "document" ? "Shrink the report" : "Expand the report"} onClick=${() => expand("document")} />
          <div class="doc-tools"><div class="seg" role="tablist" aria-label="View"><button role="tab" aria-selected=${view === "report"} onClick=${() => { mine(); setView("report"); }}>Report</button>${comparable && html`<button role="tab" aria-selected=${view === "changes"} onClick=${() => { mine(); showChanges(); }} title="Compare this section, or the passage you highlighted, with the report from a year earlier">What changed</button>`}<button role="tab" aria-selected=${view === "figures"} onClick=${() => { mine(); figures(); }}>Key figures</button></div>
            ${view === "report" && html`<button class="tool" aria-pressed=${!!contents} onClick=${() => (tight ? setPeek({ ...peek, contents: !peek.contents }) : lay({ showContents: !layout.showContents }))}>Contents</button>
            <form class="find-in" onSubmit=${(e) => { e.preventDefault(); if (hits?.count) setHits(page.current.step(1)); }}><input id="find-in" type="search" aria-label="Find in this report" placeholder="Find in this report" value=${find} onInput=${(e) => search(e.target.value)} onKeyDown=${(e) => { if (e.key === "Enter" && e.shiftKey && hits?.count) { e.preventDefault(); setHits(page.current.step(-1)); } }} />${hits && html`<span class="soft" role="status">${hits.count ? `${hits.at + 1} of ${hits.count >= 2000 ? "2,000 or more" : hits.count}` : "Not found"}</span>${hits.count > 1 && html`<button type="button" class="link" onClick=${() => setHits(page.current.step(-1))}>Previous</button><button class="link">Next</button>`}`}</form>
            <div class="seg letters" aria-label="Text size"><button aria-label="Smaller text" title="Smaller text" disabled=${layout.letters < 1} onClick=${() => lay({ letters: layout.letters - 1 })}>A</button><button aria-label="Larger text" title="Larger text" disabled=${layout.letters >= SIZES.length - 1} onClick=${() => lay({ letters: layout.letters + 1 })}>A</button></div>`}
            <a class="soft source" href=${doc.page} target="_blank" rel="noopener">Open on SEC’s site</a></div>
          ${files.length > 0 && view === "report" && html`<label class="files"><span class="soft">Document</span><select value=${doc.doc} onChange=${(e) => { mine(); openFiling(doc.filing, { file: e.target.value, keepThread: true }); }}><option value=${doc.filing.doc}>The report itself</option>${files.map((x) => html`<option value=${x.doc}>${x.type}: ${x.name}</option>`)}</select></label>`}</div>`}
        ${back && html`<p class="back">You are reading ${doc && doc.company !== back.company ? `${doc.company}: ` : ""}the ${doc?.filing.period.slice(0, 4)} report. <button class="link" onClick=${() => { mine(); goBack(); }}>Go back to ${doc && doc.company !== back.company ? `${back.company}, ` : "the "}${back.title}</button></p>`}
        ${marks && html`<div class="mark-bar"><p role="status"><b>${marks.at < 0 ? `${marks.list.length} highlighted ${marks.list.length === 1 ? "passage" : "passages"}` : `Highlight ${marks.at + 1} of ${marks.list.length}`}</b>${marks.at >= 0 && marks.list[marks.at].why ? html` <span title=${marks.list[marks.at].why}>${marks.list[marks.at].why}</span>` : ""}</p>${marks.list.length > 1 && marks.at >= 0 && html`<button class="link" onClick=${() => stepMark(-1)}>Previous</button>`}${(marks.list.length > 1 || marks.at < 0) && html`<button class="link" onClick=${() => stepMark(1)}>${marks.at < 0 ? "Show" : "Next"}</button>`}<button class="link" onClick=${clearMarks}>Clear</button></div>`}
        <div class="sheet-of-paper"><div class=${`contents-wrap ${contents ? "" : "none"}`}>${contents && html`<nav key=${keyOf(doc.filing, doc.doc)} class="contents" aria-label="Contents">${doc.outline.map((o) => html`<button key=${o.block + o.title} class=${`l${o.level} ${o.block === here ? "here" : ""}`} onClick=${() => { hand.current = Date.now(); page.current.clearCited(); page.current.go(o.block); if (tight) setPeek({ ...peek, contents: false }); }}>${o.title}</button>`)}</nav><${Divider} vertical label="Contents width" value=${layout.contents} min=${150} max=${() => 380} set=${(c) => lay({ contents: c })} reset=${() => lay({ contents: LAYOUT.contents })} />`}</div>
          <div class="doc" ref=${box} tabindex="0" aria-label="Report text" hidden=${!reading || view !== "report"}></div>
          ${reading && view === "changes" && html`<div class="doc"><${Changes} ...${cmp} sections=${doc.sections} choose=${(w) => { mine(); compare(w); }} side=${layout.sideBySide} setSide=${(s) => lay({ sideBySide: s })} show=${showBlock} now=${doc.filing.period.slice(0, 4)} /></div>`}
          ${reading && view === "figures" && html`<div class="doc"><${FiguresView} ...${figs} name=${doc.company} open=${async (a) => { mine(); try { await openFiling(await api.findFiling(doc.filing.cik, a)); } catch (e) { tell(e); } }} /></div>`}
          ${!reading && html`<div class="doc start">${loading ? html`<p class="soft" role="status">${loading}</p>` : error ? html`<p class="error" role="alert">${error}</p>${!ready && html`<button class="button" onClick=${() => setSheet("settings")}>Open Settings</button>`}` : settings && !ready ? html`<${Contact} done=${suite.refresh} />` : settings && html`<div class="hello"><h1>Open a company’s report</h1><p>Type a company’s name or symbol on the left, then choose a report. The annual report, called a 10-K, is the best place to begin. It explains what the company does, what could go wrong, and how the year went.</p><p>Highlight anything you would like explained.</p><p>If you just want to look around, open ${FIRST.map(([symbol, name], i) => html`${i === FIRST.length - 1 ? " or " : i ? ", " : ""}<button class="link" onClick=${() => tryOne(symbol)}>${name}</button>`)}. Or <button class="link" disabled=${claude?.state !== "ready"} onClick=${surprise}>ask Claude to choose one</button>, show you the parts worth reading and explain them.</p></div>`}</div>`}</div>
        ${reading && html`<form class="ask" onSubmit=${send}><p class=${picked || view === "changes" ? "" : "soft"}>${view === "changes" ? (cmp.data?.changes.length ? "Find out which of these changes matter, or ask about them." : "Choose a section to compare.") : picked ? html`<q>${picked.text.replace(/\s+/g, " ").slice(0, 170)}${picked.text.length > 170 ? "…" : ""}</q> ${comparable && html`<button type="button" class="link" onClick=${() => { mine(); showChanges(); }}>See what changed here since last year</button>`}` : "Highlight a passage to have it explained, ask about the whole report, or say what you want to see."}</p>
          <div><input aria-label="Your question" placeholder=${view === "changes" ? "Ask about these changes, or leave blank" : picked ? "Ask about the highlighted passage, or leave blank for an explanation" : "Ask about the whole report, or for something to be highlighted"} value=${question} onInput=${(e) => setQuestion(e.target.value)} /><button class="button main" disabled=${!can || sending}>${view === "changes" ? "Explain these changes" : picked ? "Explain this passage" : "Ask"}</button></div></form>`}
      </div>
      ${hide.reader ? html`<${Rail} icon="page" label="Explanation" open=${() => lay({ min: { ...layout.min, reader: false }, big: null })} />` : html`${center && html`<${Divider} vertical flip label="Explanation width" value=${layout.reader} min=${280} max=${() => Math.max(300, innerWidth - 540)} set=${(reader) => lay({ reader })} reset=${() => lay({ reader: LAYOUT.reader })} />`}
        <section class="panel read" aria-label="Explanation"><${PanelHead} title=${chat ? "Conversation" : "Explanation"} name="Explanation" big=${big === "reader"} expand=${() => expand("reader")} minimize=${big !== "reader" && (() => minimize("reader", true))} />
          <${Answers} ...${{ thread, chat, ask, retry, go, goMark }} contact=${() => setSheet("settings")} reopen=${() => reopen()} stop=${() => api.stop(thread.id)} wide=${big === "reader"} /></section>`}
    </main><${Toast} suite=${suite} />
    <${Shell} tab=${sheet} setTab=${setSheet} settings=${settings} change=${suite.save} claude=${claude} usage=${usage}>
      <${Contact} key=${settings?.contact} plain contact=${settings?.contact} done=${suite.refresh} />
      <div class="field"><span>Downloaded reports<small>Reports are kept on this computer so they open quickly next time. The oldest are removed after 400 MB.</small></span><span class="soft">${megabytes(settings?.downloads ?? 0)} <button class="link" onClick=${async () => { await api.clearDownloads(); suite.refresh(); }}>Clear</button></span></div>
    <//></div>`;
}
render(html`<${App} />`, document.getElementById("app"));
