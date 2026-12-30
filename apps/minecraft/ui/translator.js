// The optional part that lets the companion join worlds newer than the versions it knows itself.
import { html, useState } from "./shell/preact.js";
import { problem } from "./shell/shell.js";
const api = window.suite, mb = (n) => `${Math.round(n / 1e6)} MB`;
export function GetTranslator({ translator: t, then, short }) {
  const [error, setError] = useState(""), get = async () => { setError(""); try { await api.getTranslator(); await then?.(); } catch (e) { if (!/paused/i.test(problem(e))) setError(problem(e)); } };
  return html`<div class="fetch">${t.bytes != null ? html`<progress value=${t.bytes / t.size} aria-label="Translator download"></progress><span>${t.bytes >= t.size ? "Unpacking…" : `${mb(t.bytes)} of ${mb(t.size)}`}</span><button class="button" onClick=${() => api.stopTranslator()}>Pause</button>` : html`<button class="button main" onClick=${get}>${short ? "Get it" : "Get the translator"}, ${mb(t.size)}</button>`}${error && html`<p class="error" role="alert">${error}</p>`}</div>`;
}
