// The written side: first answer, fuller answer, follow-up questions. Citations open the study they point to.
import { html } from "./shell/preact.js";
import { Answer, Conversation } from "./shell/conversation.js";
import { shortName } from "./format.js";
const HEAD = { quick: "First answer, from the abstracts alone", deep: "Fuller answer, after closer reading" };
const LEVEL = { strong: "The evidence is strong.", moderate: "The evidence is moderate.", limited: "The evidence is limited.", "very limited": "The evidence is very limited." };
/** Turns [P3] into a link that shows "Rawson 2011". The part after # says which paper it is. */
const cited = (text, papers) => text.replace(/\]\[P/g, "] [P").replace(/\[(P\d+)\]/g, (_, id) => { const p = papers.find((x) => x.id === id); return p ? `[${shortName(p).replace(/[[\]*_`]/g, "")}](${(p.url || "https://doi.org/").replace(/#.*$/, "").replace(/[()\s]/g, encodeURIComponent)}#${id})` : ""; });
const click = (open) => (e) => { const id = e.target.closest?.("a")?.getAttribute("href")?.match(/#(P\d+)$/)?.[1]; if (id && !e.metaKey) { e.preventDefault(); e.stopPropagation(); open(id); } };
export function Written({ thread, ask, stop, wide, open, ready, finish }) {
  const s = thread.strength, first = thread.items[0]?.text;
  return html`<div class="written" onClickCapture=${click(open)}><${Conversation} ...${{ thread, ask, stop, wide }} canAsk=${ready || thread.busy} label="Ask a follow-up question"
    head=${html`${s && html`<div class="verdict"><h1>${s.summary}</h1><p class="soft">${LEVEL[s.level]} The reasons are in the fuller answer.</p></div>`}${!first && html`<h1>${thread.title}</h1>`}`}
    answer=${(i) => html`<${Answer} item=${{ ...i, text: cited(i.text, thread.papers) }} heading=${HEAD[i.phase]} waiting="Waiting for the first answer">${i.phase === "deep" && ["error", "stopped"].includes(i.status) && !thread.busy && ready && html`<p><button class="button" onClick=${finish}>Finish this answer</button></p>`}<//>`} /></div>`;
}
