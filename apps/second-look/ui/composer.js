// The question box, with attached files, the thinking level and the research switch.
import { html, useEffect, useRef, useState } from "./shell/preact.js";
import { Icon, IconButton } from "./shell/icons.js";
import { problem } from "./shell/shell.js";
import { Mark } from "./icons.js";
const api = window.suite;
const ACCEPT = ".pdf,.txt,.md,.markdown,.csv,.tsv,.json,.xml,.html,.css,.js,.ts,.tsx,.jsx,.py,.rb,.go,.rs,.java,.c,.h,.cpp,.cs,.swift,.kt,.sh,.sql,.yaml,.yml,.toml,.ini,.log,.tex,.srt,.vtt,text/*,application/pdf";
export const size = (f) => (f.pages ? `${f.pages} ${f.pages === 1 ? "page" : "pages"}` : `${Math.max(1, Math.round(f.chars / 5.7)).toLocaleString()} words or so`) + (f.cut ? ", first part only" : "");
export const Files = ({ files, remove }) => html`<ul class="files">${files.map((f) => html`<li key=${f.id}><${Mark} name="file" size=${16} /><span>${f.name}<small>${size(f)}</small></span>${remove && html`<${IconButton} name="close" label=${`Remove ${f.name}`} onClick=${() => remove(f.id)} />`}</li>`)}</ul>`;

/** Reads files through the app. `draft` is { text, files, research }, kept separately for each chat. */
export async function attach(list, draft, setDraft, tell) {
  for (const f of list) {
    try {
      if (f.size > 20 * 1024 * 1024) throw new Error(`${f.name} is larger than 20 MB, which is too large to attach.`);
      const got = await api.attach(f.name, new Uint8Array(await f.arrayBuffer()));
      setDraft((d) => { if (d.files.length >= 5) { tell("Up to five files can go with one question."); return d; } return { ...d, files: [...d.files, got] }; });
    } catch (e) { tell(problem(e)); }
  }
}
export function Composer({ draft, setDraft, send, stop, busy, level, setLevel, blocked, tell, follow, box }) {
  const pick = useRef(), [reading, setReading] = useState(0);
  useEffect(() => { const e = box.current; e.style.height = "auto"; e.style.height = `${Math.min(innerHeight * 0.36, e.scrollHeight)}px`; }, [draft.text]);
  const add = async (list) => { setReading((n) => n + 1); try { await attach([...list], draft, setDraft, tell); } finally { setReading((n) => n - 1); } };
  const can = draft.text.trim() && !busy && !blocked && !reading, go = (e) => { e?.preventDefault(); if (can) send(); };
  return html`<form class="composer" onSubmit=${go}>
    ${draft.files.length > 0 && html`<${Files} files=${draft.files} remove=${(id) => setDraft((d) => ({ ...d, files: d.files.filter((f) => f.id !== id) }))} />`}
    <textarea ref=${box} rows="1" aria-label="Your question" placeholder=${follow ? "Ask a follow-up question" : "Ask anything"} value=${draft.text} onInput=${(e) => { const text = e.target.value; setDraft((d) => ({ ...d, text })); }}
      onKeyDown=${(e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); go(); } }} onPaste=${(e) => { const f = [...e.clipboardData.files]; if (f.length && !e.clipboardData.getData("text/plain")) { e.preventDefault(); add(f); } }}></textarea>
    <div class="tools"><button type="button" class="tool" title="Attach text files or PDFs" onClick=${() => pick.current.click()}><${Mark} name="attach" />${reading ? "Reading…" : "Attach"}</button><input type="file" hidden multiple accept=${ACCEPT} ref=${pick} onChange=${(e) => { add(e.target.files); e.target.value = ""; }} />
      <label class="tool switch" title="Turn this off to get only the quick answer to your next question. It turns back on afterwards."><input type="checkbox" role="switch" checked=${draft.research} onChange=${(e) => { const research = e.target.checked; setDraft((d) => ({ ...d, research })); }} /><span>${draft.research ? "Research on" : "Research off for this question"}</span></label>
      ${draft.research && html`<label class="tool level"><span>Thinking</span><select aria-label="Thinking for the second answer" title="How hard Claude works on the second answer. More takes longer and uses more of your plan." value=${level} onChange=${(e) => setLevel(e.target.value)}><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option></select></label>`}
      ${busy ? html`<button type="button" class="button go" title="Stop (Esc)" onClick=${stop}><${Icon} name="stop" />Stop</button>` : html`<button class="button main go" disabled=${!can}>Send</button>`}</div>
  </form>`;
}
