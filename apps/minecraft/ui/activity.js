// The right panel: chat, actions and reasoning as they happen, and a box to talk to the companion.
import { html, useLayoutEffect, useRef, useState } from "./shell/preact.js";
import { PanelHead } from "./shell/kit.js";
import { clock, plain } from "./words.js";

const api = window.suite, SHOW = [["all", "Everything"], ["chat", "Chat"], ["mind", "Reasoning"]];
const FITS = { all: () => true, chat: (e) => ["heard", "said", "app"].includes(e.kind), mind: (e) => ["thought", "did", "refused", "problem"].includes(e.kind) };

export function Activity({ log, status, name, go, big, expand, minimize }) {
  const [show, setShow] = useState("all"), [text, setText] = useState(""), box = useRef(), low = useRef(true), list = log.filter(FITS[show]), awake = status.phase === "awake";
  useLayoutEffect(() => { if (low.current && box.current) box.current.scrollTop = box.current.scrollHeight; }, [log, show]);
  const say = (e) => { e.preventDefault(); if (!text.trim()) return; low.current = true; go(() => api.tell(text))(); setText(""); };
  return html`<section class="panel feed" aria-label="Activity"><${PanelHead} title="Activity" big=${big} expand=${expand} minimize=${minimize} />
    <div class="seg" role="group" aria-label="What to show">${SHOW.map(([k, n]) => html`<button aria-pressed=${show === k} onClick=${() => { low.current = true; setShow(k); }}>${n}</button>`)}</div>
    <div class="lines" ref=${box} onScroll=${(e) => { const b = e.currentTarget; low.current = b.scrollHeight - b.scrollTop - b.clientHeight < 40; }}>
      ${list.length ? list.map((e, i) => html`<${Line} key=${`${e.at}-${i}`} e=${e} name=${name} late=${!i || e.at - list[i - 1].at > 60_000} />`) : html`<p class="soft">${awake ? "It's quiet so far. In the game, say the companion's name and what you want." : "What the companion hears, says and does shows up here."}</p>`}</div>
    <form class="follow" onSubmit=${say}><input aria-label="Tell the companion something" placeholder=${awake ? `Tell ${name} something` : "Ask how this app works"} value=${text} maxlength="256" onInput=${(e) => setText(e.target.value)} /><button class="button main" disabled=${!text.trim()}>Tell</button></form></section>`;
}
function Line({ e, name, late }) {
  const time = late && html`<time>${clock(e.at)}</time>`;
  if (e.kind === "app") return html`${time}<p class="said"><b>About this app</b> ${e.text}</p>`;
  if (e.kind === "said") return html`${time}<p class="said"><b>${name}</b> ${e.text}</p>`;
  if (e.kind === "heard") return html`${time}<p class=${`heard ${e.ignored ? "ignored" : ""}`}><b>${e.who}</b> ${e.text}${e.whisper && html`<small>Whispered</small>`}${e.ignored && html`<small>Not allowed to command it, so this was ignored</small>`}</p>`;
  return html`${time}<p class=${e.kind}>${e.kind === "did" || e.kind === "thought" ? plain(e.text).replace(/^./, (c) => c.toUpperCase()) : e.text}</p>`;
}
