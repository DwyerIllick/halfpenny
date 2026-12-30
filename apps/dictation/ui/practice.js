// The lesson at the end of the setup and the practice box on Home. Both use the real key, so finishing the lesson also shows
// that the key, the microphone and the speech model work together. Nothing is pasted or kept while this is on screen.
import { html, useEffect, useRef, useState } from "./shell/preact.js";
import { PC, WIN } from "./shell/os.js";
import { KEYS } from "./words.js";
const api = window.suite;
const EXAMPLE = "Um, let's meet on Tuesday, actually Wednesday, at seven thirty p.m., and bring two things. Number one, the tickets. Number two, a coat.";

/** What the key does while practice is on screen: the latest text, and a hint when something didn't work. */
function useTries(settings, on) {
  const [last, setLast] = useState(null), [hint, setHint] = useState(""), got = useRef(on); got.current = on;
  useEffect(() => {
    void api.practiceOpen(true);
    const off = [api.onPractice((p) => { setLast(p); setHint(""); got.current?.(p, setHint); }), api.onTap(() => setHint("tap")), api.onNote((t) => setHint(t))];
    return () => { off.forEach((f) => f()); void api.practiceOpen(false); void api.cancelPractice(); };
  }, []);
  return { last, setLast, setHint, hint: hint === "tap" ? `That was one quick press. Keep ${KEYS[settings.dictateKey]} down while you speak, or press it twice quickly for a longer recording.` : hint };
}
const State = ({ phase, free, idle, here }) => html`<p class=${`keystate ${phase}`} role="status">${phase === "listening" ? html`<i class="pulse"></i> ${free}` : phase === "working" ? "Writing it down…" : here ? idle : "Click this window first, so you can try it here"}</p>`;
const Made = ({ last }) => html`<dl class="made"><div><dt>What the speech model on this ${PC} heard</dt><dd>${last.raw}</dd></div>
  ${last.by === "claude" ? html`<div><dt>What this ${PC} alone would have written</dt><dd>${last.local}</dd></div><div><dt>What Claude made of it</dt><dd>${last.text}</dd></div>` : html`<div><dt>Tidied on this ${PC}</dt><dd>${last.text}</dd></div>`}</dl>
  <p class="soft">${last.note ? `${last.note}, so ${last.by === "claude" ? `those were tidied on this ${PC} instead` : `this is the version made on this ${PC}`}. ` : ""}It took ${(last.tookMs / 1000).toFixed(1)} seconds after you finished. Practice isn't kept in your history.</p>`;

