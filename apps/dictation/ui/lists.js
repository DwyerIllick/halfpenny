// The dictionary and snippets pages.
import { PC } from "./shell/os.js";
import { html, useEffect, useState } from "./shell/preact.js";
import { IconButton } from "./shell/icons.js";
const api = window.suite, split = (s) => s.split(",").map((x) => x.trim()).filter(Boolean);

function useList(load, store, suite) {
  const [items, setItems] = useState(null);
  useEffect(() => { load().then(setItems, suite.tell); }, []);
  return [items, async (next) => { try { setItems(await store(next)); return true; } catch (e) { suite.tell(e); return false; } }];
}
export function Dictionary({ suite }) {
  const [items, save] = useList(api.words, api.saveWords, suite), [word, setWord] = useState(""), [heard, setHeard] = useState("");
  const add = async (e) => { e.preventDefault(); if (items.some((w) => w.word.toLowerCase() === word.trim().toLowerCase())) return suite.setNote("That word is already in your dictionary."); if (await save([{ word, heard: split(heard) }, ...items])) { setWord(""); setHeard(""); } };
  return html`<main class="page-wrap"><div class="sheet-page"><h1>Dictionary</h1><p>Add names and unusual words the way you want them written. The speech model is told to expect them.${suite.settings.cleanup === "claude" ? " They are also sent to Claude with each dictation, so it spells them your way." : ""}</p>
    <form class="add" onSubmit=${add}><label>Word or name<input value=${word} maxlength="60" onInput=${(e) => setWord(e.target.value)} /></label><label>Often misheard as (optional)<input value=${heard} placeholder="Separate several with commas" onInput=${(e) => setHeard(e.target.value)} /></label><button class="button main" disabled=${!word.trim() || !items}>Add</button></form>
    ${items?.length ? html`<ul class="rows">${items.map((w) => html`<li><span><b>${w.word}</b>${w.heard.length > 0 && html`<small>Replaces ${w.heard.join(", ")}</small>`}</span><${IconButton} name="trash" label=${`Remove ${w.word}`} onClick=${() => save(items.filter((x) => x !== w))} /></li>`)}</ul>` : items && html`<p class="soft none">No words yet. Start with the names you say most often.</p>`}</div></main>`;
}
export function Snippets({ suite }) {
  const [items, save] = useList(api.snippets, api.saveSnippets, suite), [say, setSay] = useState(""), [text, setText] = useState(""), [was, setWas] = useState(null);
  const clear = () => { setSay(""); setText(""); setWas(null); };
  const add = async (e) => { e.preventDefault(); const rest = items.filter((x) => x.say !== was); if (rest.some((x) => x.say.toLowerCase() === say.trim().toLowerCase())) return suite.setNote("You already have a snippet with that phrase."); if (await save([{ say, text }, ...rest])) clear(); };
  return html`<main class="page-wrap"><div class="sheet-page"><h1>Snippets</h1><p>Say a short phrase and the saved text is typed instead. Choose a phrase you wouldn't say by accident. Snippets stay on this ${PC}${suite.settings.cleanup === "claude" ? ", and their text is never sent to Claude" : ""}.</p>
    <form class="add tall" onSubmit=${add}><label>When I say<input value=${say} maxlength="60" placeholder="my address" onInput=${(e) => setSay(e.target.value)} /></label><label>Type this<textarea rows="3" maxlength="4000" value=${text} onInput=${(e) => setText(e.target.value)}></textarea></label><div class="row"><button class="button main" disabled=${!say.trim() || !text.trim() || !items}>${was ? "Save" : "Add"}</button>${was && html`<button type="button" class="button" onClick=${clear}>Cancel</button>`}</div></form>
    ${items?.length ? html`<ul class="rows">${items.map((x) => html`<li><button class="pick-row" onClick=${() => { setSay(x.say); setText(x.text); setWas(x.say); }} title="Edit"><b>${x.say}</b><small>${x.text}</small></button><${IconButton} name="trash" label=${`Remove ${x.say}`} onClick=${() => { if (was === x.say) clear(); save(items.filter((y) => y !== x)); }} /></li>`)}</ul>` : items && html`<p class="soft none">No snippets yet. An address, a sign-off or a meeting link are good ones to begin with.</p>`}</div></main>`;
}
