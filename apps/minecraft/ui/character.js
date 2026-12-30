// The Personality and Permissions pages. Every change is saved at once, and reaches a companion that is awake right away.
import { html, useEffect, useState } from "./shell/preact.js";
import { IconButton } from "./shell/icons.js";

const VOICES = [["friendly", "Friendly and playful"], ["calm", "Calm and plain"], ["cheerful", "Cheerful and excited"], ["dry", "Dry, with light teasing"], ["formal", "Polite and formal"]];
const CHATTER = [["quiet", "Little"], ["normal", "Normal"], ["chatty", "A lot"]], CARE = [["careful", "Careful"], ["normal", "Normal"], ["bold", "Bold"]];
const CARE_TEXT = { careful: "Runs from monsters instead of fighting them.", normal: "Fights back when a monster attacks.", bold: "Goes after every monster it sees." };
const READY = [
  ["The helper", { voice: "friendly", chatter: "normal", care: "normal", likes: "gathering, farming and keeping chests tidy", notes: "Finishes what it was asked before starting something new." }],
  ["The builder", { voice: "calm", chatter: "quiet", care: "careful", likes: "building houses and bridges, lighting up dark places", notes: "Cares about neat work. Mentions it when something looks unfinished." }],
  ["The adventurer", { voice: "cheerful", chatter: "chatty", care: "bold", likes: "exploring caves, finding ores and fighting monsters", notes: "Treats every trip as an expedition." }],
  ["The grump", { voice: "dry", chatter: "normal", care: "normal", likes: "digging in peace", notes: "Complains a little before every task, then does it well." }],
];
/** Keeps what is typed until the field is left, then saves it. */
function Text({ value, save, area, ...rest }) {
  const [v, set] = useState(value); useEffect(() => set(value), [value]);
  const p = { value: v, onInput: (e) => set(e.target.value), onBlur: () => v !== value && save(v), ...rest };
  return area ? html`<textarea ...${p}></textarea>` : html`<input ...${p} onKeyDown=${(e) => e.key === "Enter" && e.currentTarget.blur()} />`;
}
const Seg = ({ label, options, value, pick }) => html`<div class="seg" role="group" aria-label=${label}>${options.map(([k, n]) => html`<button aria-pressed=${value === k} onClick=${() => pick(k)}>${n}</button>`)}</div>`;

export function Personality({ settings, save }) {
  const p = settings.personality, set = (x) => save({ personality: { ...p, ...x } });
  return html`<div class="form-page"><div>
    <h1>Personality</h1><p class="soft">How the companion talks and what it is like. It never changes who may command it.</p>
    <div class="field"><span>Start from</span><div class="row tight">${READY.map(([n, x]) => html`<button class="button" onClick=${() => set(x)}>${n}</button>`)}</div></div>
    <label class="field"><span>Name<small>Say it in the game's chat to get its attention. It also answers to its player name.</small></span><${Text} value=${p.name} maxlength="24" save=${(name) => name.trim() && set({ name })} /></label>
    <label class="field"><span>How it talks</span><select value=${p.voice} onChange=${(e) => set({ voice: e.target.value })}>${VOICES.map(([k, n]) => html`<option value=${k}>${n}</option>`)}</select></label>
    <div class="field"><span>How much it says</span><${Seg} label="How much it says" options=${CHATTER} value=${p.chatter} pick=${(chatter) => set({ chatter })} /></div>
    <div class="field"><span>How careful it is<small>${CARE_TEXT[p.care]}</small></span><${Seg} label="How careful it is" options=${CARE} value=${p.care} pick=${(care) => set({ care })} /></div>
    <label class="field"><span>What it likes doing<small>It leans towards this when you leave the choice to it.</small></span><${Text} value=${p.likes} maxlength="300" placeholder="For example: fishing and gardening" save=${(likes) => set({ likes })} /></label>
    <label class="field tall"><span>Anything else about it</span><${Text} area rows="5" value=${p.notes} maxlength="1500" placeholder="For example: talks like a retired sailor, is a little afraid of sheep" save=${(notes) => set({ notes })} /></label>
    <label class="field"><span>Your player name<small>So that "come here" typed in this app means come to you.</small></span><${Text} value=${p.owner} maxlength="24" save=${(owner) => set({ owner })} /></label>
  </div></div>`;
}

const WHO = [["anyone", "Anyone in the world", "Every player can tell it what to do."], ["blocked", "Anyone except the people you block", "The companion ignores everybody on the list below."], ["allowed", "Only the people you allow", "The companion ignores everybody who isn't on the list below."]];

export function Permissions({ settings, save, players }) {
  const p = settings.permissions, set = (x) => save({ permissions: { ...p, ...x } }), key = p.who === "allowed" ? "allowed" : "blocked", list = p[key], [name, setName] = useState("");
  const has = (n) => list.some((x) => x.toLowerCase() === n.toLowerCase()), add = (n) => { const t = n.trim().replace(/^@/, ""); if (t && !has(t)) set({ [key]: [...list, t] }); };
  const others = players.filter((x) => !has(x.name));
  return html`<div class="form-page"><div>
    <h1>Permissions</h1><p class="soft">The app checks these itself before the companion hears a message, so nobody can talk their way past them.</p>
    <fieldset class="choices"><legend>Who can command it</legend>${WHO.map(([k, n, s]) => html`<label><input type="radio" name="who" checked=${p.who === k} onChange=${() => set({ who: k })} /><span>${n}<small>${s}</small></span></label>`)}</fieldset>
    ${p.who !== "anyone" && html`<section class="people"><h2>${key === "blocked" ? "Blocked people" : "Allowed people"}</h2>
      ${list.length ? html`<ul>${list.map((n) => html`<li>${n}<${IconButton} name="close" label=${`Remove ${n}`} onClick=${() => set({ [key]: list.filter((x) => x !== n) })} /></li>`)}</ul>` : html`<p class="soft">${key === "blocked" ? "Nobody is blocked." : "Nobody is allowed yet, so only you can command it, from this app."}</p>`}
      <form class="inline" onSubmit=${(e) => { e.preventDefault(); add(name); setName(""); }}><input aria-label="Player name" placeholder="Player name" maxlength="24" value=${name} onInput=${(e) => setName(e.target.value)} /><button class="button" disabled=${!name.trim()}>Add</button></form>
      ${others.length > 0 && html`<p class="soft">In the world now: ${others.map((x, i) => html`${i ? ", " : ""}<button class="link" onClick=${() => add(x.name)}>${x.name}</button>`)}</p>`}
      <p class="soft">Capital letters make no difference. On servers that let players in without an account, anyone can pick any name, so a list there keeps out honest people only.</p></section>`}
    <label class="field"><span>Fight players when asked<small>When this is off, the app stops every hit, shot and dangerous block aimed at a player, also from code the companion wrote. It can't rule out accidents, such as somebody falling into a hole it dug. Monsters are not affected.</small></span><input type="checkbox" checked=${p.fightPlayers} onChange=${(e) => set({ fightPlayers: e.target.checked })} /></label>
  </div></div>`;
}
