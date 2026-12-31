import { html, render, useEffect, useRef, useState } from "./shell/preact.js";
import { AppBar, Toast, useSuite } from "./shell/kit.js";
import { IconButton } from "./shell/icons.js";
import { PC, WIN } from "./shell/os.js";
import { Shell } from "./shell/shell.js";
import { Moon } from "./moon.js";
import { Setup } from "./setup.js";
import { describe, HELP } from "./words.js";
const api = window.suite;

function App() {
  const suite = useSuite(), [status, setStatus] = useState(null), [help, setHelp] = useState(false);
  useEffect(() => { api.status().then(setStatus, suite.tell); return api.onStatus(setStatus); }, []);
  // The box shows what really happened, also when a change didn't work.
  const change = async (f) => { try { await f(); suite.setNote(""); } catch (e) { suite.tell(e); } await api.status().then((s) => setStatus({ ...s })); };
  return html`<div class="app">
    <${AppBar} name="Halfpenny Keep Awake" suite=${suite} />
    ${status && (status.ready ? html`<${Main} status=${status} change=${change} help=${() => setHelp(true)} />` : html`<${Setup} status=${status} change=${change} />`)}
    <${Help} open=${help} close=${() => setHelp(false)} />
    <${Toast} suite=${suite} />
    <${Shell} tab=${suite.sheet} setTab=${suite.setSheet} settings=${suite.settings} change=${suite.save} claude=${suite.claude} usage=${suite.usage}>${suite.settings && html`<${Options} suite=${suite} />`}<//>
  </div>`;
}
function Main({ status: s, change, help }) {
  const { headline, detail, ask, wrong } = describe(s), locked = s.auto && !s.manual, [asking, setAsking] = useState(false);
  const allow = async () => { setAsking(true); await change(() => api.allowLid()); setAsking(false); };
  return html`<main class="panel-page">
    <header class="state" role="status"><${Moon} on=${s.wanted || s.lid.held} /><div><h1 class=${wrong ? "wrong" : ""}>${headline}</h1><p class="soft">${detail}</p>${s.misplaced && html`<p class="soft">Move Keep Awake to your Applications folder and open it from there, so that it can also open when you log in.</p>`}${ask && html`<button class="button main" disabled=${asking} onClick=${allow}>${asking ? "Waiting for your password" : "Allow it"}</button>`}</div></header>
    <section class="boxes">
      <label class="box"><input type="checkbox" checked=${s.auto} onChange=${(e) => change(() => api.setAuto(e.target.checked))} /><span><b>Stay awake while Claude is working</b><small>Close the lid and Claude keeps going. When it finishes, your ${PC} sleeps as usual.</small></span></label>
      <label class="box ${locked ? "locked" : ""}"><input type="checkbox" checked=${s.manual} disabled=${locked} onChange=${(e) => change(() => api.setManual(e.target.checked))} /><span><b>Keep awake all the time</b><small>${s.manual ? `Your ${PC} stays awake with the lid closed until you untick this, whether or not Claude is working.` : s.auto ? "To use this, first untick the box above." : `Your ${PC} stays awake with the lid closed, whether or not Claude is working, until you untick this.`}</small></span></label>
    </section>
    <footer><button class="button" onClick=${help}>How does this work?</button></footer>
  </main>`;
}
const Text = ({ x }) => (Array.isArray(x) ? html`<ul>${x.map((y) => html`<li>${y}</li>`)}</ul>` : html`<p>${x}</p>`);
function Help({ open, close }) {
  const box = useRef(); useEffect(() => { const d = box.current; if (open && !d.open) d.showModal(); if (!open && d.open) d.close(); }, [open]);
  return html`<dialog class="sheet help" ref=${box} aria-label="How does this work?" onClose=${close} onMouseDown=${(e) => e.target === box.current && close()}><header><h2>How does this work?</h2><${IconButton} name="close" label="Close" onClick=${close} /></header>
    <div class="sheet-body" tabindex="0">${HELP.map(([title, text, line]) => html`<h3>${title}</h3><${Text} x=${text} />${line && html`<code>${line}</code>`}`)}</div></dialog>`;
}
function Options({ suite }) {
  const [sure, setSure] = useState(false), [busy, setBusy] = useState(false);
  const remove = async () => { setBusy(true); try { await api.removeSetup(); } catch (e) { suite.setSheet(null); suite.tell(e); } setBusy(false); setSure(false); };
  return html`<label class="field"><span>Open when I log in<small>It starts ${WIN ? "beside the clock" : "in the menu bar"} without opening a window, so Claude is always noticed.</small></span><input type="checkbox" checked=${suite.settings.login} onChange=${(e) => suite.save({ login: e.target.checked })} /></label>
    <label class="field"><span>Keep working after I quit<small>Quitting takes away the window and the moon ${WIN ? "beside the clock" : "in the menu bar"}, but your ${PC} still stays awake as you chose. Open the app again to see it. To stop it, untick both boxes.</small></span><input type="checkbox" checked=${suite.settings.stay} onChange=${(e) => suite.save({ stay: e.target.checked })} /></label>
    <div class="field"><span>Remove what this app set up<small>${WIN ? "Takes its lines out of Claude Code's settings and closes the app. Uninstalling it does the same." : "Takes its lines out of Claude Code's settings, removes the permission and closes the app. Do this before you delete it."}</small></span>${sure ? html`<span class="row flat"><button class="button main" disabled=${busy} onClick=${remove}>Remove it</button><button class="button" disabled=${busy} onClick=${() => setSure(false)}>Keep it</button></span>` : html`<button class="button" onClick=${() => setSure(true)}>Remove</button>`}</div>`;
}
render(html`<${App} />`, document.getElementById("app"));
