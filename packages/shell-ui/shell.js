// Settings, Personalization and Customize. Every app uses this same window, in the same place, with the same controls.
import { html, useEffect, useRef, useState } from "./preact.js";
import { Icon, IconButton } from "./icons.js";
import "./os.js";
const api = window.suite;
export const problem = (e) => String(e?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, "");
const percent = (x) => (x == null ? "not known yet" : `${Math.round(x * 100)}%`);

export function claudeText(c) {
  if (!c) return "Checking…";
  if (c.state === "ready") return c.usesPlan ? `Signed in, ${c.plan ? c.plan[0].toUpperCase() + c.plan.slice(1) + " plan" : "Claude plan"}` : "Signed in with an API key";
  return { "not-installed": "Not installed", "signed-out": "Not signed in" }[c.state] ?? "Can't be reached";
}

/** Opens a terminal window that installs Claude Code and signs in, and keeps looking until Claude is ready. `update` takes each new status. */
export function useConnect(claude, update) {
  const [open, setOpen] = useState(false), [failed, setFailed] = useState(""), waiting = !!claude && claude.state !== "ready";
  useEffect(() => {
    if (!waiting) { setOpen(false); return; }
    const look = () => { if (document.visibilityState === "visible") api.claude().then(update, () => {}); }, t = setInterval(look, 5000); addEventListener("focus", look);
    return () => { clearInterval(t); removeEventListener("focus", look); };
  }, [waiting]);
  return { open, failed, connect: async () => { setFailed(""); try { await api.connectClaude(); setOpen(true); } catch (e) { setFailed(problem(e)); } } };
}
/** Shown above the app when Claude can't be used yet. Sign-in always happens in Claude Code itself. */
export function ClaudeNotice({ claude, update }) {
  const { open, failed, connect } = useConnect(claude, update);
  if (!claude || claude.state === "ready") return null;
  const missing = claude.state === "not-installed";
  return html`<div class="notice" role="status"><p>${failed || (open
    ? html`<b>Follow the steps in the window that opened.</b> ${missing ? "It installs Claude Code first, and then your browser asks you to sign in." : "Your browser asks you to sign in to Claude."} This message goes away by itself once that has worked.`
    : missing ? html`<b>Connect your Claude plan to get answers.</b> The app works through Claude Code, a free program made by Anthropic. The button installs it and signs you in. You need a paid Claude plan.`
    : claude.state === "signed-out" ? html`<b>Sign in to Claude to get answers.</b> Claude Code is installed but not signed in. You need a paid Claude plan.`
    : html`<b>Claude Code didn't respond.</b> Signing in again usually helps.`)}</p><button class=${`button${open ? "" : " main"}`} onClick=${connect}>${open ? "Open it again" : missing ? "Connect Claude" : "Sign in"}</button></div>`;
}

/** `tab` is "settings", "personal", "customize" or null when closed. `children` are the settings that belong to one app. */
export function Shell({ tab, setTab, settings, change, claude, usage, children }) {
  const box = useRef();
  useEffect(() => { const d = box.current; if (tab && !d.open) d.showModal(); if (!tab && d.open) d.close(); }, [tab]);
  return html`<dialog class="sheet" ref=${box} aria-label=${{ customize: "Customize", personal: "Personalization" }[tab] ?? "Settings"} onClose=${() => setTab(null)} onMouseDown=${(e) => e.target === box.current && setTab(null)}>
    <header><div role="tablist">${[["settings", "Settings"], ...(settings?.personal ? [["personal", "Personalization"]] : []), ["customize", "Customize"]].map(([k, n]) => html`<button role="tab" aria-selected=${tab === k} onClick=${() => setTab(k)}>${n}</button>`)}</div><${IconButton} name="close" label="Close" onClick=${() => setTab(null)} /></header>
    ${tab === "settings" && settings && html`<div class="sheet-body">
      <div class="field"><span>Claude</span><span class="soft">${claudeText(claude)}</span></div>
      <div class="field"><span>Plan used, last 5 hours</span><span class="soft">${percent(usage?.fiveHour)}</span></div>
      <div class="field"><span>Plan used, this week</span><span class="soft">${percent(usage?.sevenDay)}</span></div>
      <label class="field"><span>Thinking<small>More thinking gives better answers, but takes longer and uses more of your plan.</small></span><select value=${settings.thinking} onChange=${(e) => change({ thinking: e.target.value })}><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option></select></label>
      ${children}
      <p class="soft version">Version ${settings.version}</p></div>`}
    ${tab === "personal" && settings && html`<${Personal} settings=${settings} change=${change} />`}
    ${tab === "customize" && html`<${Customize} />`}
  </dialog>`;
}

