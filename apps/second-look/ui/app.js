import { html, render, useEffect, useRef, useState } from "./shell/preact.js";
import { AppBar, Divider, PanelHead, Rail, Toast, useLayout, useSuite } from "./shell/kit.js";
import { WIN } from "./shell/os.js";
import { ClaudeNotice, Shell } from "./shell/shell.js";
import { Chat } from "./chat.js";
import { attach, Composer } from "./composer.js";
import { keys, Sidebar } from "./sidebar.js";

const api = window.suite, LAYOUT = { side: 262, min: {}, big: null }, BLANK = { text: "", files: [], research: true };

function App() {
  const suite = useSuite(), { settings, claude, tell, setNote } = suite, { layout, lay, minimize, expand } = useLayout(LAYOUT);
  const [threads, setThreads] = useState([]), [thread, setThread] = useState(null), [drafts, setDrafts] = useState({}), [drop, setDrop] = useState(false);
  const openId = useRef(null), box = useRef(), searchBox = useRef(), latest = useRef(), busySeen = useRef(new Set());
  const key = thread?.id ?? "new", draft = drafts[key] ?? BLANK, setDraft = (f) => setDrafts((all) => ({ ...all, [key]: f(all[key] ?? BLANK) }));
  const refresh = () => api.threads().then(setThreads);
  useEffect(() => {
    refresh();
    return api.onThread((t) => {
      if (t.id === openId.current) setThread(t);
      // The list changes only when an answer starts or ends, not with every word.
      if (busySeen.current.has(t.id) !== t.busy) { t.busy ? busySeen.current.add(t.id) : busySeen.current.delete(t.id); refresh(); }
      if (!t.busy && t.items.at(-1)?.errorKind === "signed-out") suite.checkClaude();
    });
  }, []);
  const show = (t) => { openId.current = t?.id ?? null; setThread(t); setNote(""); };
  const focus = () => requestAnimationFrame(() => box.current?.focus());
  const newChat = () => { show(null); focus(); };
  const open = async (id) => { const t = await api.thread(id); if (!t) return refresh(); show(t); focus(); };
  const attempt = (f) => async (...a) => { try { return await f(...a); } catch (e) { tell(e); } };
  const send = attempt(async () => {
    const sent = draft, from = key; setDrafts((all) => ({ ...all, [from]: BLANK }));
    try { const t = await api.ask(thread?.id ?? null, sent.text, { research: sent.research, files: sent.files.map((f) => f.id) }); if ((openId.current ?? "new") === from) show(t); refresh(); }
    catch (e) { setDrafts((all) => ({ ...all, [from]: sent })); throw e; }
  });
  const resend = attempt(async (text) => { setThread(await api.resend(thread.id, text)); refresh(); });
  const deepen = attempt(async (when) => { setThread(await api.deepen(thread.id, when)); });
  const rename = attempt(async (id, title) => { await api.renameThread(id, title); refresh(); });
  const remove = attempt(async (id) => { await api.deleteThread(id); if (id === openId.current) newChat(); refresh(); });
  const stop = () => thread && api.stop(thread.id);
  const search = () => { if (layout.min.side || layout.big) lay({ min: { ...layout.min, side: false }, big: null }); const go = () => { searchBox.current?.focus(); searchBox.current?.select(); return !!searchBox.current; }; if (!go()) setTimeout(go, 30); };

  latest.current = { newChat, search, stop, busy: thread?.busy };
  useEffect(() => {
    const press = (e) => {
      const now = latest.current, mod = WIN ? e.ctrlKey : e.metaKey, k = e.key.toLowerCase();
      if (document.querySelector("dialog[open]")) return;
      if (mod && !e.shiftKey && !e.altKey && k === "n") { e.preventDefault(); now.newChat(); }
      else if (mod && !e.shiftKey && !e.altKey && (k === "k" || k === "f")) { e.preventDefault(); now.search(); }
      else if (e.key === "Escape" && now.busy) now.stop();
    };
    addEventListener("keydown", press); focus();
    return () => removeEventListener("keydown", press);
  }, []);
  const blocked = claude?.state === "not-installed" || claude?.state === "signed-out", wide = layout.big === "chat", title = thread?.title ?? "New chat";
  const hasFiles = (e) => [...(e.dataTransfer?.types ?? [])].includes("Files");

  return html`<div class="app"><${AppBar} name="Halfpenny Second Look" suite=${suite} />
    <${ClaudeNotice} claude=${claude} update=${suite.setClaude} />
    <main style=${{ "--side": `${layout.side}px` }}>
      ${!wide && (layout.min.side ? html`<${Rail} icon="list" label="Chats" open=${() => minimize("side", false)} />` : html`<div class="panel side"><${PanelHead} title="Chats" minimize=${() => minimize("side", true)} /><${Sidebar} ...${{ threads, open, rename, remove, newChat, searchBox }} current=${thread?.id} /></div>
        <${Divider} vertical label="Chats width" value=${layout.side} min=${200} max=${() => Math.min(440, innerWidth - 480)} set=${(side) => lay({ side })} reset=${() => lay({ side: LAYOUT.side })} />`)}
      <section class=${`stage ${wide ? "wide" : ""} ${drop ? "drop" : ""}`} aria-label="Chat" onDragOver=${(e) => { if (hasFiles(e)) { e.preventDefault(); setDrop(true); } }} onDragLeave=${(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setDrop(false); }} onDrop=${(e) => { if (hasFiles(e)) { e.preventDefault(); setDrop(false); attach([...e.dataTransfer.files], draft, setDraft, tell); } }}>
        <${PanelHead} title=${title} name="chat" big=${wide} expand=${() => expand("chat")} />
        <${Chat} thread=${thread} resend=${resend} deepen=${deepen} suggest=${(text) => { setDraft((d) => ({ ...d, text })); focus(); }}><${Composer} ...${{ draft, setDraft, send, stop, blocked, tell, box }} busy=${!!thread?.busy} follow=${!!thread} level=${settings?.thinking ?? "medium"} setLevel=${(thinking) => { suite.setSettings({ ...settings, thinking }); suite.save({ thinking }); }} /><//>
      </section>
    </main>
    <${Toast} suite=${suite} />
    <${Shell} tab=${suite.sheet} setTab=${suite.setSheet} settings=${settings} change=${suite.save} claude=${claude} usage=${suite.usage}>
      <div class="field"><span>Keyboard<small>${`${keys("N")} starts a new chat. ${keys("K")} searches your chats. Escape stops an answer. ${WIN ? "Enter" : "Return"} sends your question, and Shift with ${WIN ? "Enter" : "Return"} starts a new line.`}</small></span></div>
      <div class="field"><span>Your chats<small>They are stored only on this computer. Questions and attached files go to Claude through your own plan, and web searches go out through Claude.</small></span></div>
    <//></div>`;
}
render(html`<${App} />`, document.getElementById("app"));
