import { html, render, useEffect, useRef, useState } from "./shell/preact.js";
import { AppBar, Divider, Rail, Toast, useLayout, useSuite } from "./shell/kit.js";
import { ClaudeNotice, Shell } from "./shell/shell.js";
import { Activity } from "./activity.js";
import { Permissions, Personality } from "./character.js";
import { Setup } from "./setup.js";
import { Skills } from "./skills.js";
import { Version } from "./version.js";
import { View } from "./view.js";
import { clock } from "./words.js";

const api = window.suite, LAYOUT = { feed: 372, min: {}, big: null };
const PAGES = [["play", "Play"], ["personality", "Personality"], ["permissions", "Permissions"], ["skills", "Skills"]];

function App() {
  const suite = useSuite(), { settings, claude, setSheet, tell } = suite, { layout, lay, minimize, expand } = useLayout(LAYOUT);
  const [page, setPage] = useState("play"), [status, setStatus] = useState(null), [log, setLog] = useState([]), [state, setState] = useState(null), [frame, setFrame] = useState(null), [use, setUse] = useState(null), [worlds, setWorlds] = useState([]), [known, setKnown] = useState({ versions: [], newest: "", translator: null }), [account, setAccount] = useState(null), [code, setCode] = useState(null);
  const refresh = () => api.now().then((n) => { setStatus(n.status); setLog(n.log); setState(n.state); setUse(n.use); setWorlds(n.worlds); setAccount(n.account); setKnown({ versions: n.versions, newest: n.newest, translator: n.translator }); }, tell);
  useEffect(() => {
    refresh();
    const off = [api.onStatus(setStatus), api.onLog((e) => setLog((l) => [...l.slice(-300), e])), api.onState(setState), api.onFrame(setFrame), api.onClaudeUse(setUse), api.onWorlds(setWorlds), api.onTranslator((translator) => setKnown((k) => ({ ...k, translator }))), api.onSignIn((s) => { setCode(s); if (!s) refresh(); })];
    return () => off.forEach((f) => f());
  }, []);
  // The small setup window stays until the companion is in a world. Getting back in after a lost connection keeps the full view.
  const inside = useRef(false); if (status) { if (["awake", "waiting"].includes(status.phase)) inside.current = true; if (status.phase === "asleep") inside.current = false; }
  const setup = page === "play" && !inside.current, start = !settings || !status;
  useEffect(() => { if (!start) void api.room(setup); }, [setup, start]);
  const go = (f) => async (...a) => { try { await f(...a); await suite.refresh(); refresh(); } catch (e) { tell(e); } };
  const big = layout.big, hideFeed = layout.min.feed || big === "view", center = big !== "feed";
  if (start) return html`<div class="app"><${AppBar} name="Halfpenny Companion" suite=${suite} /></div>`;
  const sheet = html`<${Toast} suite=${suite} />
    <${Shell} tab=${suite.sheet} setTab=${setSheet} settings=${settings} change=${suite.save} claude=${claude} usage=${suite.usage}>
      <label class="field"><span>Questions to Claude in one hour<small>Anyone who may command the companion can make it think. When this many are asked, it only does what it can do without Claude. Your Claude plan's own limit always applies.</small></span><select value=${settings.hourly} onChange=${(e) => suite.save({ hourly: Number(e.target.value) })}>${[...new Set([30, 60, 120, 200, 400, settings.hourly])].filter(Boolean).sort((a, b) => a - b).map((n) => html`<option value=${n}>${n}</option>`)}<option value="0">No limit</option></select></label>
      <${Version} ...${{ settings, known, go }} save=${suite.save} />
      <label class="field"><span>Look things up on the web<small>When somebody asks for something it doesn't know, a separate Claude searches the web for it. That search gets only the question and the game version, without names or places. At most 20 searches an hour.</small></span><input type="checkbox" checked=${settings.webSearch !== false} onChange=${(e) => suite.save({ webSearch: e.target.checked })} /></label>
      <label class="field"><span>Live view<small>Draws what the companion sees about twice a second. Turning it off saves battery.</small></span><input type="checkbox" checked=${settings.view} onChange=${(e) => suite.save({ view: e.target.checked })} /></label>
      <div class="field"><span>What it remembers<small>Its diary, and the places, rules and preferences players told it. Each world has its own memory, and this erases the one of the world it is in.</small></span><button class="button" disabled=${status.phase !== "awake"} onClick=${go(() => api.forget())}>Forget everything</button></div>
      <p>Closing the window leaves the companion in its world. Quitting the app takes it out.</p>
      <p class="soft">This is not an official Minecraft product. It is not approved by or associated with Mojang or Microsoft. The companion's body is built on <a href="https://github.com/mindcraft-bots/mindcraft" target="_blank">Mindcraft</a> and <a href="https://github.com/PrismarineJS/mineflayer" target="_blank">Mineflayer</a>, both free software under the MIT license.</p>
    <//>`;
  if (setup) return html`<div class="app small"><${AppBar} name="Halfpenny Companion" suite=${suite} />
    <${Setup} ...${{ settings, status, worlds, account, code, claude, setClaude: suite.setClaude, go, tell, setPage, translator: known.translator }} />${sheet}</div>`;
  return html`<div class="app">
    <${AppBar} name="Halfpenny Companion" suite=${suite}><div class="tabs" role="tablist" aria-label="Pages">${(inside.current ? PAGES : [["play", "Back to setup"], ...PAGES.slice(1)]).map(([id, name]) => html`<button role="tab" aria-selected=${page === id} onClick=${() => setPage(id)}>${name}</button>`)}</div><//>
    <${ClaudeNotice} claude=${claude} update=${suite.setClaude} />
    ${use?.pausedUntil && html`<div class="notice" role="status"><p>${use.why} Questions to Claude start again at ${clock(use.pausedUntil)}.</p><button class="button" onClick=${go(() => api.resumeClaude())}>Try again now</button></div>`}
    ${page === "play" && html`<main style=${{ "--feed": `${layout.feed}px` }} class=${big ? `big-${big}` : ""}>
      ${center && html`<${View} ...${{ settings, status, state, frame, use, go }} big=${big === "view"} expand=${() => expand("view")} save=${suite.save} />`}
      ${hideFeed ? html`<${Rail} icon="chat" label="Activity" open=${() => minimize("feed", false)} />` : html`${center && html`<${Divider} vertical flip label="Activity width" value=${layout.feed} min=${280} max=${() => Math.max(300, innerWidth - 560)} set=${(feed) => lay({ feed })} reset=${() => lay({ feed: LAYOUT.feed })} />`}
        <${Activity} ...${{ log, status, go }} name=${settings.personality.name} big=${big === "feed"} expand=${() => expand("feed")} minimize=${big !== "feed" && (() => minimize("feed", true))} />`}
    </main>`}
    ${page === "personality" && html`<${Personality} settings=${settings} save=${suite.save} />`}
    ${page === "permissions" && html`<${Permissions} settings=${settings} save=${suite.save} players=${state?.players ?? []} />`}
    ${page === "skills" && html`<${Skills} tell=${tell} />`}
    ${sheet}
  </div>`;
}
render(html`<${App} />`, document.getElementById("app"));
