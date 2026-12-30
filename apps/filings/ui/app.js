import { html, render, useEffect, useRef, useState } from "./shell/preact.js";
import { IconButton } from "./shell/icons.js";
import { AppBar, Divider, PanelHead, Rail, Toast, useLayout, useSuite } from "./shell/kit.js";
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
const megabytes = (n) => `${(n / 1e6).toFixed(n < 1e7 ? 1 : 0)} MB`;

function App() {
  const suite = useSuite(), { sheet, setSheet, settings, setSettings, claude, usage, tell, setNote } = suite, { layout, lay, minimize, expand } = useLayout(LAYOUT);
  const [chosen, setChosen] = useState(null), [company, setCompany] = useState(null), [doc, setDoc] = useState(null), [loading, setLoading] = useState(""), [error, setError] = useState(""), [files, setFiles] = useState([]);
  const [view, setView] = useState("report"), [place, setPlace] = useState(0), [picked, setPicked] = useState(null), [question, setQuestion] = useState(""), [find, setFind] = useState(""), [hits, setHits] = useState(null), [back, setBack] = useState(null);
  const [cmp, setCmp] = useState({ where: {} }), [figs, setFigs] = useState({}), [threads, setThreads] = useState([]), [thread, setThread] = useState(null), [chat, setChat] = useState(false), [sending, setSending] = useState(false), [wide, setWide] = useState(innerWidth), [middle, setMiddle] = useState(999), [peek, setPeek] = useState({});
  const box = useRef(), page = useRef(null), openId = useRef(null), wanted = useRef(0), chosenCik = useRef(null), now = useRef({}); now.current = { doc, view };
  // In a small window the report gets the room: the list of reports and the contents stay out of the way until asked for.
  const narrow = wide < 1080 && !!doc, tight = middle < 600;
  useEffect(() => { const f = () => setWide(innerWidth), o = new ResizeObserver(([e]) => setMiddle(e.contentRect.width)); addEventListener("resize", f); o.observe(document.querySelector(".center")); return () => { removeEventListener("resize", f); o.disconnect(); }; }, []);
  useEffect(() => setPeek({}), [narrow, tight, doc]);
  const refreshThreads = () => api.threads().then(setThreads);
  useEffect(() => { refreshThreads(); page.current = createDocument(box.current, { select: (s) => { setPicked(s); if (s) setNote(""); }, place: setPlace, jump: (i) => page.current.go(i) }); return api.onThread((t) => { if (t.id === openId.current) setThread(t); if (!t.busy) refreshThreads(); }); }, []);

  const choose = async (c) => { setChosen(c); setCompany(null); chosenCik.current = c?.cik ?? null; if (!c) return; try { const r = await api.company(c.cik); if (chosenCik.current === c.cik) { setCompany(r); setChosen({ cik: r.cik, name: r.name, symbol: r.symbol }); } } catch (e) { if (chosenCik.current === c.cik) { setChosen(null); tell(e); } } };
  /** `then` runs once the text is on the page. */
  const openFiling = async (f, { file = "", then, keepThread = false, keepBack = false } = {}) => {
    const id = ++wanted.current; if (!keepBack) setBack(null);
    if (doc?.filing.accession === f.accession && doc.doc === (file || f.doc)) { setView("report"); setLoading(""); setError(""); if (then) setTimeout(() => then(doc), 0); return true; }
    setLoading("Getting the report from SEC…"); setError(""); setView("report"); setPicked(null); setFind(""); setHits(null); if (!keepThread) { openId.current = null; setThread(null); setChat(false); }
    try {
      const d = await api.openFiling(f, file); if (id !== wanted.current) return false;
      if (d.filing.accession !== doc?.filing.accession) { setFiles([]); if (["news", "annual", "proxy"].includes(d.group)) api.attachments(f).then((l) => { if (id === wanted.current) setFiles(l); }, () => {}); }
      setDoc(d); setCmp({ where: {} }); setPlace(0); setLoading(""); page.current.show(d.blocks); if (chosenCik.current !== f.cik) choose({ cik: f.cik, name: d.company, symbol: "" }); suite.refresh(); if (then) setTimeout(() => then(d), 0); return true;
    } catch (e) { if (id === wanted.current) { setLoading(""); setError(problem(e)); setDoc(null); page.current.show([]); } return false; }
  };
  const compare = async (where, d = doc) => {
    setView("changes"); setCmp({ where, loading: true });
    const key = JSON.stringify(where); try { const r = await api.compare({ filing: d.filing, doc: d.doc, ...where }); setCmp((c) => (JSON.stringify(c.where) === key ? { where, data: r } : c)); } catch (e) { setCmp((c) => (JSON.stringify(c.where) === key ? { where, error: problem(e) } : c)); }
  };
  const figures = async () => { setView("figures"); const cik = doc.filing.cik; if (figs.cik === cik && figs.data) return; setFigs({ cik, loading: true }); try { setFigs({ cik, data: await api.figures(cik) }); } catch (e) { setFigs({ cik, error: problem(e) }); } };
  const sectionHere = doc?.sections.findLast((s) => s.from <= place && s.key !== "start") ?? doc?.sections.find((s) => s.key !== "start") ?? doc?.sections[0]; // the cover page is seldom what someone wants to compare
  const showChanges = () => compare(picked ? { from: picked.from, to: picked.to } : { section: sectionHere.key });

  /** Follows a quote or a "part read" to its place. Side "e" is the earlier report used for comparison. */
  const go = async (side, block, quote) => {
    const about = thread?.about, f = side === "e" ? about?.earlier ?? cmp.data?.earlier : about?.filing ?? doc?.filing; if (!f) return;
    if (layout.big === "reader") lay({ big: null }); const from = doc;
    if (from && f.accession !== from.filing.accession && !back) setBack({ filing: from.filing, file: from.doc, y: page.current.position(), title: `${from.filing.form} for ${from.filing.period.slice(0, 4)}` });
    if (back && f.accession === back.filing.accession) setBack(null);
    await openFiling(f, { keepThread: true, keepBack: true, then: () => page.current.go(block, quote) });
  };
  const goBack = () => { const b = back; setBack(null); openFiling(b.filing, { file: b.file, keepThread: true, then: () => page.current.restore(b.y) }); };
  const showBlock = (side, block) => { if (side === "c") { setView("report"); setTimeout(() => page.current.go(block), 0); return; } setBack({ filing: doc.filing, file: doc.doc, y: page.current.position(), title: `${doc.filing.form} for ${doc.filing.period.slice(0, 4)}` }); openFiling(cmp.data.earlier, { keepThread: true, keepBack: true, then: () => page.current.go(block) }); };

  const setOpen = (t) => { openId.current = t?.id ?? null; setThread(t); setNote(""); }, reveal = () => { if (layout.min.reader || layout.big) lay({ min: { ...layout.min, reader: false }, big: null }); };
  const reopen = (t = thread) => { const a = t?.about; if (a) return openFiling(a.filing, { keepThread: true, then: (d) => { page.current.clearCited(); if (a.kind === "changes") { const s = !a.text && d.sections.find((x) => x.from === a.from); return compare(s ? { section: s.key } : { from: a.from, to: a.to }, d); } if (a.kind === "passage") { page.current.passage(a, true); setPicked({ from: a.from, to: a.to, text: a.text }); } } }); };
  const openThread = async (id) => { const t = await api.thread(id); if (!t) return refreshThreads(); setChat(!t.about); setOpen(t); reveal(); reopen(t); };
  const ask = async (q) => { try { const t = await api.ask(thread?.id ?? null, q); setOpen(t); refreshThreads(); } catch (e) { tell(e); } };
  const retry = async (n) => { try { setOpen(await api.retry(thread.id, n)); } catch (e) { tell(e); } };
  const tryOne = async (symbol) => { try { const c = (await api.searchCompanies(symbol)).find((x) => x.symbol === symbol); if (c) choose(c); } catch (e) { tell(e); } };
  const removeThread = async (id) => { await api.deleteThread(id); if (id === openId.current) setOpen(null); refreshThreads(); };
  const newChat = () => { setOpen(null); setChat(true); reveal(); };
  const toggleSaved = async (c) => { const s = settings.saved, next = s.some((x) => x.cik === c.cik) ? s.filter((x) => x.cik !== c.cik) : [...s, { cik: c.cik, symbol: c.symbol, name: c.name }]; setSettings({ ...settings, saved: next }); await api.saveSettings({ saved: next }).catch(tell); };
  const send = async (e) => {
    e.preventDefault(); if (sending || !can) return; const o = { filing: doc.filing, doc: doc.doc, question }; setSending(true);
    try { const t = view === "changes" ? await api.explainChanges({ ...o, ...cmp.where }) : picked ? await api.explain({ ...o, ...picked }) : await api.askReport(o); setQuestion(""); setChat(false); setOpen(t); refreshThreads(); reveal(); } catch (x) { tell(x); } setSending(false);
  };
  const search = (w) => { setFind(w); setHits(w.trim().length > 1 ? page.current.find(w) : (page.current.find(""), null)); };
  useEffect(() => { const f = (e) => { if ((e.metaKey || e.ctrlKey) && e.key === "f" && now.current.doc) { e.preventDefault(); setView("report"); setTimeout(() => { const i = document.querySelector("#find-in"); i?.focus(); i?.select(); }, 0); } }; addEventListener("keydown", f); return () => removeEventListener("keydown", f); }, []);

  const big = layout.big, hide = { side: (narrow ? !peek.side : layout.min.side) || !!big, reader: layout.min.reader || big === "document" }, center = big !== "reader", ready = !!settings?.contact, reading = doc && !loading && !error, comparable = doc && doc.group !== "news" && doc.group !== "offering" && doc.doc === doc.filing.doc;
  const can = reading && claude?.state === "ready" && (view === "changes" ? cmp.data?.changes.length > 0 : picked || question.trim());
  const here = doc?.outline.findLast((o) => o.block <= place)?.block, contents = (tight ? peek.contents : layout.showContents) && view === "report" && doc?.outline.length > 1;
  useEffect(() => { document.querySelector(".contents .here")?.scrollIntoView({ block: "nearest" }); }, [here, contents]);
  return html`<div class="app">
    <${AppBar} name="Halfpenny Filings" suite=${suite} /><${ClaudeNotice} claude=${claude} update=${suite.setClaude} />
    <main style=${{ "--side": `${layout.side}px`, "--reader": `${layout.reader}px`, "--contents": `${layout.contents}px`, "--letters": `${SIZES[layout.letters]}px` }} class=${big ? `big-${big}` : ""}>
      ${hide.side ? html`<${Rail} icon="list" label="Reports" open=${() => { setPeek({ ...peek, side: true }); lay({ min: { ...layout.min, side: false }, big: null }); }} />` : html`<div class="panel side"><${PanelHead} title="Reports" minimize=${() => (narrow ? setPeek({ ...peek, side: false }) : minimize("side", true))} />
        <${Sidebar} ...${{ ready, company, setCompany, chosen, choose, openThread, removeThread, newChat, threads, toggleSaved }} openFiling=${(f) => openFiling(f)} current=${doc?.filing.accession} saved=${settings?.saved ?? []} recent=${settings?.recent ?? []} threadId=${thread?.id} setUp=${() => setSheet("settings")} /></div>
        <${Divider} vertical label="Reports width" value=${layout.side} min=${190} max=${() => 420} set=${(side) => lay({ side })} reset=${() => lay({ side: LAYOUT.side })} />`}
      <div class="center" hidden=${!center}>
        ${doc && html`<div class="doc-head"><div class="doc-title"><h1 title=${doc.about}>${doc.company}</h1><p class="soft">${doc.title}${doc.event ? `. ${doc.event}` : ""}</p></div>
          <${IconButton} name=${big === "document" ? "shrink" : "expand"} label=${big === "document" ? "Shrink the report" : "Expand the report"} onClick=${() => expand("document")} />
          <div class="doc-tools"><div class="seg" role="tablist" aria-label="View"><button role="tab" aria-selected=${view === "report"} onClick=${() => setView("report")}>Report</button>${comparable && html`<button role="tab" aria-selected=${view === "changes"} onClick=${showChanges} title="Compare this section, or the passage you highlighted, with the report from a year earlier">What changed</button>`}<button role="tab" aria-selected=${view === "figures"} onClick=${figures}>Key figures</button></div>
            ${view === "report" && html`<button class="tool" aria-pressed=${!!contents} onClick=${() => (tight ? setPeek({ ...peek, contents: !peek.contents }) : lay({ showContents: !layout.showContents }))}>Contents</button>
            <form class="find-in" onSubmit=${(e) => { e.preventDefault(); if (hits?.count) setHits(page.current.step(1)); }}><input id="find-in" type="search" aria-label="Find in this report" placeholder="Find in this report" value=${find} onInput=${(e) => search(e.target.value)} onKeyDown=${(e) => { if (e.key === "Enter" && e.shiftKey && hits?.count) { e.preventDefault(); setHits(page.current.step(-1)); } }} />${hits && html`<span class="soft" role="status">${hits.count ? `${hits.at + 1} of ${hits.count >= 2000 ? "2,000 or more" : hits.count}` : "Not found"}</span>${hits.count > 1 && html`<button type="button" class="link" onClick=${() => setHits(page.current.step(-1))}>Previous</button><button class="link">Next</button>`}`}</form>
            <div class="seg letters" aria-label="Text size"><button aria-label="Smaller text" title="Smaller text" disabled=${layout.letters < 1} onClick=${() => lay({ letters: layout.letters - 1 })}>A</button><button aria-label="Larger text" title="Larger text" disabled=${layout.letters >= SIZES.length - 1} onClick=${() => lay({ letters: layout.letters + 1 })}>A</button></div>`}
            <a class="soft source" href=${doc.page} target="_blank" rel="noopener">Open on SEC’s site</a></div>
          ${files.length > 0 && view === "report" && html`<label class="files"><span class="soft">Document</span><select value=${doc.doc} onChange=${(e) => openFiling(doc.filing, { file: e.target.value, keepThread: true })}><option value=${doc.filing.doc}>The report itself</option>${files.map((x) => html`<option value=${x.doc}>${x.type}: ${x.name}</option>`)}</select></label>`}</div>`}
        ${back && html`<p class="back">You are reading the ${doc?.filing.period.slice(0, 4)} report. <button class="link" onClick=${goBack}>Go back to the ${back.title}</button></p>`}
        <div class="sheet-of-paper"><div class=${`contents-wrap ${contents ? "" : "none"}`}>${contents && html`<nav class="contents" aria-label="Contents">${doc.outline.map((o) => html`<button key=${o.block + o.title} class=${`l${o.level} ${o.block === here ? "here" : ""}`} onClick=${() => { page.current.clearCited(); page.current.go(o.block); if (tight) setPeek({ ...peek, contents: false }); }}>${o.title}</button>`)}</nav><${Divider} vertical label="Contents width" value=${layout.contents} min=${150} max=${() => 380} set=${(c) => lay({ contents: c })} reset=${() => lay({ contents: LAYOUT.contents })} />`}</div>
          <div class="doc" ref=${box} tabindex="0" aria-label="Report text" hidden=${!reading || view !== "report"}></div>
          ${reading && view === "changes" && html`<div class="doc"><${Changes} ...${cmp} sections=${doc.sections} choose=${(w) => compare(w)} side=${layout.sideBySide} setSide=${(s) => lay({ sideBySide: s })} show=${showBlock} now=${doc.filing.period.slice(0, 4)} /></div>`}
          ${reading && view === "figures" && html`<div class="doc"><${FiguresView} ...${figs} name=${doc.company} open=${async (a) => { try { await openFiling(await api.findFiling(doc.filing.cik, a)); } catch (e) { tell(e); } }} /></div>`}
          ${!reading && html`<div class="doc start">${loading ? html`<p class="soft" role="status">${loading}</p>` : error ? html`<p class="error" role="alert">${error}</p>${!ready && html`<button class="button" onClick=${() => setSheet("settings")}>Open Settings</button>`}` : settings && !ready ? html`<${Contact} done=${suite.refresh} />` : settings && html`<div class="hello"><h1>Open a company’s report</h1><p>Type a company’s name or symbol on the left, then choose a report. The annual report, called a 10-K, is the best place to begin. It explains what the company does, what could go wrong, and how the year went.</p><p>Highlight anything you would like explained.</p><p>If you just want to look around, open ${FIRST.map(([symbol, name], i) => html`${i === FIRST.length - 1 ? " or " : i ? ", " : ""}<button class="link" onClick=${() => tryOne(symbol)}>${name}</button>`)}.</p></div>`}</div>`}</div>
        ${reading && html`<form class="ask" onSubmit=${send}><p class=${picked || view === "changes" ? "" : "soft"}>${view === "changes" ? (cmp.data?.changes.length ? "Find out which of these changes matter, or ask about them." : "Choose a section to compare.") : picked ? html`<q>${picked.text.replace(/\s+/g, " ").slice(0, 170)}${picked.text.length > 170 ? "…" : ""}</q> ${comparable && html`<button type="button" class="link" onClick=${showChanges}>See what changed here since last year</button>`}` : "Highlight a passage to have it explained, or ask about the whole report."}</p>
          <div><input aria-label="Your question" placeholder=${view === "changes" ? "Ask about these changes, or leave blank" : picked ? "Ask about the highlighted passage, or leave blank for an explanation" : "Ask about the whole report"} value=${question} onInput=${(e) => setQuestion(e.target.value)} /><button class="button main" disabled=${!can || sending}>${view === "changes" ? "Explain these changes" : picked ? "Explain this passage" : "Ask"}</button></div></form>`}
      </div>
      ${hide.reader ? html`<${Rail} icon="page" label="Explanation" open=${() => lay({ min: { ...layout.min, reader: false }, big: null })} />` : html`${center && html`<${Divider} vertical flip label="Explanation width" value=${layout.reader} min=${280} max=${() => Math.max(300, innerWidth - 540)} set=${(reader) => lay({ reader })} reset=${() => lay({ reader: LAYOUT.reader })} />`}
        <section class="panel read" aria-label="Explanation"><${PanelHead} title=${chat ? "Conversation" : "Explanation"} name="Explanation" big=${big === "reader"} expand=${() => expand("reader")} minimize=${big !== "reader" && (() => minimize("reader", true))} />
          <${Answers} ...${{ thread, chat, ask, retry, go }} reopen=${() => reopen()} stop=${() => api.stop(thread.id)} wide=${big === "reader"} /></section>`}
    </main><${Toast} suite=${suite} />
    <${Shell} tab=${sheet} setTab=${setSheet} settings=${settings} change=${suite.save} claude=${claude} usage=${usage}>
      <${Contact} key=${settings?.contact} plain contact=${settings?.contact} done=${suite.refresh} />
      <div class="field"><span>Downloaded reports<small>Reports are kept on this computer so they open quickly next time. The oldest are removed after 400 MB.</small></span><span class="soft">${megabytes(settings?.downloads ?? 0)} <button class="link" onClick=${async () => { await api.clearDownloads(); suite.refresh(); }}>Clear</button></span></div>
    <//></div>`;
}
render(html`<${App} />`, document.getElementById("app"));
