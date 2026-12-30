// The small window: one step at a time until the companion is in a world. Then app.js opens the full view.
import { html, useEffect, useRef, useState } from "./shell/preact.js";
import { IconButton } from "./shell/icons.js";
import { PC, WIN } from "./shell/os.js";
import { problem, useConnect } from "./shell/shell.js";
import { GetTranslator } from "./translator.js";

const api = window.suite;
const STEPS = [["claude", "Connect Claude"], ["account", "Sign it in"], ["world", "Open your world"]];
const same = (a, b) => a && b && (a.kind === "realm" ? a.realm === b.realm && b.kind === "realm" : a.host === b.host && a.port === b.port);
const recall = () => { try { return localStorage.getItem("where") || "open"; } catch { return "open"; } };

/** Chosen for this run of the app only, so Claude is offered again next time. */
let skipped = false;
export function Setup(p) {
  const { settings, status, account, claude, code } = p, name = settings.personality.name, ms = settings.account === "microsoft";
  const [without, setWithout] = useState(skipped), [change, setChange] = useState(false), [seen, setSeen] = useState(0);
  // A sign-in that has just worked ends the step by itself.
  const was = useRef(account?.id); useEffect(() => { if (account && account.id !== was.current) setChange(false); was.current = account?.id; }, [account?.id]);
  const connected = claude?.state === "ready" || without, signedIn = !change && (ms ? !!account && !code : true);
  const now = !connected ? "claude" : !signedIn ? "account" : "world", at = STEPS.findIndex(([k]) => k === now), busy = status.phase === "waking";
  const again = () => { setSeen(status.since); setChange(true); };
  return html`<main class="setup-page"><div class="setup">
    <ol class="path" aria-label="Setup steps">${STEPS.map(([k, n], i) => html`<li class=${i < at ? "done" : i === at ? "on" : ""} aria-current=${i === at ? "step" : undefined}>${n}<span class="hidden">${i < at ? ", done" : ""}</span></li>`)}</ol>
    <section key=${busy ? "joining" : now}>${busy ? html`<${Joining} ...${p} name=${name} />`
      : claude === null && !without ? html`<p class="wait" role="status"><i class="pulse"></i> Looking for Claude…</p>`
      : now === "claude" ? html`<${Connect} ...${p} name=${name} skip=${() => { skipped = true; setWithout(true); }} />`
      : now === "account" ? html`<${SignIn} ...${p} name=${name} back=${change && (!ms || account) ? () => setChange(false) : null} done=${() => setChange(false)} />`
      : status.trouble && status.since !== seen ? html`<${Trouble} ...${p} name=${name} other=${() => setSeen(status.since)} again=${again} />`
      : html`<${World} ...${p} name=${name} again=${again} />`}</section></div></main>
    <footer class="foot"><button class="link" onClick=${() => p.setPage("personality")}>${name}'s personality, permissions and skills</button></footer>`;
}

function Copy({ text, tell }) {
  const [done, setDone] = useState(false);
  return html`<button class="button" onClick=${() => navigator.clipboard.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 2000); }, tell)}>${done ? "Copied" : "Copy"}</button>`;
}

// ---------- 1. Claude ----------
function Connect({ claude, setClaude, name, skip }) {
  const { open, failed, connect } = useConnect(claude, setClaude), missing = claude.state === "not-installed";
  return html`<h1>Connect Claude</h1>
    <p>${name} thinks with your own Claude plan, through Claude Code, a free program made by Anthropic. It needs a paid Claude plan.</p>
    ${open ? html`<p>Follow the steps in the window that opened. ${missing ? "It installs Claude Code first, which takes a minute or two. Then your browser opens so you can sign in." : "Your browser opens so you can sign in."}</p>
      <p class="wait" role="status"><i class="pulse"></i> ${missing ? "Waiting for Claude Code" : "Waiting for you to sign in"}</p><p class="soft">This page moves on by itself. <button class="link" onClick=${connect}>Open that window again</button></p>`
    : html`<button class="button main big" onClick=${connect}>${missing ? "Install Claude Code and sign in" : "Sign in to Claude"}</button><p class="soft">You sign in with Anthropic in your browser. This app never sees your password.</p>`}
    ${failed && html`<p class="error" role="alert">${failed}</p>`}
    <p class="soft"><button class="link" onClick=${skip}>Continue without Claude</button>, and ${name} will only follow simple requests such as come, follow, fetch and stop.</p>`;
}

