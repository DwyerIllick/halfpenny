// The small floating indicator. It only shows what the app tells it, and can't be clicked or focused.
import { WIN } from "./shell/os.js";
import { KEYS } from "./words.js";
const api = window.suite, pill = document.getElementById("pill"), line = document.getElementById("line"), quietly = matchMedia("(prefers-reduced-motion: reduce)");
let clock = 0, bars = [], levels = [0, 0, 0, 0, 0], keyName = "";
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
const mins = (ms) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`;
async function show(i) {
  clearInterval(clock);
  pill.hidden = i.state === "hidden"; line.hidden = !pill.hidden; pill.className = i.state === "note" && i.wrong ? "wrong" : i.state; bars = []; if (pill.hidden) { levels = levels.map(() => 0); return; }
  if (i.state === "listening") {
    const m = el("span", "meter"); bars = levels.map(() => m.appendChild(el("i"))); const text = el("span", "", i.what === "command" ? "Say how to change it" : i.free ? "" : "Listening"); pill.replaceChildren(m, text); draw();
    if (i.free) { const tick = () => { const left = i.until - Date.now(); text.textContent = left < 60_000 ? `${Math.max(1, Math.ceil(left / 1000))} seconds left. Press ${keyName} to finish.` : `Listening ${mins(Date.now() - i.from)}. Press ${keyName} to finish, or ${WIN ? "Enter" : "Return"} to send.`; }; tick(); clock = setInterval(tick, 500); }
  } else if (i.state === "working") pill.replaceChildren(el("span", "pulse"), el("span", "", "Working"));
  else pill.replaceChildren(el("span", "", i.text));
}
const draw = () => bars.forEach((b, k) => { b.style.height = `${4 + levels[k] * 16}px`; });
api.onLevel((v) => { const x = Math.min(1, Math.sqrt(v) * 2.6); levels = quietly.matches ? levels.map(() => x) : [...levels.slice(1), x]; draw(); });
const name = () => api.settings().then((s) => { keyName = KEYS[s.dictateKey]; });
// Pale while the key can't work yet, for example when a permission is missing.
const able = (s) => { line.className = s.ready ? "" : "off"; };
api.onIndicator(show); api.onStatus((s) => { able(s); name(); }); able(await api.status()); await name(); show(await api.indicator());
