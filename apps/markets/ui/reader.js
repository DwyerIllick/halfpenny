// The written side: the question, both answers, follow-ups, and the box for asking more.
import { html } from "./shell/preact.js";
import { Answer, Conversation } from "./shell/conversation.js";
const VERDICT = { strong: "Well supported by the evidence", likely: "Likely, but not proven", weak: "Possible, with weak evidence", none: "No clear cause found" };
const HEAD = { quick: "First answer", deep: "Full investigation", again: "Second investigation, with a different approach" };
const WAIT = { quick: "Looking for a likely cause", deep: "Starting the investigation", again: "Starting again" };
export const latestFindings = (t) => t?.items.findLast((i) => i.findings)?.findings ?? null;

export function Reader({ thread, chat, ask, stop, wide, again, charted }) {
  const lost = thread?.items.findIndex((i) => i.gone) ?? -1, findings = latestFindings(thread);
  return html`<${Conversation} ...${{ thread, ask, stop, wide, again, charted }} canAsk=${!!thread || chat} placeholder=${thread ? "Ask a follow-up question" : "Why does gold rise in a crisis?"}
    head=${thread && html`<h1>${thread.title}</h1>${findings && html`<p class="soft">${VERDICT[findings.verdict]}</p>`}`}
    empty=${chat ? html`<h1>Ask a general question</h1><p class="soft">Ask about anything: an idea or an event, something in the news, or how this app works. Claude can also use the app for you: “show me when gold rose the most since 2020, and tell me why”. You don't need to highlight anything first.</p>`
      : html`<h1>Find a move worth explaining</h1><p>Drag across any part of the chart. Then choose “Explain this move”, or type a question about it. A first answer appears within about 20 seconds, and a full investigation follows below it.</p>`}
    answer=${(i, k) => i.gone ? k === lost && html`<section class="answer gone"><p class="soft">This answer used prices that their source doesn't allow storing, so the app deleted it when it closed. Your question and the dates are still here.</p>${thread.move && charted && html`<button class="button" disabled=${thread.busy} onClick=${() => again(thread.id)}>Explain this move again</button>`}</section>` : html`<${Answer} item=${i} heading=${HEAD[i.phase]} waiting=${WAIT[i.phase]} steps=${i.phase !== "quick"} />`} />`;
}
