// Where prices come from: steps for getting each free key, a box to paste it in, and what Claude may read.
import { html, useState } from "./shell/preact.js";
import { problem } from "./shell/shell.js";
const api = window.suite;
/** One source. `form` comes from the app: { id, name, have, opens, steps, fields, note, terms, stocks, consent }. */
export function KeyForm({ form, done }) {
  const [v, setV] = useState({}), [msg, setMsg] = useState(null), [busy, setBusy] = useState(false);
  const save = async (e) => { e.preventDefault(); if (busy) return; setBusy(true); setMsg({ text: "Checking your key…" }); try { await api.saveKeys(v); setV({}); setMsg({ text: "Your key works and is saved." }); await done(); } catch (x) { setMsg({ bad: true, text: problem(x) }); } setBusy(false); };
  return html`<form class="keys" onSubmit=${save}><ol>${form.steps.map((s) => html`<li>${s.text}${s.url && html` <a href=${s.url} target="_blank">${s.link}</a>`}</li>`)}</ol>
    ${form.fields.map((f) => html`<label>${f.label}<input type="password" autocomplete="off" spellcheck=${false} value=${v[f.name] ?? ""} onInput=${(e) => setV({ ...v, [f.name]: e.target.value })} /></label>`)}
    <button class="button main" disabled=${busy || !form.fields.every((f) => v[f.name]?.trim())}>Check and save</button>${msg && html`<p role="status" class=${msg.bad ? "error" : ""}>${msg.text}</p>`}
    <p class="soft">${form.note} ${form.terms && html`<a href=${form.terms.url} target="_blank">${form.terms.text}</a>. `}The key is stored encrypted on this computer.</p></form>`;
}
/** The part of Settings about prices. */
export function Sources({ settings, save, done }) {
  const [open, setOpen] = useState(null), list = settings?.sources ?? [], reads = !!settings?.claudeReads;
  return html`<div class="field"><span>Prices<small>Bitcoin, prediction markets and monthly commodity prices need no key. ${list.length > 1 ? "These free keys add" : "A free key adds"} more.</small></span></div>
    ${list.map((f) => html`<div class="field"><span>${f.name}<small>${f.opens}</small></span><span class="soft">${f.have ? "Added" : "No key yet"} <button class="link" aria-expanded=${open === f.id} onClick=${() => setOpen(open === f.id ? null : f.id)}>${open === f.id ? "Hide" : f.have ? "Change" : "Add"}</button></span></div>${open === f.id && html`<${KeyForm} key=${f.id} form=${f} done=${done} />`}`)}
    ${list.filter((f) => f.have && f.consent).map((f) => html`<label class="field"><span>${f.consent.title}<small>${f.consent.before}<a href=${f.consent.url} target="_blank">${f.consent.link}</a>${f.consent.after}</small></span><input type="checkbox" checked=${reads} onChange=${(e) => save({ claudeReads: e.target.checked })} /></label>`)}`;
}
