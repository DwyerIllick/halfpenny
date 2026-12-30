// One study: what was read, each entry with the passage behind it, and copying its citation.
import { html, useEffect, useRef, useState } from "./shell/preact.js";
import { PanelHead } from "./shell/kit.js";
import { Badges } from "./table.js";
import { count, names, POSITION, TYPES } from "./format.js";
const api = window.suite;
const license = (l) => { const c = l?.match(/(?:licenses\/|^cc[ -])([a-z-]+)/i)?.[1]; return /zero|cc0/i.test(l ?? "") ? "CC0" : c ? `CC ${c.toUpperCase()}` : ""; };

const Passage = ({ q }) => html`<blockquote><span class="soft">${q.before}</span><mark>${q.text}</mark><span class="soft">${q.after}</span><footer>From the ${q.from}${q.section ? `, in the part called “${q.section}”` : ""}</footer></blockquote>`;
function Copy({ thread, paper, tell }) {
  const [done, setDone] = useState("");
  const copy = async (style) => { try { const s = await api.cite(thread.id, paper.id, style), text = s.replace(/\*/g, ""), safe = s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/\*([^*]+)\*/g, "<i>$1</i>");
    await navigator.clipboard.write([new ClipboardItem({ "text/plain": new Blob([text], { type: "text/plain" }), "text/html": new Blob([safe], { type: "text/html" }) })]).catch(() => navigator.clipboard.writeText(text)); setDone(text); } catch (e) { tell(e); } };
  return html`<div class="row"><button class="button" onClick=${() => copy("apa")}>Copy as APA</button><button class="button" onClick=${() => copy("mla")}>Copy as MLA</button></div>${done && html`<p class="copied" role="status"><span class="soft">Copied: </span>${done}</p>`}`;
}
export function Details({ thread, paper: p, col, close, back, suite }) {
  const box = useRef();
  useEffect(() => { const e = col && box.current.querySelector(`[data-col="${col}"]`); if (e) e.scrollIntoView({ block: "start" }); else box.current.scrollTop = 0; }, [p.id, col]);
  const people = p.authors.map((a) => `${a.given} ${a.family}`.trim()), full = p.read === "full", lic = license(p.license);
  return html`<section class="panel details" aria-label="Study details"><${PanelHead} title="Study details"><button class="tool" onClick=${close}>${back}</button><//>
    <div class="scroll" ref=${box} tabindex="0"><div class="page"><h1>${p.title}</h1><p>${people.length > 6 ? `${people.slice(0, 5).join(", ")} and ${people.length - 5} others` : names(people)}</p><p class="soft">${[p.venue, p.year].filter(Boolean).join(", ")}</p><div class="badges"><${Badges} p=${p} /></div>
      ${p.retracted && html`<p class="error">This paper was retracted, which means it was formally withdrawn, usually because its results can't be trusted. It isn't counted as evidence here.</p>`}
      ${p.preprint && html`<p>This is a preprint or working paper. Other researchers haven't formally checked it yet, so treat its results as provisional.</p>`}
      <p>${p.own ? `The text came from your file ${p.own.file}. ${p.own.matched ? `Its citation comes from ${names(p.sources)}.` : "It wasn't found in a database, so check its citation yourself."}` : p.read === "none" ? "This paper hasn't been read yet." : full ? `The full open-access text was read${lic ? `, which its authors share under the ${lic} license` : ""}.` : "Only the abstract, the paper's short summary, was read. No open-access copy was available here, so details may be missing."}</p>
      <div class="row">${p.url && html`<a class="button main" href=${p.url} target="_blank">Open the paper</a>`}</div><${Copy} key=${p.id} thread=${thread} paper=${p} tell=${suite.tell} />
      ${thread.columns.filter((c) => c.id in p.cells).map((c) => { const x = p.cells[c.id]; return html`<div class=${`entry ${col === c.id ? "on" : ""}`} data-col=${c.id} key=${c.id}><h2>${c.title}</h2>${x ? html`<p class="value">${c.id === "stance" ? POSITION[x.value] : x.value}</p>${c.id === "type" && TYPES[x.value] && html`<p class="soft">${TYPES[x.value]}</p>`}${x.quotes.map((q) => html`<${Passage} q=${q} />`)}${x.label && html`<p class="soft">This is how ${x.label} labels the paper. No passage in the text was needed.</p>`}` : html`<p class="soft">Not found. No passage in the ${full ? "text" : "abstract"} could be matched to an answer, so this is left empty instead of guessed.</p>`}</div>`; })}
      ${p.abstract && html`<div class="entry"><h2>Abstract</h2><p class="abstract">${p.abstract}</p></div>`}
      ${p.sources.length > 0 && html`<p class="soft end-note">This record comes from ${names(p.sources)}.${p.cited != null ? ` It has been cited ${count(p.cited, "time")}.` : ""}</p>`}</div></div></section>`;
}
