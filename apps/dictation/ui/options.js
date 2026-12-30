// The part of Settings that belongs to this app.
import { html, useState } from "./shell/preact.js";
import { problem } from "./shell/shell.js";
import { Progress } from "./setup.js";
import { PC, WIN } from "./shell/os.js";
import { KEYS, megabytes, MODELS } from "./words.js";
const api = window.suite;
export function Options({ suite, status }) {
  const { settings: s, save } = suite, [msg, setMsg] = useState(""), [sure, setSure] = useState(false);
  const Check = (k, name, small) => html`<label class="field"><span>${name}<small>${small}</small></span><input type="checkbox" checked=${s[k]} onChange=${(e) => save({ [k]: e.target.checked })} /></label>`;
  const change = async (x) => { setMsg(""); try { await api.saveSettings(x); } catch (e) { setMsg(problem(e)); } await suite.refresh(); };
  const model = async (k) => { setMsg(""); try { if (status.models[k].here) await api.saveSettings({ model: k }); else await api.getModel(k); } catch (e) { setMsg(problem(e)); } await suite.refresh(); }, spare = Object.keys(MODELS).filter((k) => status.models[k].here && k !== s.model);
  return html`${msg && html`<p class="error" role="alert">${msg}</p>`}
    <label class="field"><span>Who tidies your text<small>Turning speech into words always happens on this ${PC}. With Claude, the words are then sent through your Claude plan to be tidied. Sound is never sent.</small></span><select value=${s.cleanup} onChange=${(e) => save({ cleanup: e.target.value })}>${s.cleanup === "ask" && html`<option value="ask">Not chosen yet</option>`}<option value="local">This ${PC} only</option><option value="claude">This ${PC}, then Claude</option></select></label>
    <label class="field"><span>Key for dictating<small>Hold it while you speak, or press it twice quickly for a longer recording, which ends when you press it again or press ${WIN ? "Enter" : "Return"}. ${s.dictateKey === "fn" ? "In System Settings, open Keyboard and set “Press Globe key to” to Do Nothing, or macOS will react to it as well." : "Used together with other keys, it still works as usual."}</small></span><select value=${s.dictateKey} onChange=${(e) => change({ dictateKey: e.target.value })}>${Object.entries(KEYS).map(([k, n]) => html`<option value=${k}>${n}</option>`)}</select></label>
    <label class="field"><span>Hold to change selected text<small>Needs Claude. Select text, hold the key, and say something like “make this shorter”.</small></span><select value=${s.commandKey} onChange=${(e) => change({ commandKey: e.target.value })}>${Object.entries(KEYS).map(([k, n]) => html`<option value=${k}>${n}</option>`)}<option value="none">Off</option></select></label>
    <label class="field"><span>Speech model<small>The file on this ${PC} that turns sound into words. ${MODELS[s.model][1]}</small></span><select value=${s.model} disabled=${!!status.download} onChange=${(e) => model(e.target.value)}>${Object.entries(MODELS).map(([k, [n]]) => html`<option value=${k}>${n}, ${megabytes(status.models[k].size)}</option>`)}</select></label>
    ${status.download && html`<${Progress} status=${status} />`}
    ${!status.download && !status.models[s.model].here && html`<div class="field"><span class="soft">This model isn't on your ${PC} yet.</span><button type="button" class="button" onClick=${() => model(s.model)}>Download</button></div>`}
    ${spare.map((k) => html`<div class="field"><span class="soft">The ${MODELS[k][0].toLowerCase()} model is also on this ${PC}.</span><button type="button" class="button" onClick=${() => api.removeModel(k).catch(suite.tell)}>Remove, ${megabytes(status.models[k].size)}</button></div>`)}
    ${Check("keep", "Keep a history", `Stored only on this ${PC}. When this is off, nothing you say is saved.`)}
    ${s.keep && Check("saveAudio", "Save recordings too", "Off unless you want to listen back. Deleting an entry deletes its recording.")}
    <div class="field"><span>Practice the key again<small>Goes back to the last step of the setup.</small></span><button type="button" class="button" onClick=${async () => { await save({ learned: false }); suite.setSheet(null); }}>Practice</button></div>
    ${Check("line", "Show a line at the bottom of the screen", "It is always there while dictation is on, and grows when you speak. It turns gray when the key can't work yet.")}
    ${Check("login", "Open when I log in", WIN ? "Starts quietly beside the clock, so the key always works. Closing the window keeps it on. To turn it off, click its icon beside the clock and choose Quit completely." : "Starts quietly in the menu bar, so the key always works. Closing the window or pressing Command-Q keeps it on. To turn it off, choose Quit completely in the menu bar.")}
    <div class="field"><span>Delete all history<small>This includes any recordings and can't be undone.</small></span>${sure ? html`<span class="row flat"><button class="button main" onClick=${async () => { await api.clearHistory().catch(suite.tell); location.reload(); }}>Delete everything</button><button class="button" onClick=${() => setSure(false)}>Keep it</button></span>` : html`<button class="button" onClick=${() => setSure(true)}>Delete</button>`}</div>`;
}
