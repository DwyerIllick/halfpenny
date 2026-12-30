// SEC asks each program that downloads reports to say who can be reached about it. The user types their own address.
import { html, useState } from "./shell/preact.js";
import { problem } from "./shell/shell.js";
const api = window.suite;
export function Contact({ contact, done, plain }) {
  const [v, setV] = useState(contact ?? ""), [msg, setMsg] = useState(""), [bad, setBad] = useState(false), [busy, setBusy] = useState(false);
  const save = async (e) => { e.preventDefault(); setBusy(true); setBad(false); setMsg("Checking with SEC…"); try { await api.saveContact(v); setMsg(v.trim() ? "SEC accepted the request. You’re ready to read." : "Your email was removed."); await done(); } catch (x) { setBad(true); setMsg(problem(x)); } setBusy(false); };
  return html`<form class="contact" onSubmit=${save}>${!plain && html`<h1>One thing before you start</h1>`}
    <p>Company reports come straight from the website of the SEC (the US Securities and Exchange Commission, which regulates public companies). It asks any program that downloads them to give an email address, so it can get in touch if the program causes trouble.</p>
    <p>Your address is kept on this computer. It is sent only to sec.gov, along with each request for a report. It is never sent to Claude, to us or to anyone else.</p>
    <div class="row"><input type="email" aria-label="Your email for SEC" placeholder="Your email" autocomplete="off" spellcheck="false" value=${v} onInput=${(e) => setV(e.target.value)} /><button class="button main" disabled=${busy || (!v.trim() && !contact)}>${v.trim() || !contact ? "Check and save" : "Remove"}</button></div>
    ${msg && html`<p role="status" class=${bad ? "error" : ""}>${msg}</p>`}</form>`;
}
