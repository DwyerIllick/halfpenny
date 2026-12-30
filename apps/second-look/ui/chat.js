// One conversation: each question with its first answer and, below it, the second.
import { html, useEffect, useRef, useState } from "./shell/preact.js";
import { Working } from "./shell/conversation.js";
import { Files } from "./composer.js";
import { Markdown, useCopied } from "./markdown.js";

const site = (u) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return u; } };
const Copy = ({ text, label = "Copy" }) => { const [done, copy] = useCopied(); return html`<button class="act" onClick=${() => copy(text)}>${done ? "Copied" : label}</button>`; };

function QuestionText({ q, last, busy, resend }) {
  const [text, setText] = useState(null), long = q.text.length > 900 || q.text.split("\n").length > 14, [all, setAll] = useState(false);
  const save = () => { if (text.trim()) { resend(text.trim()); setText(null); } };
  if (text !== null) return html`<form class="editing" onSubmit=${(e) => { e.preventDefault(); save(); }}><textarea aria-label="Edit your question" value=${text} rows=${Math.min(12, text.split("\n").length + 1)} ref=${(x) => { if (x && !x.dataset.ready) { x.dataset.ready = 1; x.focus(); x.setSelectionRange(x.value.length, x.value.length); } }} onInput=${(e) => setText(e.target.value)} onKeyDown=${(e) => { if (e.key === "Escape") { e.stopPropagation(); setText(null); } if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); save(); } }}></textarea>
    <div><span class="soft">Sending this replaces the answers below.</span><button type="button" class="button" onClick=${() => setText(null)}>Cancel</button><button class="button main" disabled=${!text.trim()}>Send again</button></div></form>`;
  return html`<div class="asked"><div class="question">${q.files?.length > 0 && html`<${Files} files=${q.files} />`}<div class=${long && !all ? "clip" : ""}>${q.text}</div>${long && html`<button class="link" onClick=${() => setAll(!all)}>${all ? "Show less" : "Show all of it"}</button>`}</div>
    ${last && html`<div class="acts"><button class="act" disabled=${busy} onClick=${() => setText(q.text)}>Edit</button></div>`}</div>`;
}
const Steps = ({ list }) => html`<details class="steps"><summary>How this was researched, ${list.length} ${list.length === 1 ? "step" : "steps"}</summary><ol>${list.map((a) => html`<li>${a}</li>`)}</ol></details>`;
const Trouble = ({ a, again, busy }) => (a.status === "error" || a.status === "stopped") && html`<p class=${a.status === "error" ? "trouble error" : "trouble soft"} role=${a.status === "error" ? "alert" : null}>${a.status === "error" ? a.error : "Stopped before it finished."} ${!busy && html`<button class="link" onClick=${again}>Try again</button>`}</p>`;

function First({ a, second, again, deeper, busy }) {
  return html`<section class="answer first" aria-label="First answer">${a.text && html`<${Markdown} text=${a.text} />`}${a.status === "working" && !a.text && html`<${Working} item=${a} waiting="Thinking" />`}
    <${Trouble} ...${{ a, again, busy }} />
    ${a.status !== "working" && a.text && html`<div class="acts"><${Copy} text=${a.text} />${a.status === "done" && !second && !busy && html`<button class="act" onClick=${deeper} title="Research this on the web and add a second answer below">Look deeper</button><span class="soft">${a.skipped === "off" ? "Research was off for this question." : a.skipped === "simple" ? "This one didn't seem to need research." : ""}</span>`}</div>`}</section>`;
}
function Second({ a, deeper, busy }) {
  const looked = a.activity.length > 0;
  return html`<section class="answer second" aria-label="Second answer"><h2>A second look</h2>
    ${a.text && html`<${Markdown} text=${a.text} />`}${a.status === "working" && !a.text && html`<${Working} item=${a} waiting="Looking into it more closely" />`}
    <${Trouble} a=${a} again=${deeper} busy=${busy} />
    ${a.status !== "working" && a.text && html`<div class="acts"><${Copy} text=${a.text} /></div>`}
    ${a.status === "done" && html`
      ${a.sources?.length > 0 && html`<div class="sources"><h3>Sources</h3><ol>${a.sources.map((s) => html`<li><a href=${s.url} target="_blank" rel="noopener" title=${s.url}>${site(s.url)}</a>, <span>${s.label}${!s.opened && html`<i> (seen in search results, not opened)</i>`}</span></li>`)}</ol></div>`}
      ${!looked && html`<p class="soft aside">No web pages were used for this answer.</p>`}${looked && !a.sources?.length && html`<p class="soft aside">This answer doesn't cite any of the pages that came up.</p>`}
      ${a.removed > 0 && html`<p class="soft aside">${a.removed === 1 ? "One link was" : `${a.removed} links were`} taken out because ${a.removed === 1 ? "it didn't" : "they didn't"} match a page found during the research.</p>`}`}
    ${a.status !== "working" && looked && html`<${Steps} list=${a.activity} />`}
</section>`;
}

