// The first steps, one at a time.
import { html, useState } from "./shell/preact.js";
import { PC, WIN } from "./shell/os.js";
import { Moon } from "./moon.js";
const api = window.suite;
export function Setup({ status: s, change }) {
  const [step, setStep] = useState(0), [busy, setBusy] = useState(false), lid = s.lid.permission === "ask";
  const go = async (f, next) => { setBusy(true); let ok = false; await change(async () => { ok = (await f?.()) !== false; }); setBusy(false); if (ok) next(); }, done = () => change(() => api.finishSetup());
  const after = () => (lid ? setStep(1) : done());
  if (step === 0) return html`<main class="panel-page setup"><${Moon} on=${true} /><h1>Let your ${PC} stay awake while Claude works</h1>
    <p>Close the lid, and Claude Code keeps going. When it finishes, your ${PC} sleeps as usual.</p>
    <p class="soft">This adds a few lines to Claude Code's settings, so it can report when it starts and stops. What you work on is never read.</p>
    <div class="row"><button class="button main" disabled=${busy} onClick=${() => go(() => api.setAuto(true), after)}>${busy ? "Turning it on" : "Turn it on"}</button><button class="button quiet" disabled=${busy} onClick=${after}>I'll only switch it on by hand</button></div>
    <p class="soft small">Keep Awake starts when you log in, without a window, and stays ${WIN ? "beside the clock" : "in the menu bar"}. You can change that in Settings.</p></main>`;
  return html`<main class="panel-page setup"><${Moon} on=${true} /><h1>Allow it to work with the lid closed</h1>
    <p>macOS asks for your password once. After that, Keep Awake can switch your Mac's sleep off and on by itself.</p>
    <p class="soft">The permission covers only that one switch. The app never sees your password.</p>
    <div class="row"><button class="button main" disabled=${busy} onClick=${() => go(() => api.allowLid(), done)}>${busy ? "Waiting for your password" : "Allow it"}</button><button class="button quiet" disabled=${busy} onClick=${done}>Not now</button></div>
    <p class="soft small">Without it, your Mac stays awake only while the lid is open.</p></main>`;
}
