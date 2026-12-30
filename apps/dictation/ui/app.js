import { html, render, useEffect, useRef, useState } from "./shell/preact.js";
import { AppBar, Toast, useSuite } from "./shell/kit.js";
import { PC } from "./shell/os.js";
import { Shell, useConnect } from "./shell/shell.js";
import { DropCover, useDrop } from "./files.js";
import { Home } from "./home.js";
import { How } from "./how.js";
import { Dictionary, Snippets } from "./lists.js";
import { Options } from "./options.js";
import { Setup, stepsLeft } from "./setup.js";
import { Styles } from "./styles.js";
const api = window.suite, TABS = [["home", "Home"], ["dictionary", "Dictionary"], ["snippets", "Snippets"], ["styles", "Styles"], ["how", "How it works"]];

function App() {
  const suite = useSuite(), { settings, claude } = suite, [tab, setTab] = useState("home"), [status, setStatus] = useState(null);
  useEffect(() => { api.status().then(setStatus, suite.tell); return api.onStatus(setStatus); }, []);
  // Where a finished file should be shown: `n` changes each time, so the same row can be opened twice.
  const [found, setFound] = useState(null), page = useRef("home"); page.current = tab;
  useEffect(() => api.onWritten((w) => { if (page.current === "home") setFound({ ...w, n: Date.now() }); else suite.setNote(`“${w.name}” is written down. It is at the top of History on the Home page.`); }), []);
  const setup = settings && status && stepsLeft(settings, status).length > 0;
  useEffect(() => { if (settings && status) void api.room(setup && tab === "home"); }, [setup && tab === "home", !!settings, !!status]);
  const over = useDrop((files) => {
    if (!settings || !status) return; if (setup) return suite.setNote("Finish setting up first, then drop the file again.");
    suite.setSheet(null); suite.setNote(""); setTab("home"); setFound({ dropped: true, n: Date.now() }); api.addFiles(files).catch(suite.tell);
  });
  return html`<div class="app">
    <${AppBar} name="Halfpenny Dictation" suite=${suite}>${!(setup && tab === "home") && html`<div class="tabs" role="tablist" aria-label="Pages">${TABS.map(([k, n]) => html`<button role="tab" aria-selected=${tab === k} onClick=${() => setTab(k)}>${n}</button>`)}</div>`}<//>
    ${settings?.cleanup === "claude" && claude && claude.state !== "ready" && html`<${NoClaude} suite=${suite} />`}
    ${settings && status && html`
      ${tab === "home" && (setup ? html`<${Setup} suite=${suite} status=${status} />` : html`<${Home} suite=${suite} status=${status} found=${found} />`)}
      ${tab === "dictionary" && html`<${Dictionary} suite=${suite} />`}${tab === "snippets" && html`<${Snippets} suite=${suite} />`}${tab === "styles" && html`<${Styles} suite=${suite} />`}${tab === "how" && html`<${How} suite=${suite} status=${status} />`}`}
    <${DropCover} over=${over} ready=${!setup} />
    <${Toast} suite=${suite} />
    <${Shell} tab=${suite.sheet} setTab=${suite.setSheet} settings=${settings} change=${suite.save} claude=${claude} usage=${suite.usage}>${settings && status && html`<${Options} suite=${suite} status=${status} />`}<//>
  </div>`;
}
function NoClaude({ suite }) {
  const { open, failed, connect } = useConnect(suite.claude, suite.setClaude), out = suite.claude.state === "signed-out";
  return html`<div class="notice" role="status"><p>${failed || (open ? "Follow the steps in the window that opened. This message goes away by itself once you are signed in." : out ? "Claude Code isn't signed in." : "Claude isn't connected yet.")} Until then your text is tidied on this ${PC}, and dictation works as usual.</p><button class="button main" onClick=${connect}>${open ? "Open it again" : out ? "Sign in" : "Connect Claude"}</button><button class="button" onClick=${() => suite.save({ cleanup: "local" })}>Use this ${PC} only</button></div>`;
}
render(html`<${App} />`, document.getElementById("app"));