const EXAMPLES = ["Why is the sky dark at night if there are so many stars?", "Is it cheaper to leave the heating on low all day?", "What changed in the latest version of the iPhone?"];
export function Chat({ thread, resend, deepen, suggest, children }) {
  const scroll = useRef(), end = useRef(), [below, setBelow] = useState(false), groups = [];
  for (const i of thread?.items ?? []) { if (i.type === "question") groups.push({ q: i }); else if (groups.length) groups.at(-1)[i.phase] = i; }
  const last = groups.at(-1), busy = !!thread?.busy;
  // A new question goes to the top of the page, so its answers have the space below it. Reading is never interrupted after that.
  useEffect(() => { scroll.current?.querySelector(".group:last-child")?.scrollIntoView({ block: "start" }); }, [thread?.id, last?.q.when]);
  useEffect(() => {
    if (!end.current) return setBelow(false);
    const o = new IntersectionObserver(([e]) => setBelow(!e.isIntersecting && e.boundingClientRect.top > e.rootBounds.bottom), { root: scroll.current, rootMargin: "0px 0px 40px 0px" });
    o.observe(end.current); return () => o.disconnect();
  }, [thread?.id, last?.q.when]);
  const jump = below && html`<button class="button jump" onClick=${() => end.current.scrollIntoView({ block: "end", behavior: matchMedia("(prefers-reduced-motion:reduce)").matches ? "auto" : "smooth" })}>${last?.second && busy ? "Go to the second answer" : "Go to the end"}</button>`;
  return html`<div class="talk"><div class="talk-scroll" ref=${scroll} tabindex="0" aria-label="Conversation">${groups.length ? html`<div class="column">${groups.map((g, k) => {
    const isLast = g === last, deeper = () => deepen(g.q.when), again = () => resend(g.q.text);
    return html`<article class="group" key=${g.q.when}><${QuestionText} q=${g.q} last=${isLast} busy=${busy} resend=${resend} />
      ${g.first && html`<${First} a=${g.first} second=${g.second} busy=${busy || (!isLast && g.first.status !== "done")} ...${{ deeper, again }} />`}
      ${g.second && html`<${Second} a=${g.second} busy=${busy} deeper=${deeper} />`}${isLast && html`<div ref=${end} class="end-mark"></div>`}</article>`; })}</div>`
    : html`<div class="column empty-chat"><h1>What would you like to know?</h1><p>A quick answer comes first. If research would help, Claude then searches the web and adds a longer answer below it, with sources.</p>${suggest && html`<p>You could start with one of these:</p><ul class="examples">${EXAMPLES.map((x) => html`<li><button class="link" onClick=${() => suggest(x)}>${x}</button></li>`)}</ul>`}</div>`}</div>
    <div class="column foot">${jump}${children}</div></div>`;
}
