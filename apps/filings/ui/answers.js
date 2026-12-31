// The written side: both answers, the parts of the report they rest on, follow-ups, and the box for asking more.
import { html } from "./shell/preact.js";
import { Answer, Conversation } from "./shell/conversation.js";
const HEAD = { first: "First answer", more: "In more detail" }, WAIT = { first: "Reading the passage", more: "Waiting for the first answer", reply: "Looking through the report" }, LINK = "https://filing.invalid/";

/** Quotes in an answer are links to their place in the report. Clicking one goes there instead of to a web page. */
function follow(e, item, go) {
  const a = e.target.closest?.("a"); if (!a?.href.startsWith(LINK)) return; e.preventDefault();
  const [side, block, n] = a.href.slice(LINK.length).split("/"); go(side, Number(block), item.cites?.[Number(n)]?.quote ?? a.textContent);
}
const label = (e) => { const a = e.target.closest?.("a"); if (a?.href.startsWith(LINK)) a.title = "Show these words in the report"; };
const ASKS = ["Pull up an interesting company’s annual report, highlight the parts worth reading, and break it down for me.", "Highlight what Apple’s latest annual report says for and against it as an investment.", "What is the difference between profit and cash flow?"];
export function Answers({ thread, chat, ask, retry, stop, wide, go, goMark, contact, reopen }) {
  const about = thread?.about, first = thread?.items.find((i) => i.phase === "first"), two = thread?.items.some((i) => i.phase === "more");
  return html`<${Conversation} ...${{ thread, ask, stop, wide }} canAsk=${!!thread || chat} placeholder=${thread ? "Ask a follow-up question" : "Ask something, or say what to open"}
    head=${thread && html`<h1>${about ? { passage: about.where, report: "A question about the whole report", changes: `Changes in ${about.where}` }[about.kind] : thread.title}</h1>
      ${about && html`<p class="soft">${about.company}, ${about.title[0].toLowerCase() + about.title.slice(1)}</p>`}
      ${about?.text && html`<button class="passage" title="Show this passage in the report" onClick=${reopen}>${about.text.length > 260 ? `${about.text.slice(0, 260)}…` : about.text}</button>`}`}
    empty=${chat ? html`<h1>Ask a question, or say what you want to see</h1><p class="soft">Claude can use the app for you. It can open a company’s report, highlight the passages that matter, compare them with the year before and explain them. You can also ask about an idea, the news, or how this app works.</p><p class="soft">For example:</p><ul class="asks">${ASKS.map((q) => html`<li><button class="link" onClick=${() => ask(q)}>${q}</button></li>`)}</ul>`
      : html`<h1>Highlight something you want explained</h1><p>Select a sentence, a paragraph or part of a table in the report. Then choose “Explain this passage”, or type a question about it. You can also ask for things to be done, such as “highlight what could go wrong”.</p><p>A first answer appears within about 20 seconds, and a fuller one follows below it. Quotes in the answers take you to their place in the report.</p>`}
    answer=${(i, n) => i.phase === "more" && !i.text && i.status === "stopped" && first?.status !== "done" ? null : html`<div onClick=${(e) => follow(e, i, go)} onAuxClick=${(e) => follow(e, i, go)} onMouseOver=${label}><${Answer} item=${i} heading=${i.phase === "first" && !two ? null : HEAD[i.phase]} waiting=${i.phase === "more" && first?.status !== "working" ? "Reading more of the report" : i.phase === "first" && about?.kind === "changes" ? "Reading the changes" : i.phase === "first" && about?.kind === "report" ? "Reading the parts that bear on this" : WAIT[i.phase]}>
      ${i.marks?.length > 0 && i.text && html`<div class="marks"><p class="soft">Highlighted in the report:</p><ol>${i.marks.map((m, k) => html`<li><button class="link" title="Show this passage in the report" onClick=${() => goMark(i, k)}>${m.why || m.text?.slice(0, 90) || "A passage"}</button></li>`)}</ol></div>`}
      ${i.needs === "contact" && i.status !== "working" && html`<button class="button retry" onClick=${contact}>Add a contact email</button>`}
      ${i.status !== "working" && i.read?.length > 0 && i.phase !== "first" && html`<p class="read-parts">Parts read: ${i.read.map((r, k) => html`${k ? "; " : ""}<button class="link" onClick=${() => go(r.side, r.block)}>${r.title}</button>`)}</p>`}
      ${(i.status === "error" || i.status === "stopped") && !thread.busy && html`<button class="button retry" onClick=${() => retry(n)}>Try again</button>`}<//></div>`} />`;
}
