import { PC, WIN } from "./shell/os.js";
import { html, useEffect, useRef, useState } from "./shell/preact.js";
import { Icon, IconButton } from "./shell/icons.js";
import { Divider, PanelHead, Rail, useLayout } from "./shell/kit.js";
import { DropSpot, Jobs } from "./files.js";
import { Practice } from "./practice.js";
import { Progress } from "./setup.js";
import { day, KEYS, time } from "./words.js";
const api = window.suite, LAYOUT = { side: 340, min: {}, big: null };

export function Home({ suite, status, found }) {
  const { settings, tell } = suite, { layout, lay, minimize, expand } = useLayout(LAYOUT), [q, setQ] = useState(""), [list, setList] = useState(null), [open, setOpen] = useState(null), query = useRef("");
  const refresh = () => api.history(query.current).then(setList, tell), show = async (id) => setOpen(id ? await api.entry(id) : null);
  useEffect(() => { refresh(); return api.onEntry(refresh); }, []);
  useEffect(() => { query.current = q; const t = setTimeout(refresh, 120); return () => clearTimeout(t); }, [q]);
  // A dropped file brings History into view, and its text opens when it is ready, unless something else is being read or tried by then.
  const now = useRef({}); now.current = { open, phase: status.phase };
  useEffect(() => {
    if (!found) return; if (found.dropped) { lay({ min: { ...layout.min, side: false }, big: null }); setOpen(null); return; }
    const { open: other, phase } = now.current; setQ("");
    if (other || phase !== "idle") suite.setNote(`“${found.name}” is written down. It is at the top of History.`);
    else show(found.id).then(() => setTimeout(() => document.querySelector(".lists li.on")?.scrollIntoView({ block: "nearest" }), 200), tell);
  }, [found?.n]);
  const remove = async (id) => { await api.deleteEntry(id).catch(tell); if (open?.id === id) setOpen(null); refresh(); };
  const big = layout.big === "read", hide = layout.min.side || big; let last = "";
  return html`<${Ready} settings=${settings} status=${status} />
    <main style=${{ "--side": `${layout.side}px` }}>
      ${hide ? html`<${Rail} icon="list" label="History" open=${() => minimize("side", false)} />` : html`<section class="panel side" aria-label="History"><${PanelHead} title="History" minimize=${() => minimize("side", true)} />
        <div class="find"><${Icon} name="search" /><input type="search" aria-label="Search history" placeholder="Search what you said" value=${q} onInput=${(e) => setQ(e.target.value)} /></div>
        <${DropSpot} tell=${tell} />
        <div class="lists"><${Jobs} jobs=${status.files} open=${open?.id} show=${show} tell=${tell} />${list?.map((e) => { const d = day(e.when), head = d !== last; last = d; return html`${head && html`<h2>${d}</h2>`}<ul><li class=${`long ${open?.id === e.id ? "on" : ""}`}><button class="pick" onClick=${() => show(e.id)}><span>${e.text}</span><small>${time(e.when)}${e.file ? `, from ${e.file}` : html`${e.app && `, ${e.app}`}${e.went === "inserted" ? "" : e.went === "copied" ? ", copied" : ", not typed"}`}</small></button><${IconButton} name="trash" label="Delete" onClick=${() => remove(e.id)} /></li></ul>`; })}
          ${list && !list.length && html`<p class="soft pad">${q ? `Nothing matches “${q}”.` : settings.keep ? `What you dictate, and the text of files you drop here, is kept on this ${PC} only.` : "History is turned off, so nothing is kept."}</p>`}</div></section>
        <${Divider} vertical label="History width" value=${layout.side} min=${240} max=${() => Math.max(260, innerWidth - 460)} set=${(side) => lay({ side })} reset=${() => lay({ side: LAYOUT.side })} />`}
      <section class="panel read" aria-label="Text"><${PanelHead} title=${open ? (open.what === "command" ? "Changed text" : open.what === "file" ? "From an audio file" : "Dictation") : "Try it"} name="Text" big=${big} expand=${() => expand("read")} />
        ${open ? html`<${Entry} e=${open} wide=${big} remove=${() => remove(open.id)} tell=${tell} close=${() => setOpen(null)} />` : html`<${Practice} settings=${settings} status=${status} />`}</section>
    </main>`;
}
function Ready({ settings, status }) {
  const key = KEYS[settings.dictateKey], n = status.claudeToday;
  return html`<div class="ready"><div>${status.download && !status.loaded ? html`<h1>Getting the speech model</h1><${Progress} status=${status} />` : status.loading ? html`<h1>Loading the speech model</h1><p class="soft">This takes a few seconds after the app opens.</p>` : !status.loaded ? html`<h1>Not ready</h1><p class="error">${status.trouble || "The speech model isn't loaded. Check it in Settings."}</p>`
    : html`<h1>Hold ${key} and speak</h1><p class="soft">Let go and the text appears where your cursor is. <b>For a longer recording, press it twice quickly.</b> You can let go and talk for up to 30 minutes, then press it once to finish, or press ${WIN ? "Enter" : "Return"} to finish and send. Escape cancels.${settings.cleanup === "claude" && settings.commandKey !== "none" ? ` To change text, select it, hold ${KEYS[settings.commandKey]} and say how.` : ""}</p>`}</div>
    <p class="count">${settings.cleanup === "claude" ? html`<b>Claude used ${n} ${n === 1 ? "time" : "times"} today</b><span class="soft">${status.resting ? `${status.resting.why}. Trying again at ${time(status.resting.until)}.` : "For tidying text. It never gets sound"}</span>` : html`<b>Working on this ${PC} only</b><span class="soft">Claude is off, and nothing is sent anywhere</span>`}</p></div>`;
}
function Entry({ e, wide, remove, tell, close }) {
  const [copied, setCopied] = useState(""), copy = (k, s) => api.copy(s).then(() => { setCopied(k); setTimeout(() => setCopied(""), 1500); }, tell);
  useEffect(() => setCopied(""), [e.id]);
  const went = { inserted: e.app ? `Typed into ${e.app}` : "Typed", copied: "Copied to the clipboard", kept: "Not typed" }[e.went], how = e.by === "claude" ? "with Claude" : `on this ${PC}`;
  const file = e.what === "file", long = e.seconds >= 60 ? `${Math.floor(e.seconds / 60)} min ${Math.round(e.seconds % 60)} sec` : `${Math.round(e.seconds)} seconds`;
  return html`<div class=${`entry ${wide ? "wide" : ""}`}>${file && html`<p class="soft from">From <b>${e.file}</b>, ${long} long</p>`}${e.damaged && html`<p class="error from">This file broke off before its end, so the text may stop early.</p>`}<p class="finished">${e.text}</p>
    <div class="row"><button class="button main" onClick=${() => copy("text", e.text)}>${copied === "text" ? "Copied" : "Copy"}</button>${e.audio && html`<button class="button" onClick=${() => api.showAudio(e.id)}>Show recording in ${WIN ? "File Explorer" : "Finder"}</button>`}<button class="button" onClick=${remove}>Delete</button><button class="button" onClick=${close}>Close</button></div>
    <h2>${e.what === "command" ? "What you asked for" : "What was heard"}</h2><p class="heard">${e.raw}</p><button class="link" onClick=${() => copy("raw", e.raw)}>${copied === "raw" ? "Copied" : "Copy this version"}</button>
    <p class="soft about">${file ? html`Written down on ${new Date(e.when).toLocaleDateString([], { month: "long", day: "numeric" })} at ${time(e.when)}. It was cleaned up ${how}, and took ${e.tookMs < 90_000 ? `${Math.max(2, Math.ceil(e.tookMs / 1000))} seconds` : `${Math.round(e.tookMs / 60_000)} minutes`} in all.` : html`${went} on ${new Date(e.when).toLocaleDateString([], { month: "long", day: "numeric" })} at ${time(e.when)}. You spoke for ${e.seconds} seconds, and the text was ${e.what === "command" ? "changed" : "cleaned up"} ${how} ${(e.tookMs / 1000).toFixed(1)} seconds after you finished.`}${e.note ? ` ${e.note}, so ${e.by === "claude" ? `those were tidied on this ${PC} instead` : `this is the version made on this ${PC}`}.` : ""}</p></div>`;
}