export function Lesson({ suite, status }) {
  const { settings } = suite, key = KEYS[settings.dictateKey], [step, setStep] = useState(1), [held, setHeld] = useState(null), [long, setLong] = useState(null), { phase } = status;
  const now = useRef(1); now.current = step;
  const { hint, setHint } = useTries(settings, (p, say) => {
    if (now.current === 1) { if (p.long) say(`That was a longer recording, which comes next. First, keep ${key} down while you speak and let go when you finish.`); else { setHeld(p); setStep(2); } }
    else if (now.current === 3) return;
    else if (!p.long) say(`That was the first way again. This time press ${key} twice quickly, like a double click, and then let go of it.`); else { setLong(p); setStep(3); }
  });
  const skip = () => suite.save({ learned: true });
  if (!status.loaded) return html`<h1>Almost ready</h1><p>${status.trouble || (status.download ? "You can try your key as soon as the speech model has arrived." : "The speech model is loading. This takes a few seconds.")}</p>`;
  return html`<h1>${step === 1 ? `Hold ${key} and speak` : step === 2 ? "Now a longer recording" : "You're ready"}</h1><div class="lesson">
    ${step === 1 && html`<p>${settings.dictateKey === "rightOption" ? WIN ? "Right Alt is to the right of the space bar. Some keyboards call it Alt Gr. " : "Right Option is the key marked “option”, to the right of the space bar. " : ""}Keep it down, say the sentence below, and let go when you finish.</p><p class="say">${EXAMPLE}</p>
      <${State} phase=${phase} free=${`Listening. Let go of ${key} when you finish.`} here=${status.inFront} idle=${`Waiting for you to hold ${key}`} />`}
    ${step === 2 && html`<p>That worked. Holding a key is tiring when you have a lot to say, so there is a second way. Press ${key} twice quickly, like a double click, and let go. Talk for as long as you like, up to 30 minutes, then press ${key} once to finish.</p>
      <p class="say">Try it with two or three sentences about your day. Pauses are fine.</p>
      <${State} phase=${phase} free=${`Listening. Press ${key} once when you finish.`} here=${status.inFront} idle=${`Waiting for you to press ${key} twice`} />`}
    ${step === 3 && html`<p>Both ways work, and so do the microphone and the speech model. In any app, click where you want the text and use ${key} the same way. In a chat, press ${WIN ? "Enter" : "Return"} to finish a longer recording and send it at once. Escape cancels a recording. The small line at the bottom of your screen shows that dictation is on, also when this window is closed.</p><p><button class="button main" onClick=${skip}>Start using Dictation</button></p>`}
    ${hint && phase === "idle" && html`<p class="error" role="alert">${hint}</p>`}
    ${held && step === 2 && html`<h2>Your first dictation</h2><${Made} last=${held} />`}${long && step === 3 && html`<h2>Your longer recording</h2><${Made} last=${long} />`}
    ${step < 3 && html`<details class="stuck"><summary>${step === 1 ? "Nothing happens when I hold the key" : "Something else opens, or nothing happens"}</summary>
      ${step === 2 && !WIN && html`<p>Another app may use the same double press. The Claude app for Mac opens a small chat window with it. To change that, open Claude's Settings, choose the page for the desktop app, and turn off or change Quick access shortcut.</p>`}
      ${WIN && html`<p>The key can't be seen while a program that runs as administrator is in front. That is a rule of Windows.</p>`}<p>${status.permissions.watching ? "The app is allowed to notice the key, so check that you are pressing the right one." : WIN ? "Windows isn't letting the app notice the key. Quit the app from its icon beside the clock, then open it again." : "macOS isn't letting the app notice the key yet. Open Accessibility settings, select Halfpenny Dictation, remove it with the minus button, then quit and open this app again."} Some keyboards don't have this key. You can choose another one:</p>
      <p class="row"><select aria-label="Key for dictating" value=${settings.dictateKey} onChange=${(e) => { setHint(""); suite.save({ dictateKey: e.target.value }); }}>${Object.entries(KEYS).filter(([k]) => k !== settings.commandKey).map(([k, n]) => html`<option value=${k}>${n}</option>`)}</select>${!WIN && html`<button class="button" onClick=${() => api.openPermission("keys")}>Open Accessibility settings</button>`}</p></details>
      <p><button class="link" onClick=${skip}>Skip this</button></p>`}</div>`;
}

export function Practice({ settings, status }) {
  const [text, setText] = useState(""), box = useRef(), key = KEYS[settings.dictateKey], claude = settings.cleanup === "claude", { phase } = status;
  const { last, setLast, hint } = useTries(settings, (p) => { setText((t) => (t.trim() ? `${t.replace(/\s+$/, "")}\n${p.text}` : p.text)); requestAnimationFrame(() => { if (box.current) box.current.scrollTop = box.current.scrollHeight; }); });
  return html`<div class="try"><p>Hold ${key} and say something like this, then let go. For a longer recording, press ${key} twice quickly and press it once to finish.</p>
    <p class="say">${EXAMPLE}</p>
    <div class="row"><${State} phase=${phase} free="Listening" here=${status.inFront} idle=${`Waiting for ${key}`} />${text && phase === "idle" && html`<button class="button" onClick=${() => { setText(""); setLast(null); }}>Clear</button>`}</div>
    ${hint && phase === "idle" && html`<p class="error" role="alert">${hint}</p>`}
    <textarea ref=${box} aria-label="Practice box" placeholder="Your words will appear here" value=${text} onInput=${(e) => setText(e.target.value)}></textarea>
    ${last ? html`<${Made} last=${last} />` : html`<p class="soft">${claude ? `This ${PC} turns your voice into words, then Claude tidies them. Very short sentences are tidied on this ${PC}.` : `Everything here happens on this ${PC}. Claude isn't used.`}</p>`}</div>`;
}
