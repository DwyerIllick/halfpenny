// The written side: first answer, fuller answer, follow-up questions. Citations open the study they point to.
import { html } from "./shell/preact.js";
import { Answer, Conversation } from "./shell/conversation.js";
const HEAD = { quick: "First answer, from the abstracts alone", deep: "Fuller answer, after closer reading" }, FROM_SAVED = "Answer from your saved studies";
const LEVEL = { strong: "The evidence is strong.", moderate: "The evidence is moderate.", limited: "The evidence is limited.", "very limited": "The evidence is very limited." };
/** Turns [P3] into a link that shows "Rawson 2011". The part after # says which paper it is. */
const cited = (text, { papers, names }) => text.replace(/\]\[P/g, "] [P").replace(/\[(P\d+)\]/g, (_, id) => { const p = papers.find((x) => x.id === id); return p ? `[${(names?.[id] ?? id).replace(/[[\]*_`]/g, "")}](${(p.url || "https://doi.org/").replace(/#.*$/, "").replace(/[()\s]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}#${id})` : ""; });
const click = (open) => (e) => { const id = e.target.closest?.("a")?.getAttribute("href")?.match(/#(P\d+)$/)?.[1]; if (id && !e.metaKey) { e.preventDefault(); e.stopPropagation(); open(id); } };
export function Written({ thread, ask, stop, wide, open, ready, finish, rewrite }) {
  const s = thread.strength, first = thread.items[0]?.text;
  // Studies that were added, hidden or withdrawn after the fuller answer was written.
  const wrote = thread.wrote && new Set(thread.wrote), added = wrote ? thread.papers.filter((p) => p.state === "done" && !p.hidden && !wrote.has(p.id)).length : 0, gone = wrote ? thread.papers.filter((p) => p.hidden && wrote.has(p.id)).length : 0;
  const changed = [added && `${added === 1 ? "one study was" : `${added} studies were`} added`, gone && `${gone === 1 ? "one was" : `${gone} were`} hidden`].filter(Boolean).join(" and ");
  return html`<div class="written" onClickCapture=${click(open)}><${Conversation} ...${{ thread, ask, stop, wide }} canAsk=${ready || thread.busy} label="Ask a follow-up question"
    head=${html`${s && html`<div class="verdict"><h1>${s.summary}</h1><p class="soft">${LEVEL[s.level]} The reasons are in the fuller answer.</p>${changed && !thread.busy && html`<p class="soft">Since it was written, ${changed}. <button class="link" disabled=${!ready} onClick=${rewrite}>Write it again</button></p>`}</div>`}${!first && html`<h1>${thread.title}</h1>`}`}
    answer=${(i) => html`<${Answer} item=${{ ...i, text: cited(i.text, thread) }} heading=${i.phase === "deep" && thread.saved ? FROM_SAVED : HEAD[i.phase]} waiting="Waiting for the first answer">${i.phase === "deep" && ["error", "stopped"].includes(i.status) && !thread.busy && ready && html`<p><button class="button" onClick=${finish}>Finish this answer</button></p>`}<//>`} /></div>`;
}
