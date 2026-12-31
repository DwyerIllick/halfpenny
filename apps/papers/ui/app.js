import { html, render, useEffect, useMemo, useRef, useState } from "./shell/preact.js";
import { Icon } from "./shell/icons.js";
import { AppBar, Divider, PanelHead, Rail, Toast, useLayout, usePerform, useSuite } from "./shell/kit.js";
import { ThreadList } from "./shell/conversation.js";
import { ClaudeNotice, problem, Shell } from "./shell/shell.js";
import { Written } from "./answer.js";
import { Details } from "./details.js";
import { fits, NO_FILTER, sorted, SORTS } from "./format.js";
import { closeMenus } from "./parts.js";
import { SavedList } from "./saved.js";
import { Table } from "./table.js";

const api = window.suite, LAYOUT = { side: 220, answer: 470, min: {}, big: null };
const EXAMPLES = ["Does creatine improve memory in healthy adults?", "Does raising the minimum wage reduce employment?", "Do AI coding assistants make programmers faster?"];

function Home({ ask, ready }) {
  const [q, setQ] = useState(""), [sent, setSent] = useState(false), go = async (e) => { e?.preventDefault(); if (!q.trim() || sent || !ready) return; setSent(true); await ask(q.trim()); setSent(false); };
  return html`<section class="home"><form onSubmit=${go}><h1>What do studies say about your question?</h1><p>Ask about anything researchers may have tested. You get a first answer in about 20 seconds, then a table of real studies and a fuller answer that says where they disagree.</p>
    <textarea rows="3" autofocus aria-label="Your research question" placeholder="Ask a question that studies could answer" value=${q} onInput=${(e) => setQ(e.target.value)} onKeyDown=${(e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) go(e); }}></textarea>
    <div class="row"><button class="button main" disabled=${!q.trim() || sent || !ready}>Find studies</button></div>
    <p class="soft">Some questions to try:</p><ul class="examples">${EXAMPLES.map((x) => html`<li><button type="button" class="link" onClick=${() => setQ(x)}>${x}</button></li>`)}</ul>
    <p class="soft">Papers come from OpenAlex, Europe PMC, arXiv and Crossref. Your search words are sent to them, and nothing about you is.</p></form></section>`;
}
function App() {
  const [threads, setThreads] = useState([]), [thread, setThread] = useState(null), [details, setDetails] = useState(null), [sort, setSort] = useState("relevance"), [showHidden, setShowHidden] = useState(false);
  // view is "table", or which of the found papers to show. split is whether the picture of the split is open.
  const [filter, setFilter] = useState(NO_FILTER), [view, setView] = useState("table"), [split, setSplit] = useState(false), [saved, setSaved] = useState([]), [shelf, setShelf] = useState(false);
  const suite = useSuite(), { sheet, setSheet, settings, claude, usage, setNote, tell } = suite, { layout, lay, minimize, expand } = useLayout(LAYOUT), openId = useRef(null), live = useRef(null);
  const refresh = () => api.threads().then(setThreads);
  useEffect(() => { refresh(); api.saved().then(setSaved); document.addEventListener("pointerdown", closeMenus); const off = [api.onThread((t) => { if (t.id === openId.current) { live.current = t; setThread(t); } if (!t.busy) refresh(); }), api.onSaved(setSaved)]; return () => { document.removeEventListener("pointerdown", closeMenus); off.forEach((f) => f()); }; }, []);
  const show = (t) => { openId.current = t?.id ?? null; live.current = t; setThread(t); setShelf(false); setFilter(NO_FILTER); setView(t?.pool?.fresh ? "new" : "table"); setSplit(false); setDetails(null); setSort("relevance"); setShowHidden(false); setNote(""); };
  const ask = async (q) => { try { const t = await api.ask(thread?.id ?? null, q); if (thread?.id === t.id) { live.current = t; setThread(t); } else { show(t); if (layout.big || layout.min.answer) lay({ big: null, min: { ...layout.min, answer: false } }); } refresh(); } catch (e) { tell(e); } };
  const openThread = async (id) => { const t = await api.thread(id); if (t) show(t); else refresh(); };
  const remove = async (id) => { await api.deleteThread(id); if (id === openId.current) show(null); refresh(); };
  const ready = claude?.state === "ready", papers = useMemo(() => (thread ? sorted(thread.papers.filter((p) => (showHidden || !p.hidden) && fits(p, filter)), sort) : []), [thread, sort, showHidden, filter]);
  // Details take the place of the panel you weren't reading, so the table or the answer you came from stays where it was.
  const paper = details && thread?.papers.find((p) => p.id === details.paper), from = paper ? details.from : null, big = layout.big;
  const talk = !!thread?.talk, seeTable = talk ? false : from ? from === "table" : big !== "answer" && !layout.min.table, seeAnswer = talk ? true : from ? from === "answer" : big !== "table" && !layout.min.answer, railed = !from && !big && !talk;
  /** Brings the table's side of the window into view. */
  const front = () => { setDetails(null); if (layout.big === "answer" || layout.min.table) lay({ big: null, min: { ...layout.min, table: false } }); };
  const seeFound = (which) => { front(); setView(which); };
  const isSaved = (p) => saved.some((s) => (s.paper.doi && s.paper.doi === p.doi) || s.paper.title === p.title);
  const panel = paper && html`<${Details} thread=${thread} paper=${paper} col=${details.col} suite=${suite} saved=${isSaved(paper)} seeFound=${seeFound} close=${() => setDetails(null)} back=${from === "table" ? (big === "table" ? "Close" : "Back to the answer") : big === "answer" ? "Close" : "Back to the table"} />`;
  const answerWide = from !== "answer" && (big === "answer" || !seeTable);

  // What Claude can do here while it answers. Each one uses what the buttons use.
  const mine = (f) => (a) => { const t = live.current; if (!t || t.id !== a.thread) throw new Error("The reader is looking at another question now, so the screen was left alone."); return f(t, a); };
  usePerform({
    look: mine(() => ({ open: details?.paper ?? null, col: details?.col ?? null, view })),
    order: mine((t) => ({ shown: sorted(t.papers.filter((p) => !p.hidden && fits(p, filter)), sort).map((p) => p.id) })),
    table: mine((t, a) => { const f = { ...NO_FILTER, ...a.filter }, key = SORTS[a.sort] ? a.sort : "relevance"; front(); setView("table"); setFilter(f); setSort(key); setShowHidden(!!a.hidden); return { shown: sorted(t.papers.filter((p) => (a.hidden || !p.hidden) && fits(p, f)), key).map((p) => p.id) }; }),
    // After the table has changed: what was added must be in sight, so a filter that could hide it is taken off.
    back: mine((_t, a) => { front(); setView("table"); if (a.all) setFilter(NO_FILTER); return true; }),
    // The study opens where the table is, so the chat stays in view.
    open: mine((t, a) => { if (!t.papers.some((p) => p.id === a.paper)) throw new Error("That study isn't in the table."); setDetails({ paper: a.paper, col: a.col, from: "answer" }); return true; }),
    split: mine((t) => { if (!t.split?.tested) throw new Error("No study here tests the statement yet, so there is nothing to show."); front(); setView("table"); setSplit(true); return true; }),
    found: mine((_t, a) => { seeFound(String(a.show ?? "keep")); return true; }),
  });
  const fromShelf = async (s) => { const t = await api.thread(s.from.id), p = t?.papers.find((x) => (x.doi && x.doi === s.paper.doi) || x.title === s.paper.title); if (!p) { setNote("The question this study was saved from has been deleted."); return; } show(t); setView("table"); setDetails({ paper: p.id, from: "table" }); };

  return html`<div class="app"><${AppBar} name="Halfpenny Papers" suite=${suite} /><${ClaudeNotice} claude=${claude} update=${suite.setClaude} />
    <main style=${{ "--side": `${layout.side}px`, "--answer": `${layout.answer}px` }}>
      ${layout.min.side || (big && thread) ? html`<${Rail} icon="list" label="Your questions" open=${() => lay({ min: { ...layout.min, side: false }, big: null })} />` : html`<nav class="panel side" aria-label="Your questions"><${PanelHead} title="Your questions" minimize=${() => minimize("side", true)} />
        <div class="lists"><${ThreadList} title="" threads=${threads.map((t) => (t.fresh ? { ...t, title: `${t.fresh} new: ${t.title}` } : t))} current=${thread?.id} open=${openThread} remove=${remove} empty="Questions you ask are kept here with their tables." /></div>${saved.length > 0 && html`<button class=${`tool shelf ${shelf ? "active" : ""}`} aria-pressed=${shelf} onClick=${() => { show(null); setShelf(true); }}><${Icon} name="star" filled /><span>Saved studies</span></button>`}<button class="button chat" onClick=${() => show(null)} disabled=${!thread && !shelf}><${Icon} name="search" />New question</button></nav>
        <${Divider} vertical label="Questions width" value=${layout.side} min=${170} max=${() => 380} set=${(side) => lay({ side })} reset=${() => lay({ side: LAYOUT.side })} />`}
      ${!thread && shelf ? html`<${SavedList} ...${{ saved, suite, ready }} openStudy=${fromShelf} asked=${(t) => { show(t); refresh(); }} />` : !thread ? html`<${Home} ask=${ask} ready=${ready} />` : html`
        ${railed && layout.min.table && html`<${Rail} icon="page" label="Studies" open=${() => minimize("table", false)} />`}
        <div class="center" hidden=${!seeTable}><${Table} ...${{ thread, papers, saved, sort, setSort, filter, setFilter, view, setView, split, setSplit, showHidden, setShowHidden, suite, ready }} current=${details} open=${(id, col) => setDetails({ paper: id, col, from: "table" })} big=${big === "table"} expand=${() => { setDetails(null); expand("table"); }} minimize=${!big && !from && !layout.min.answer && (() => minimize("table", true))} /></div>
        ${from === "answer" && html`<div class="center">${panel}</div>`}
        ${(from || (seeTable && seeAnswer)) && html`<${Divider} vertical flip label="Answer width" value=${layout.answer} min=${300} max=${() => Math.max(320, innerWidth - 480)} set=${(answer) => lay({ answer })} reset=${() => lay({ answer: LAYOUT.answer })} />`}
        ${from === "table" && html`<div class="right">${panel}</div>`}
        <section class=${`panel right ${answerWide ? "fill" : ""}`} hidden=${!seeAnswer} aria-label="Answer"><${PanelHead} title="Answer" big=${big === "answer"} expand=${() => { setDetails(null); expand("answer"); }} minimize=${!big && !from && !layout.min.table && (() => minimize("answer", true))} /><${Written} thread=${thread} ask=${ask} stop=${() => api.stop(thread.id)} wide=${answerWide} ready=${ready} finish=${() => api.finishAnswer(thread.id).then(setThread, tell)} rewrite=${() => api.rewrite(thread.id).then(setThread, tell)} open=${(id) => setDetails({ paper: id, from: "answer" })} /></section>
        ${railed && layout.min.answer && html`<${Rail} icon="page" label="Answer" open=${() => minimize("answer", false)} />`}`}
    </main><${Toast} suite=${suite} />
    <${Shell} tab=${sheet} setTab=${setSheet} settings=${settings} change=${suite.save} claude=${claude} usage=${usage}><${Sources} has=${settings?.hasKey} done=${suite.refresh} /><//></div>`;
}
function Sources({ has, done }) {
  const [key, setKey] = useState(""), [msg, setMsg] = useState(""), [busy, setBusy] = useState(false), [open, setOpen] = useState(false);
  const run = async (f, ok) => { setBusy(true); setMsg("One moment…"); try { await f(); setKey(""); setMsg(ok); await done(); } catch (e) { setMsg(problem(e)); } setBusy(false); };
  return html`<div class="field"><span>OpenAlex key<small>Optional. Without one, everyone on your internet connection shares about 100 searches a day. A free key gives you about ten times as many, and is stored encrypted on this computer.</small></span><span class="soft">${has ? "Added" : "None"} <button class="link" onClick=${() => setOpen(!open)}>${open ? "Hide" : "Change"}</button></span></div>
    ${open && html`<form class="keys" onSubmit=${(e) => { e.preventDefault(); run(() => api.saveKey(key), "Your key works and is saved."); }}><p><a href="https://openalex.org/settings/api" target="_blank">Open OpenAlex</a> to create a free key.</p><label>OpenAlex key<input type="password" autocomplete="off" value=${key} onInput=${(e) => setKey(e.target.value)} /></label><div class="row"><button class="button main" disabled=${busy || !key.trim()}>Check and save</button>${has && html`<button type="button" class="button" disabled=${busy} onClick=${() => run(() => api.removeKey(), "The key was removed.")}>Remove the key</button>`}</div>${msg && html`<p role="status">${msg}</p>`}</form>`}
    <h3>Where papers come from</h3><p class="soft"><a href="https://openalex.org" target="_blank">OpenAlex</a>, <a href="https://europepmc.org" target="_blank">Europe PMC</a>, <a href="https://arxiv.org" target="_blank">arXiv</a> and <a href="https://www.crossref.org" target="_blank">Crossref</a>, which also reports retractions recorded by Retraction Watch. When Europe PMC doesn't answer, open-access articles come from PubMed Central. Thank you to arXiv for use of its open access interoperability. None of them endorses this app.</p><p class="soft">Abstracts and articles belong to their authors and publishers. Full text is read only when it is shared under an open license.</p>`;
}
render(html`<${App} />`, document.getElementById("app"));
