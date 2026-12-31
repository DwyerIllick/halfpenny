import { html, useEffect, useState } from "./shell/preact.js";
import { Icon, IconButton } from "./shell/icons.js";
import { ThreadList } from "./shell/conversation.js";
import { problem } from "./shell/shell.js";
const api = window.suite;
export const day = (s) => (s ? new Date(`${s}T00:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" }) : "");
const KINDS = [["main", "Annual and quarterly"], ["annual", "Annual reports"], ["quarterly", "Quarterly reports"], ["news", "News reports"], ["proxy", "Proxy statements"], ["offering", "Offerings and mergers"], ["all", "Everything"]];
const inKind = (f, k) => k === "all" || f.group === k || (k === "main" && (f.group === "annual" || f.group === "quarterly"));
const spanOf = (f) => (f.group === "annual" ? `Year ended ${day(f.period)}` : f.group === "quarterly" ? `Quarter ended ${day(f.period)}` : day(f.filed));

export function Sidebar({ ready, company, setCompany, chosen, choose, openFiling, current, saved, toggleSaved, recent, threads, openThread, threadId, removeThread, newChat, setUp }) {
  const [q, setQ] = useState(""), [found, setFound] = useState(null), [state, setState] = useState(""), [kind, setKind] = useState("main"), [many, setMany] = useState(12), [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!q.trim()) { setFound(null); setState(""); return; } let live = true; setState("Searching…");
    const t = setTimeout(() => api.searchCompanies(q).then((r) => { if (live) { setFound(r); setState(r.length ? "" : `No company matches “${q}”.`); } }, (e) => { if (live) { setFound([]); setState(problem(e)); } }), 200);
    return () => { live = false; clearTimeout(t); };
  }, [q, ready]);
  useEffect(() => { setMany(12); if (company) setKind(company.filings.some((f) => inKind(f, "main")) ? "main" : "all"); }, [company?.cik]);
  const list = company?.filings.filter((f) => inKind(f, kind)) ?? [], isSaved = (c) => saved.some((s) => s.cik === c.cik);
  const Company = (c) => html`<li key=${c.cik} class=${company?.cik === c.cik ? "on" : ""}><button class="pick" title=${c.name} onClick=${() => { choose(c); setQ(""); }}><span>${c.name}</span><small>${c.symbol || "No symbol"}</small></button><${IconButton} name="star" filled=${isSaved(c)} label=${isSaved(c) ? "Remove from saved" : "Save"} aria-pressed=${isSaved(c)} onClick=${() => toggleSaved(c)} /></li>`;
  const older = async () => { setBusy(true); try { const r = await api.company(company.cik, kind); setCompany((c) => (c?.cik === r.cik ? r : c)); // another company may have been chosen meanwhile
    setMany(many + 40); } catch (e) { setState(problem(e)); } setBusy(false); };
  return html`<nav class="sidebar" aria-label="Companies and reports"><div class="find"><${Icon} name="search" /><input type="search" aria-label="Find a company" placeholder="Company or symbol" value=${q} onInput=${(e) => setQ(e.target.value)} /></div>
    <div class="lists split"><div class="found">
      ${q.trim() ? html`${found?.length > 0 && html`<h2>Companies</h2><ul>${found.map(Company)}</ul>`}${state && html`<p class=${`pad ${found && !found.length && !state.startsWith("No company") ? "error" : "soft"}`}>${state}</p>`}${!ready && html`<p class="pad"><button class="link" onClick=${setUp}>Add a contact email</button></p>`}` : html`
      ${chosen && html`<section class="company"><div class="company-head"><div><strong>${chosen.name}</strong><small>${[chosen.symbol, company?.industry].filter(Boolean).join(", ")}</small></div><${IconButton} name="star" filled=${isSaved(chosen)} label=${isSaved(chosen) ? "Remove from saved" : "Save this company"} aria-pressed=${isSaved(chosen)} onClick=${() => toggleSaved(chosen)} /><${IconButton} name="close" label="Close this company" onClick=${() => choose(null)} /></div>
        ${!company ? html`<p class="soft pad">Getting its reports…</p>` : html`<select aria-label="Kind of report" value=${kind} onChange=${(e) => { setKind(e.target.value); setMany(12); }}>${KINDS.filter(([k]) => k === "all" || company.filings.some((f) => inKind(f, k))).map(([k, n]) => html`<option value=${k}>${n}</option>`)}</select>
        ${["annual", "quarterly", "news", "proxy", "offering"].includes(kind) && list[0] && html`<p class="soft pad about">${(list.find((f) => !f.amended) ?? list[0]).about}</p>`}
        <ul>${list.slice(0, many).map((f) => html`<li key=${f.accession} class=${current === f.accession ? "on" : ""}><button class="pick" title=${f.about} onClick=${() => openFiling(f)}><span>${f.name}</span><small>${f.form}, ${spanOf(f)}</small>${f.event && html`<small class="event">${f.event}</small>`}</button></li>`)}</ul>
        ${!list.length && html`<p class="soft pad">None in the reports loaded so far.</p>`}${list.length > many ? html`<button class="link pad" onClick=${() => setMany(many + 40)}>Show more</button>` : company.more && html`<button class="link pad" disabled=${busy} onClick=${older}>${busy ? "Getting older reports…" : "Show older reports"}</button>`}`}</section>`}
      ${saved.length > 0 && html`<h2>Saved companies</h2><ul>${saved.map(Company)}</ul>`}
      ${recent.length > 0 && html`<h2>Recently opened</h2><ul>${recent.slice(0, 6).map((f) => html`<li key=${f.accession} class=${current === f.accession ? "on" : ""}><button class="pick" onClick=${() => openFiling(f)}><span>${f.company}</span><small>${f.form}, ${day(f.period)}</small></button></li>`)}</ul>`}
      `}</div><div class="kept"><${ThreadList} threads=${threads} current=${threadId} open=${openThread} remove=${removeThread} empty="What you ask is kept here." /></div>
    </div><button class="button chat" onClick=${newChat}><${Icon} name="chat" />Ask a general question</button></nav>`;
}
