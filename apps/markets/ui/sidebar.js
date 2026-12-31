import { html, useEffect, useLayoutEffect, useState } from "./shell/preact.js";
import { Icon, IconButton } from "./shell/icons.js";
import { ThreadList } from "./shell/conversation.js";
import { problem } from "./shell/shell.js";
const api = window.suite;
export function Sidebar({ tab, ready, instrument, pick, watch, toggleWatch, threads, openThread, threadId, removeThread, newChat }) {
  const [q, setQ] = useState(""), [found, setFound] = useState([]), [state, setState] = useState("idle");
  useLayoutEffect(() => setQ(""), [tab]);
  useEffect(() => {
    if (!ready) { setFound([]); setState("idle"); return; }
    let live = true; setState("loading");
    const t = setTimeout(() => api.search(tab, q).then((r) => { if (live) { setFound(r); setState("done"); } }, (e) => { if (live) { setFound([]); setState(problem(e)); } }), q ? 250 : 0);
    return () => { live = false; clearTimeout(t); };
  }, [tab, q, ready]);
  const mine = watch.filter((w) => w.tab === tab), Row = (i) => { const saved = watch.some((w) => w.tab === i.tab && w.id === i.id); return html`<li class=${(i.tab === "polymarket" ? "long " : "") + (instrument?.id === i.id && instrument.tab === i.tab ? "on" : "")}><button class="pick" onClick=${() => pick(i)} title=${i.name}><span>${i.tab === "stocks" ? i.symbol : i.name}</span><small>${i.tab === "stocks" ? i.name : i.tab === "polymarket" ? "" : i.note?.startsWith("One") ? i.note : i.every ? { month: "Monthly", week: "Weekly", day: "Daily" }[i.every] : i.symbol}</small></button><${IconButton} name="star" filled=${saved} label=${saved ? "Remove from saved" : "Save"} aria-pressed=${saved} onClick=${() => toggleWatch(i)} /></li>`; };
  return html`<nav class="sidebar" aria-label="Markets and past questions">
    ${tab !== "bitcoin" && html`<div class="find"><${Icon} name="search" /><input type="search" aria-label="Search" placeholder=${{ stocks: "Company or symbol", commodities: "Oil, gold, wheat", polymarket: "Search questions" }[tab]} value=${q} onInput=${(e) => setQ(e.target.value)} disabled=${!ready} /></div>`}
    <div class="lists split"><div class="found">
      ${!ready && html`<p class="soft pad">Search opens once your key is added.</p>`}
      ${mine.length > 0 && !q && html`<h2>Saved</h2><ul>${mine.map(Row)}</ul>`}
      ${found.length > 0 && html`${tab !== "bitcoin" && html`<h2>${q ? "Results" : tab === "polymarket" ? "Most traded today" : tab === "stocks" ? "Well known" : "Prices"}</h2>`}<ul>${found.filter((f) => q || !mine.some((m) => m.id === f.id)).map(Row)}</ul>`}
      ${state === "loading" && !found.length && html`<p class="soft pad">Searching…</p>`}
      ${state === "done" && !found.length && html`<p class="soft pad">Nothing matches “${q}”.</p>`}
      ${!["idle", "loading", "done"].includes(state) && html`<p class="error pad">${state}</p>`}
      </div><div class="kept"><${ThreadList} threads=${threads} current=${threadId} open=${openThread} remove=${removeThread} empty="Moves you explain are kept here." />
    </div></div><button class="button chat" onClick=${newChat}><${Icon} name="chat" />Ask a general question</button></nav>`;
}
