// Past chats: search, open, rename, delete.
import { html, useEffect, useRef, useState } from "./shell/preact.js";
import { Icon, IconButton } from "./shell/icons.js";
import { Mark } from "./icons.js";
const api = window.suite, mac = /Mac/.test(navigator.platform);
export const keys = (k) => (mac ? `⌘${k}` : `Ctrl+${k}`);

function group(when) {
  const d = new Date(); d.setHours(0, 0, 0, 0); const days = (d - when) / 86400000;
  return days <= 0 ? "Today" : days <= 1 ? "Yesterday" : days <= 7 ? "The last 7 days" : days <= 30 ? "The last 30 days" : "Older";
}
function Row({ t, snippet, on, open, rename, remove }) {
  const [mode, setMode] = useState("");
  const edit = (e) => { setMode(""); const v = e.target.value.trim(); if (v && v !== t.title) rename(t.id, v); };
  if (mode === "rename") return html`<li><input class="rename" aria-label="New name" value=${t.title} maxlength="100" ref=${(x) => { if (x && document.activeElement !== x && !x.dataset.ready) { x.dataset.ready = 1; x.focus(); x.select(); } }} onBlur=${edit} onKeyDown=${(e) => { if (e.key === "Enter" && !e.isComposing) e.target.blur(); if (e.key === "Escape") { e.stopPropagation(); e.target.value = t.title; e.target.blur(); } }} /></li>`;
  if (mode === "delete") return html`<li class="sure"><span>Delete this chat for good?</span><div><button class="link" onClick=${() => remove(t.id)} ref=${(x) => x && !x.dataset.ready && ((x.dataset.ready = 1), x.focus())}>Delete</button><button class="link" onClick=${() => setMode("")}>Keep it</button></div></li>`;
  return html`<li class=${on ? "on" : ""}><button class="pick" aria-current=${on ? "true" : null} onClick=${() => open(t.id)} onDblClick=${() => setMode("rename")} title=${t.title}><span>${t.busy && html`<i class="pulse" title="Still answering"></i>`}${t.title}</span>${snippet && html`<small>${snippet}</small>`}</button>
    <${IconButton} name="customize" label=${`Rename ${t.title}`} onClick=${() => setMode("rename")} /><${IconButton} name="trash" label=${`Delete ${t.title}`} onClick=${() => setMode("delete")} /></li>`;
}
export function Sidebar({ threads, current, open, rename, remove, newChat, searchBox }) {
  const [q, setQ] = useState(""), [hits, setHits] = useState(null), last = useRef(0);
  useEffect(() => {
    if (!q.trim()) { last.current++; setHits(null); return; }
    const n = ++last.current, t = setTimeout(() => api.findThreads(q).then((h) => { if (n === last.current) setHits(new Map(h.map((x) => [x.id, x.snippet]))); }), 120);
    return () => clearTimeout(t);
  }, [q, threads]);
  const sorted = [...threads].sort((a, b) => b.when - a.when), shown = hits ? sorted.filter((t) => hits.has(t.id)) : sorted, groups = new Map();
  for (const t of shown) { const g = hits ? `${shown.length} ${shown.length === 1 ? "chat" : "chats"} found` : group(t.when); groups.set(g, [...(groups.get(g) ?? []), t]); }
  return html`<div class="sidebar"><button class="button new" onClick=${newChat} title=${`New chat (${keys("N")})`}><${Mark} name="plus" />New chat</button>
    <div class="find"><${Icon} name="search" /><input type="text" ref=${searchBox} placeholder="Search chats" aria-label="Search chats" title=${`Search chats (${keys("K")})`} value=${q} onInput=${(e) => setQ(e.target.value)} onKeyDown=${(e) => { if (e.key === "Escape") { e.stopPropagation(); if (q) setQ(""); else e.target.blur(); } if (e.key === "Enter" && hits && shown[0]) open(shown[0].id); }} /></div>
    <nav class="lists" aria-label="Past chats">${[...groups].map(([g, list]) => html`<h2 key=${g}>${g}</h2><ul key=${`${g}-list`}>${list.map((t) => html`<${Row} key=${t.id} ...${{ t, open, rename, remove }} on=${t.id === current} snippet=${hits?.get(t.id)} />`)}</ul>`)}
      ${!shown.length && html`<p class="soft pad">${hits ? "No chat contains those words." : "Your chats will be listed here."}</p>`}</nav></div>`;
}