// ---------- 2. The companion's account ----------
function SignIn({ settings, account, code, name, go, tell, back, done }) {
  const [asking, setAsking] = useState(false), [error, setError] = useState(""), [offline, setOffline] = useState(settings.account === "offline"), [player, setPlayer] = useState(settings.offlineName);
  const signIn = async () => {
    setAsking(true); setError("");
    try { if (account) await api.signOut(); await api.signIn(); done(); } catch (e) { if (!/stopped|canceled/i.test(problem(e))) setError(problem(e)); }
    setAsking(false); go(async () => {})();
  };
  const stop = async () => { await api.cancelSignIn(); setAsking(false); };
  if (code) return html`<h1>Enter this code on Microsoft's page</h1>
    <p>Sign in there with ${name}'s account, not the one you play with.</p>
    <div class="code"><strong>${code.code}</strong><${Copy} text=${code.code} tell=${tell} /></div>
    <button class="button main big" onClick=${() => api.openPage("sign-in")}>Open Microsoft's page</button>
    <p class="wait" role="status"><i class="pulse"></i> Waiting for you to finish there</p>
    <details class="help"><summary>It signs me in as myself</summary><p>Open microsoft.com/link in a private browser window and enter the code there.</p></details>
    <details class="help"><summary>It says Minecraft for Nintendo Switch</summary><p>That is expected. Microsoft shows that name for this kind of sign-in.</p></details>
    <p><button class="link" onClick=${stop}>Cancel</button></p>`;
  if (offline) return html`<h1>Choose a player name</h1>
    <p>This only works on servers that let players in without an account. A world you open from the normal game needs a Microsoft account.</p>
    <form class="one-line" onSubmit=${async (e) => { e.preventDefault(); setError(""); try { await api.saveSettings({ account: "offline", offlineName: player.trim() }); await go(async () => {})(); done(); } catch (x) { setError(problem(x)); } }}>
      <input aria-label="Offline player name" maxlength="16" value=${player} onInput=${(e) => setPlayer(e.target.value)} /><button class="button main">Use this name</button></form>
    ${error && html`<p class="error" role="alert">${error}</p>`}
    <p><button class="link" onClick=${() => { setOffline(false); setError(""); }}>Use a Microsoft account instead</button></p>`;
  return html`<h1>Give ${name} its own Minecraft account</h1>
    <p>${name} joins as a second player, so it needs a second Microsoft account that owns Minecraft: Java Edition. One account can't be in a world twice.</p>
    <button class="button main big" disabled=${asking} onClick=${signIn}>${asking ? "Asking Microsoft…" : `Sign ${name} in`}</button>
    ${error && html`<p class="error" role="alert">${error}</p>`}
    <p class="soft">You sign in on Microsoft's own page. This app never sees the password.</p>
    <p class="soft">${back ? html`<button class="link" onClick=${back}>Keep ${settings.account === "microsoft" ? account.name : settings.offlineName}</button>` : html`<button class="link" onClick=${() => setOffline(true)}>My server lets players in without an account</button>`}</p>`;
}