const EXAMPLES = ["Use less jargon", "Keep answers short", "Explain things with everyday examples"];
/** The reader's standing preferences: edit the text, or say what should change. Below it, exactly what Claude is told. */
function Personal({ settings, change }) {
  const saved = settings.preferences ?? "", [text, setText] = useState(saved), [ask, setAsk] = useState(""), [busy, setBusy] = useState(false), [note, setNote] = useState(""), [undo, setUndo] = useState(null), [told, setTold] = useState(null), [which, setWhich] = useState(0);
  useEffect(() => { setText(saved); api.instructions().then(setTold, () => setTold([])); }, [saved]);
  const save = async (preferences, said) => { const before = saved; await change({ preferences }); setUndo(before); setNote(said); };
  const edit = async (e) => {
    e.preventDefault(); setBusy(true); setNote("");
    try { const r = await api.editPreferences(ask); if (r.changed) { await change({}); setUndo(r.before); setAsk(""); } setNote(r.changed ? r.note || "Your preferences are changed." : "Claude didn't find a lasting change in that. Try wording it as something to do from now on."); } catch (x) { setNote(problem(x)); }
    setBusy(false);
  };
  const shown = told?.[which] ?? told?.[0];
  return html`<div class="sheet-body personal">
    <p>Claude reads these preferences before every answer in this app. You can also change them in a chat, by saying something like “use less jargon from now on”.</p>
    <label class="area"><span>Your preferences</span><textarea rows="6" maxlength="3000" placeholder="Nothing yet. For example: I'm new to this, so explain technical words." value=${text} onInput=${(e) => setText(e.target.value)} disabled=${busy}></textarea></label>
    ${text.trim() !== saved.trim() && html`<div class="row"><button class="button main" onClick=${() => save(text, "Saved. It counts from the next answer on.")}>Save</button><button class="button" onClick=${() => setText(saved)}>Undo my edits</button></div>`}
    <form onSubmit=${edit}><label class="area"><span>Or tell Claude what to change</span><input value=${ask} maxlength="1000" placeholder="For example: be more formal, and forget what I said about length" onInput=${(e) => setAsk(e.target.value)} disabled=${busy} /></label>
      <div class="row"><button class="button" disabled=${busy || !ask.trim() || text.trim() !== saved.trim()}>${busy ? "Changing…" : "Change my preferences"}</button>${!ask && !saved && EXAMPLES.map((x) => html`<button type="button" class="button quiet" onClick=${() => setAsk(x)}>${x}</button>`)}</div></form>
    ${note && html`<p role="status">${note} ${undo !== null && undo !== saved && html`<button class="link" onClick=${async () => { await change({ preferences: undo }); setUndo(null); setNote("The earlier preferences are back."); }}>Undo</button>`}</p>`}
    ${told?.length > 0 && html`<details class="told"><summary>See exactly what Claude is told</summary>
      <p class="soft">These are the full instructions, with your preferences at the end. The rest is built in, because the app relies on it to check sources and lay out answers. Your question and the material it is about are sent along with them.</p>
      ${told.length > 1 && html`<select aria-label="Which instructions" value=${which} onChange=${(e) => setWhich(Number(e.target.value))}>${told.map((x, i) => html`<option value=${i}>${x.title}</option>`)}</select>`}
      ${shown && html`<p class="soft">${shown.when}</p><pre tabindex="0">${shown.text}</pre>`}</details>`}
  </div>`;
}

function Customize() {
  const [text, setText] = useState(""), [log, setLog] = useState([]), [phase, setPhase] = useState("idle"), [note, setNote] = useState(""), [list, setList] = useState(null);
  const refresh = () => api.customize.list().then((l) => { setList(l); if (l.draft) setPhase("ready"); });
  useEffect(() => {
    refresh();
    return api.customize.onEvent((e) => {
      if (e.type === "progress") { setPhase("working"); setLog((l) => (l.at(-1) === e.label ? l : [...l, e.label])); }
      if (e.type === "ready") { setPhase("ready"); setNote(e.summary); }
      if (e.type === "failed") { setPhase("idle"); setNote(e.message); }
    });
  }, []);
  const make = async (ev) => { ev.preventDefault(); setLog([]); setNote(""); setPhase("working"); try { await api.customize.make(text); } catch (e) { setPhase("idle"); setNote(problem(e)); } };
  return html`<div class="sheet-body">
    <p>Describe a change to how this app looks or is laid out, in your own words. Claude edits your copy, and you can try the result before keeping it.</p>
    <form onSubmit=${make}><textarea rows="4" aria-label="Describe a change" placeholder="For example: make the text larger and move this panel to the left" value=${text} onInput=${(e) => setText(e.target.value)} disabled=${phase === "working"}></textarea>
      ${phase === "working" ? html`<button type="button" class="button" onClick=${() => api.customize.stop()}>Stop</button>` : html`<button class="button main" disabled=${!text.trim()}>${phase === "ready" ? "Make a different change" : "Make this change"}</button>`}</form>
    ${phase === "working" && html`<p class="soft" role="status">${log.at(-1) ?? "Reading the app's files"}… This can take a few minutes, and you can keep using the app.</p>`}
    ${note && html`<p role="status">${note}</p>`}
    ${phase === "ready" && html`<div class="row"><button class="button main" onClick=${() => api.customize.preview()}>Try it</button><button class="button" onClick=${() => api.customize.keep()}>Keep this change</button><button class="button" onClick=${async () => { await api.customize.discard(); setPhase("idle"); setNote(""); }}>Throw it away</button></div>`}
    ${list?.versions.length > 0 && html`<h3>Your changes</h3><ul class="versions">
      <li><span>Original app</span>${list.active === null ? html`<span class="soft">In use</span>` : html`<button class="button" onClick=${() => api.customize.use(null)}>Restore original</button>`}</li>
      ${[...list.versions].reverse().map((v) => html`<li><span>${v.request}<small>${new Date(v.when).toLocaleString()}</small></span>${list.active === v.id ? html`<span class="soft">In use</span>` : html`<button class="button" onClick=${() => api.customize.use(v.id)}>Use this one</button>`}</li>`)}</ul>`}
  </div>`;
}
