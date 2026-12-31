// Pieces every app is built from: the top bar, panels you can resize or minimize, and the state that Settings needs.
import { html, useEffect, useRef, useState } from "./preact.js";
import { Icon, IconButton } from "./icons.js";
import { problem } from "./shell.js";
const api = window.suite;

/** Settings, Claude status and messages. `loaded(settings)` runs each time settings are read. */
export function useSuite(loaded) {
  const [sheet, setSheet] = useState(null), [learned, setLearned] = useState(null), [settings, setSettings] = useState(null), [claude, setClaude] = useState(null), [usage, setUsage] = useState(null), [note, setNote] = useState("");
  const refresh = () => api.settings().then((s) => { loaded?.(s); setSettings(s); if (s.usage) setUsage(s.usage); });
  const checkClaude = () => { setClaude(null); api.claude().then(setClaude, () => setClaude({ state: "error" })); };
  const tell = (e) => setNote(problem(e));
  const save = async (x) => { try { await api.saveSettings(x); await refresh(); } catch (e) { tell(e); } };
  useEffect(() => { refresh().catch(tell); checkClaude(); api.ready(); const off = [api.onUsage(setUsage), api.onPreferences((p) => { setLearned(p); refresh().catch(tell); })]; return () => off.forEach((f) => f()); }, []);
  return { sheet, setSheet, learned, setLearned, settings, setSettings, refresh, save, claude, setClaude, checkClaude, usage, note, setNote, tell };
}
/** Panel sizes and which panels are minimized or expanded, remembered between launches. `start` looks like { side: 236, min: {}, big: null }. */
export function useLayout(start) {
  const [layout, setLayout] = useState(() => { try { return { ...start, ...JSON.parse(localStorage.getItem("layout")) }; } catch { return start; } });
  const lay = (x) => setLayout((l) => { const n = { ...l, ...x }; localStorage.setItem("layout", JSON.stringify(n)); return n; });
  return { layout, lay, minimize: (k, on) => lay({ min: { ...layout.min, [k]: on }, big: null }), expand: (k) => lay({ big: layout.big === k ? null : k, min: { ...layout.min, [k]: false } }) };
}
/** Name on the left, `children` (tabs, for example) beside it, Customize and Settings always at the right. */
export const AppBar = ({ name, suite, children }) => html`<header class="bar"><strong>${name}</strong>${children}
  <div class="end"><button class="tool" id="customize" onClick=${() => suite.setSheet("customize")}><${Icon} name="customize" />Customize</button><button class="tool" id="settings" onClick=${() => { suite.refresh(); suite.setSheet("settings"); }}><${Icon} name="settings" />Settings</button></div></header>`;
export function Toast({ suite }) {
  const p = suite.learned, close = () => suite.setLearned(null);
  useEffect(() => { if (!p || p.failed) return; const t = setTimeout(close, 14_000); return () => clearTimeout(t); }, [p]);
  return html`${suite.note && html`<div class="toast" role="alert">${suite.note}<${IconButton} name="close" label="Dismiss" onClick=${() => suite.setNote("")} /></div>`}
    ${p && !suite.note && !suite.sheet && html`<div class="toast" role="status"><span>${p.note}</span><button class="link" onClick=${() => { close(); suite.setSheet("personal"); }}>See or edit</button>${!p.failed && html`<button class="link" onClick=${() => { close(); suite.save({ preferences: p.before }); }}>Undo</button>`}<${IconButton} name="close" label="Dismiss" onClick=${close} /></div>`}`;
}
/** Title row of a panel, with its expand and minimize buttons. Leave out a handler to leave out its button. */
export const PanelHead = ({ title, name = title, big, expand, minimize, children }) => html`<div class="panel-head"><h2>${title}</h2>${children}${expand && html`<${IconButton} name=${big ? "shrink" : "expand"} label=${`${big ? "Shrink" : "Expand"} ${name.toLowerCase()}`} onClick=${expand} />`}${minimize && html`<${IconButton} name="minimize" label=${`Minimize ${name.toLowerCase()}`} onClick=${minimize} />`}</div>`;
/** Drag or use the arrow keys to resize, double-click to reset. `flip` is for panels to the right of, or below, the divider. */
export function Divider({ label, vertical, value, min, max, set, reset, flip }) {
  const start = useRef(null), clamp = (v) => Math.round(Math.max(min, Math.min(max(), v)));
  return html`<div class="divider ${vertical ? "v" : "h"}" role="separator" tabindex="0" aria-label=${label} aria-orientation=${vertical ? "vertical" : "horizontal"} aria-valuenow=${value}
    onPointerDown=${(e) => { e.currentTarget.setPointerCapture(e.pointerId); start.current = [vertical ? e.clientX : e.clientY, value]; }}
    onPointerMove=${(e) => { if (start.current) set(clamp(start.current[1] + ((vertical ? e.clientX : e.clientY) - start.current[0]) * (flip ? -1 : 1))); }}
    onPointerUp=${() => { start.current = null; }} onDblClick=${reset}
    onKeyDown=${(e) => { const d = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key]; if (d) { e.preventDefault(); set(clamp(value + d * 24 * (flip ? -1 : 1))); } }}></div>`;
}
/** What a minimized side panel becomes. */
export const Rail = ({ icon, label, open }) => html`<button class="rail" onClick=${open} title=${`Show ${label.toLowerCase()}`}><${Icon} name=${icon} /><span>${label}</span></button>`;
/** What Claude may have this window do. `actions` maps a name to a function of its arguments that returns, or promises, what happened. Throw an Error with a plain reason when it can't be done. */
export function usePerform(actions) {
  const now = useRef(actions); now.current = actions;
  useEffect(() => { const off = api.onPerform(async ({ id, name, args }) => {
    try { const f = Object.hasOwn(now.current, name) && now.current[name]; if (!f) throw new Error("This window can't do that."); api.performed(id, true, (await f(args ?? {})) ?? null); } catch (e) { api.performed(id, false, problem(e)); }
  }); api.performed(0, true, null); return off; }, []);
}
