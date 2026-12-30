// Written answers, follow-up questions and past conversations, shared by the apps.
import { html, useEffect, useMemo, useRef, useState } from "./preact.js";
import { Icon, IconButton } from "./icons.js";
import { Markdown } from "./markdown.js";

/** Minutes and seconds since work began, so a long silence doesn't look like a frozen app. */
function Clock({ since }) {
  const [now, setNow] = useState(Date.now()); useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const s = Math.max(0, Math.round((now - since) / 1000)); return s < 5 ? "" : html`<small class="clock" aria-hidden="true">${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}</small>`;
}
/** What Claude is doing before it starts to write. */
export function Working({ item, waiting }) {
  const n = item.activity.length;
  return html`<div class="working" role="status"><span class="pulse"></span><span>${item.activity.at(-1) ?? (waiting ?? "Thinking")}${item.since && html`<${Clock} since=${item.since} />`}</span>${n > 1 && html`<details><summary>${n} steps so far</summary><ol>${item.activity.map((a) => html`<li>${a}</li>`)}</ol></details>`}</div>`;
}
/** One answer. `heading` is optional, `waiting` is shown until the first step or words arrive. */
export function Answer({ item, heading, waiting, steps = true, children }) {
  // Drawing a long answer takes time, so it is done again only when its words change.
  const words = useMemo(() => item.text && html`<${Markdown} text=${item.text} />`, [item.text]);
  return html`<section class="answer">${heading && html`<h2>${heading}</h2>`}
    ${words}
    ${item.status === "working" && !item.text && html`<${Working} item=${item} waiting=${waiting} />`}
    ${item.status === "stopped" && html`<p class="soft">Stopped before it finished.</p>`}
    ${item.status === "error" && html`<p class="error">${item.error}</p>`}
    ${item.status === "done" && item.activity.length > 0 && steps && html`<details class="steps"><summary>How this was researched, ${item.activity.length} ${item.activity.length === 1 ? "step" : "steps"}</summary><ol>${item.activity.map((a) => html`<li>${a}</li>`)}</ol></details>`}
    ${children}</section>`;
}
/**
 * A scrolling page of questions and answers with the box for asking more. `answer(item, index)` draws one answer.
 * `head` goes above the conversation and `empty` replaces it when there is none. Pass canAsk={false} to hide the box.
 */
export function Conversation({ thread, head, empty, answer, ask, stop, wide, canAsk = !!thread, label = thread ? "Ask a follow-up question" : "Your question", placeholder = label, button = "Ask", children }) {
  const [q, setQ] = useState(""), scroll = useRef(), count = thread?.items.length ?? 0;
  useEffect(() => { if (scroll.current) scroll.current.scrollTop = 0; setQ(""); }, [thread?.id]);
  // Bring a new question to the top, so its answer has the space below it.
  useEffect(() => { const last = thread?.items.at(-1); if (count > 2 && last?.type === "answer" && last.status === "working") [...scroll.current.querySelectorAll(".question")].at(-1)?.scrollIntoView({ block: "start" }); }, [count]);
  const submit = (e) => { e.preventDefault(); if (q.trim() && !thread?.busy) { const box = e.target.closest("form").querySelector("textarea"); ask(q.trim()); setQ(""); box.style.height = ""; } };
  return html`<div class="reader ${wide ? "wide" : ""}"><div class="reader-scroll" ref=${scroll} tabindex="0"><div class="page">
      ${thread ? html`${head}${thread.items.map((i, k) => (i.type === "question" ? html`<div class="question turn" key=${k}>${i.text}</div>` : html`<div class="turn" key=${k}>${answer ? answer(i, k) : html`<${Answer} item=${i} />`}</div>`))}` : empty}
    </div></div>
    ${canAsk && html`<form class="follow" onSubmit=${submit}><textarea rows="1" aria-label=${label} placeholder=${placeholder} value=${q} onInput=${(e) => { setQ(e.target.value); e.target.style.height = "auto"; e.target.style.height = `${Math.min(160, e.target.scrollHeight + 2)}px`; }} onKeyDown=${(e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) submit(e); }}></textarea>${children}
      ${thread?.busy ? html`<button type="button" class="button" disabled=${!!thread.stopping} onClick=${stop}><${Icon} name="stop" />${thread.stopping ? "Stopping…" : "Stop"}</button>` : html`<button class="button main" disabled=${!q.trim()}>${button}</button>`}</form>`}
  </div>`;
}
/** Past conversations for a side panel. Put it inside an element with class "lists". */
export const ThreadList = ({ title = "Your questions", threads, current, open, remove, empty }) => html`<h2>${title}</h2><ul>${threads.map((t) => html`<li key=${t.id} class=${current === t.id ? "on" : ""}><button class="pick" onClick=${() => open(t.id)} title=${t.busy ? `${t.title} (still working)` : t.title}><span>${t.busy && html`<i class="pulse" title="Still working"></i>`}${t.title}</span></button><${IconButton} name="trash" label=${`Delete ${t.title}`} onClick=${() => remove(t.id)} /></li>`)}</ul>${!threads.length && html`<p class="soft pad">${empty}</p>`}`;