// ---------- 3. The world ----------
function World(p) {
  const { settings, account, name, go, again } = p, [where, setWhere] = useState(recall), Where = { open: Open, server: Server, realm: Realm }[where] ?? Open;
  const choose = (k) => { setWhere(k); try { localStorage.setItem("where", k); } catch { /* only remembered for now */ } };
  const forget = (x) => go(() => api.saveSettings({ recent: settings.recent.filter((y) => !same(x, y)) }))();
  const before = settings.recent.filter((x) => x.kind === (where === "open" ? "" : where));
  return html`<${Where} ...${p} send=${go((x) => api.wake(x))} />
    ${before.length > 0 && html`<h2>Played before</h2><ul class="found">${before.map((x) => html`<li><span>${x.name}</span><button class="button" onClick=${() => go(() => api.wake(x))()}>Send ${name} in</button><${IconButton} name="close" label=${`Remove ${x.name}`} onClick=${() => forget(x)} /></li>`)}</ul>`}
    <p class="soft others">${where !== "open" && html`<button class="link" onClick=${() => choose("open")}>Use a world I open myself</button>`}${where !== "server" && html`<button class="link" onClick=${() => choose("server")}>Join a server</button>`}${where !== "realm" && html`<button class="link" onClick=${() => choose("realm")}>Join a Realm</button>`}</p>
    <p class="soft">${name} plays as <b>${settings.account === "microsoft" ? account?.name : settings.offlineName}</b>. <button class="link" onClick=${again}>Use another account</button></p>`;
}
/** A world on this ${PC} or on another computer at home. It appears by itself once it is open. */
function Open({ worlds, name, send }) {
  const [here, setHere] = useState(null), [port, setPort] = useState(""), [address, setAddress] = useState("");
  useEffect(() => { let on = true; const look = () => { if (document.visibilityState === "visible") api.findHere().then((x) => on && setHere(x), () => on && setHere([])); }; look(); const t = setInterval(look, 4000); addEventListener("focus", look); return () => { on = false; clearInterval(t); removeEventListener("focus", look); }; }, []);
  // The same world can be found directly and also announce itself. The announcement has the better name.
  const all = [...(here ?? []).map((w) => ({ ...w, name: worlds.find((x) => x.here && x.port === w.port)?.name ?? w.name })), ...worlds.filter((w) => !here?.some((h) => w.here && h.port === w.port))];
  const typed = (e) => { e.preventDefault(); send({ kind: "lan", host: address.trim() || "127.0.0.1", port: Number(port), name: address.trim() ? `${address.trim()}, port ${port}` : `This ${PC}, port ${port}` }); };
  return html`${all.length ? html`<div key="found"><h1>${all.length === 1 ? "Your world is open" : "Which world?"}</h1>
      <ul class="found">${all.map((w) => html`<li><span>${w.name}<small>${w.host === "127.0.0.1" ? `On this ${PC}` : `On the computer at ${w.host}`}, port ${w.port}${w.version ? `, version ${w.version}` : ""}</small></span><button class=${`button main ${all.length === 1 ? "big" : ""}`} onClick=${() => send({ kind: "lan", name: w.name, host: w.host, port: w.port })}>Send ${name} in</button></li>`)}</ul></div>`
    : html`<div key="none"><h1>Open your world to ${name}</h1>
      <ol class="todo"><li>Start Minecraft and go into your world, on this ${PC} or on another computer on the same Wi-Fi.</li><li>Press Escape and choose <b>Open to LAN</b>, which means your home network.</li><li>Choose <b>Start LAN World</b>, then come back here.</li></ol>
      <p class="wait" role="status"><i class="pulse"></i> Looking for your world. It appears here by itself.</p></div>`}
    <details key="help" class="help"><summary>My world doesn't appear</summary>
      <p>When you open the world, the game's chat says “Local game hosted on port” and a number. Type that number here. It changes every time.</p>
      <form class="one-line" onSubmit=${typed}><input aria-label="Port" placeholder="Port, such as 51234" inputmode="numeric" maxlength="5" value=${port} onInput=${(e) => setPort(e.target.value.replace(/\D/g, ""))} /><input aria-label="Address of the other computer" placeholder="Address, if it's another computer" value=${address} onInput=${(e) => { const m = /^\s*([^\s:]+):(\d{1,5})\s*$/.exec(e.target.value); if (m) { setAddress(m[1]); setPort(m[2]); } else setAddress(e.target.value); }} /><button class="button" disabled=${!port}>Send ${name} in</button></form>
      <p>Leave the address empty for a world on this ${PC}. For another computer, type its IP address, which is its number on your network. A Mac shows it in System Settings, under Wi-Fi, then Details. Windows shows it in Settings, under Network & internet, then Properties, as the IPv4 address.</p>
      <p>${WIN ? "If Windows asks whether this app may use your network, choose Allow. That lets it notice worlds that are open on other computers." : "If macOS asks whether this app may find devices on your network, choose Allow. You can also turn it on in System Settings, under Privacy & Security, then Local Network."}</p></details>`;
}
function Server({ name, account, settings, send }) {
  const [address, setAddress] = useState("");
  return html`<h1>Send ${name} to a server</h1><p>Type the address you use under Multiplayer in Minecraft.</p>
    <form class="one-line" onSubmit=${(e) => { e.preventDefault(); send({ kind: "server", host: address }); }}><input aria-label="Server address" placeholder="play.example.org" value=${address} onInput=${(e) => setAddress(e.target.value)} /><button class="button main" disabled=${!address.trim()}>Send ${name} in</button></form>
    <p class="soft">Many public servers ban computer-controlled players, so ask the owner first.${settings.account === "microsoft" && account ? ` If the server has a list of allowed players, ${account.name} has to be on it.` : ""}</p>`;
}
function Realm({ name, account, settings, send, tell, again }) {
  const [list, setList] = useState(null), [looking, setLooking] = useState(false), ms = settings.account === "microsoft" && account;
  const find = async () => { setLooking(true); try { setList(await api.realms()); } catch (e) { tell(e); } setLooking(false); };
  const accept = async (i) => { setLooking(true); try { await api.acceptInvitation(i.id); await find(); } catch (e) { tell(e); } setLooking(false); };
  if (!ms) return html`<h1>A Realm needs a Microsoft account</h1><p>Realms don't let in players with an offline name.</p><button class="button main big" onClick=${again}>Sign ${name} in</button>`;
  return html`<h1>${list?.realms.length ? "Which Realm?" : `Invite ${account.name} to your Realm`}</h1>
    ${list?.invitations.length > 0 && html`<ul class="found">${list.invitations.map((i) => html`<li><span>${i.name}<small>Invitation from ${i.owner}</small></span><button class="button main" disabled=${looking} onClick=${() => accept(i)}>Accept</button></li>`)}</ul>`}
    ${list?.realms.length > 0 && html`<ul class="found">${list.realms.map((r) => html`<li><span>${r.name}<small>${r.open ? `Owned by ${r.owner}` : "Closed"}</small></span><button class="button main" onClick=${() => send({ kind: "realm", realm: r.id, name: r.name })}>Send ${name} in</button></li>`)}</ul>`}
    ${!list?.realms.length && !list?.invitations.length && html`<ol class="todo"><li>In Minecraft, choose Minecraft Realms, then the settings button beside your Realm.</li><li>Choose Players and invite <b>${account.name}</b>.</li></ol>${list && html`<p role="status">There is no invitation for ${account.name} yet.</p>`}`}
    <button class=${`button ${list ? "" : "main big"}`} disabled=${looking} onClick=${find}>${looking ? "Looking…" : list ? "Look again" : "I've invited it"}</button>`;
}

