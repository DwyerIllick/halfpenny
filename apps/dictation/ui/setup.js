// The first run, and whatever has to be put right later. Shows one step at a time.
import { html, useState } from "./shell/preact.js";
import { problem } from "./shell/shell.js";
import { Lesson } from "./practice.js";
import { PC, WIN } from "./shell/os.js";
import { MODELS, megabytes } from "./words.js";
const api = window.suite, NAMES = { cleanup: "Choose who tidies your text", model: "Get the speech model", mic: "Allow the microphone", keys: "Allow typing for you", learn: "Try your key" };
export function stepsLeft(settings, s) {
  return [settings.cleanup === "ask" && "cleanup", !s.models.fast.here && !s.models.accurate.here && "model", s.permissions.mic !== "granted" && "mic", !s.permissions.keys && "keys", !settings.learned && "learn"].filter(Boolean);
}
export const Progress = ({ status }) => { const d = status.download, size = status.models[d.model].size, part = d.bytes / size; return html`<div class="progress"><progress value=${part} aria-label="Speech model download"></progress><span>${megabytes(d.bytes)} of ${megabytes(size)}</span><button class="button" onClick=${() => api.stopModel()}>Pause</button></div>`; };

export function Setup({ suite, status }) {
  const { settings } = suite, left = stepsLeft(settings, status), now = left.find((k) => k !== "model" || !status.download) ?? left[0];
  return html`<main class="page-wrap"><div class="setup">
    <ol class="steps-list" aria-label="Setup steps">${Object.entries(NAMES).map(([k, n]) => k === "keys" && WIN ? null : html`<li class=${k === now ? "on" : left.includes(k) ? "" : "done"} aria-current=${k === now ? "step" : undefined}><span>${n}</span><small>${k === now ? "Now" : k === "model" && status.download ? "Downloading" : left.includes(k) ? "Next" : "Done"}</small></li>`)}</ol>
    <section>${{ cleanup: Cleanup, model: Model, mic: Mic, keys: Keys, learn: Learn }[now]({ suite, status })}${status.download && !["model", "learn"].includes(now) && html`<div class="under"><p class="soft">The speech model is downloading. You can carry on with these steps.</p><${Progress} status=${status} /></div>`}${status.trouble && html`<p class="error">${status.trouble}</p>`}</section></div></main>`;
}
const Cleanup = ({ suite }) => html`<h1>Who should tidy your text?</h1>
  <p>Dictation has two steps. First, a speech model on this ${PC} turns your voice into words. That always happens here, and the sound never leaves your ${PC}. Then the words are tidied, and this choice is only about that second step.</p>
  <div class="choice"><div><h2>This ${PC} only</h2><p>The complete app, with no account needed. Rules take out filler words, fix punctuation, and write lists, numbers and dates properly. Nothing leaves your ${PC}, and it works without the internet. The one thing it can't do is change text you have selected.</p></div><button class="button main" onClick=${() => suite.save({ cleanup: "local" })}>Use this ${PC} only</button></div>
  <div class="choice"><div><h2>This ${PC}, then Claude</h2><p>Needs Claude Code, signed in with your own Claude plan. The text of each dictation, and of any audio file you add, is sent to Anthropic, the company that makes Claude. It handles tangled sentences better, and lets you select text and say how to change it. The words in your dictionary and any text you select for a change are sent too. Your snippets are not. If Claude is slow or unavailable, you get the version made on this ${PC}.</p></div><button class="button" onClick=${() => suite.save({ cleanup: "claude" })}>Use Claude</button></div>
  <p class="soft">You can change this at any time in Settings.</p>`;
function ModelStep({ suite, status }) {
  const [pick, setPick] = useState(suite.settings.model), [error, setError] = useState("");
  const get = async () => { setError(""); try { await api.getModel(pick); await suite.refresh(); } catch (e) { setError(problem(e)); } };
  if (status.download) return html`<h1>Getting the speech model</h1><p>This happens once. If the connection drops, the download continues from where it stopped.</p><${Progress} status=${status} />`;
  return html`<h1>Get the speech model</h1><p>A speech model is a file that lets this ${PC} turn sound into words by itself. You need it whether or not you use Claude, because Claude never hears you. It is downloaded once from Hugging Face, a public library of such files, and stays on this ${PC} until you remove it in Settings. It understands English.</p>
    <div class="radios" role="radiogroup" aria-label="Speech model">${Object.entries(MODELS).map(([k, [n, d]]) => html`<label><input type="radio" name="model" checked=${pick === k} onChange=${() => setPick(k)} /><span><b>${n}</b>, ${megabytes(status.models[k].size)}<small>${d}</small></span></label>`)}</div>
    <button class="button main" onClick=${get}>Download</button>${error && html`<p class="error" role="alert">${error}</p>`}`;
}
const Model = (p) => html`<${ModelStep} ...${p} />`;
const Mic = ({ status }) => { const no = ["denied", "restricted"].includes(status.permissions.mic), none = status.permissions.mic === "none"; return html`<h1>${none ? "Connect a microphone" : "Allow the microphone"}</h1>
  <p>The microphone is on only while you hold the key, or during a long recording that you start and stop yourself. Recordings are not saved.</p>
  ${none ? html`<p>This PC doesn't have a microphone at the moment. Plug one in, or connect a headset. This page moves on by itself.</p>`
    : no ? html`<p>${WIN ? "Microphone access is turned off in Windows. In the settings that open, turn on Microphone access and Let desktop apps access your microphone." : "Microphone access is turned off for this app. In System Settings, open Privacy and Security, choose Microphone, and turn on Halfpenny Dictation."}</p><button class="button main" onClick=${() => api.openPermission("mic")}>Open Microphone settings</button>`
    : html`<p>macOS will ask you to confirm.</p><button class="button main" onClick=${() => api.askPermission("mic")}>Allow the microphone</button>`}`; };
const Keys = ({ suite, status }) => html`<h1>Allow typing for you</h1>
  <p>macOS calls this permission Accessibility. The app uses it to notice when you hold the dictation key in any app, and to paste the finished text where your cursor is. It does not record what you type.</p>
  <p>Press the button, then turn on Halfpenny Dictation in the list that opens. This page moves on by itself.</p>
  <div class="row"><button class="button main" onClick=${() => api.askPermission("keys")}>Allow Accessibility</button><button class="button" onClick=${() => api.openPermission("keys")}>Open Accessibility settings</button></div>
  <p class="soft">Already turned on, but still waiting here? This can happen after an update. Select Halfpenny Dictation in that list, remove it with the minus button, then press Allow Accessibility again.</p>`;
const Learn = ({ suite, status }) => html`<${Lesson} suite=${suite} status=${status} />`;
