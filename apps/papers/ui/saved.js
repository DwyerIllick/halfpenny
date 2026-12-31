// Studies kept from any question. A new question can be answered from them alone.
import { html, useState } from "./shell/preact.js";
import { IconButton } from "./shell/icons.js";
import { PanelHead } from "./shell/kit.js";
import { byline, count } from "./format.js";
import { Badges, Menu } from "./parts.js";
const api = window.suite, MOST = 25;
export function SavedList({ saved, suite, ready, openStudy, asked }) {
  const [off, setOff] = useState(new Set()), [q, setQ] = useState(""), [words, setWords] = useState(""), [sent, setSent] = useState(false), { tell, setNote } = suite;
  const want = words.toLowerCase().split(/\s+/).filter(Boolean), list = saved.filter(({ paper: p }) => { const t = `${p.title} ${p.venue} ${p.authors.map((a) => a.family).join(" ")}`.toLowerCase(); return want.every((w) => t.includes(w)); }), ticked = list.filter((s) => !off.has(s.id)).map((s) => s.id);
  const flip = (id) => setOff((s) => { const n = new Set(s); if (!n.delete(id)) n.add(id); return n; });
  const go = async (e) => { e.preventDefault(); if (sent || !q.trim()) return; setSent(true); try { asked(await api.askSaved(ticked, q.trim())); } catch (x) { tell(x); } setSent(false); };
  const save = async (kind) => { try { const f = await api.exportSaved(kind, ticked); if (f) setNote(`Saved as ${f}.`); } catch (e) { tell(e); } };
  return html`<div class="center"><section class="panel saved" aria-label="Saved studies"><${PanelHead} title="Saved studies">${saved.length > 0 && html`<${Menu} label="Export"><button onClick=${() => save("ris")}>Citations for Zotero or EndNote (RIS)</button><button onClick=${() => save("bibtex")}>Citations (BibTeX)</button><//>`}<//>
    ${!saved.length ? html`<p class="soft pad">You haven't saved any studies. In a table, point at a study and choose Save.</p>` : html`<form class="across" onSubmit=${go}><label for="across">Ask a question across the ticked studies. They are read again for it, and nothing else is searched.</label><textarea id="across" rows="2" placeholder="For example: which of these tested people over 60?" value=${q} onInput=${(e) => setQ(e.target.value)} onKeyDown=${(e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) go(e); }}></textarea>
      <div class="row"><button class="button main" disabled=${!q.trim() || !ticked.length || ticked.length > MOST || sent || !ready}>Ask</button><button type="button" class="button" onClick=${() => setOff(ticked.length ? new Set(saved.map((s) => s.id)) : new Set())}>${ticked.length ? "Untick all" : "Tick all"}</button><input type="search" aria-label="Find in saved studies" placeholder="Find words" value=${words} onInput=${(e) => setWords(e.target.value)} /><span class="soft">${count(ticked.length, "study", "studies")} ticked${ticked.length > MOST ? `. Choose at most ${MOST} to ask about.` : ""}</span></div></form>
    <ul class="kept-list" tabindex="0">${list.map((s) => html`<li key=${s.id}><input type="checkbox" aria-label=${`Tick ${s.paper.title}`} checked=${!off.has(s.id)} onChange=${() => flip(s.id)} /><div><button class="cell" onClick=${() => openStudy(s)}><strong>${s.paper.title}</strong></button><small>${[byline(s.paper), s.paper.year, s.paper.venue].filter(Boolean).join(", ")}</small><${Badges} p=${s.paper} /><small>From “${s.from.title}”</small></div><${IconButton} name="trash" label=${`Take ${s.paper.title} out of the saved list`} onClick=${() => api.forget(s.id).catch(tell)} /></li>`)}${!list.length && html`<li class="soft">No saved study has all those words.</li>`}</ul>`}</section></div>`;
}