// ---------- on the way in ----------
const Joining = ({ status, name, go }) => html`<h1>${name} is on the way</h1><p>${status.place?.name}</p>
  <p class="wait" role="status"><i class="pulse"></i> ${status.step || "Joining"}</p><p class="after"><button class="button" onClick=${go(() => api.sleep())}>Cancel</button></p>`;
function Trouble({ status, translator, name, go, other, again }) {
  const { trouble, place } = status, [copied, setCopied] = useState(""), send = go(() => api.wake(place));
  const copy = async () => { try { await navigator.clipboard.writeText(await api.report()); setCopied("Copied"); } catch (e) { setCopied(problem(e)); } setTimeout(() => setCopied(""), 2500); };
  return html`<div role="alert"><h1>${trouble.title}</h1><p>${trouble.help}</p></div>
    ${trouble.fix === "translator" && translator && !translator.installed ? html`<${GetTranslator} translator=${translator} then=${send} />` : place && html`<button class="button main big" onClick=${send}>Try again</button>`}
    <p class="soft others"><button class="link" onClick=${other}>Choose another world</button><button class="link" onClick=${again}>Use another account</button><button class="link" title="For asking somebody for help. Names and accounts are left out." onClick=${copy}>${copied || "Copy details"}</button></p>`;
}
