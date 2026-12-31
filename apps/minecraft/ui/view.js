// The middle: how the companion is doing, what it sees, its plan and what it carries.
import { problem } from "./shell/shell.js";
import { html, useEffect, useState } from "./shell/preact.js";
import { IconButton } from "./shell/icons.js";
import { DIMENSIONS, gameTime, many, plain, upper } from "./words.js";

const api = window.suite;

export function View({ settings, status, state, frame, use, go, big, expand, save }) {
  const [, tick] = useState(0), name = settings.personality.name, { phase, place, trouble } = status, awake = phase === "awake";
  useEffect(() => { if (phase !== "waiting") return; const t = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(t); }, [phase]);
  const left = Math.max(0, Math.round((status.retryAt - Date.now()) / 1000));
  const title = { asleep: `${name} has left`, waking: `${name} is getting back in`, awake: `${name} is awake`, waiting: status.retryAt ? `${name} is getting back in` : `${name} is waiting` }[phase];
  const about = phase === "waking" ? `${status.step || "Joining"}, for ${place?.name}` : phase === "waiting" && !status.retryAt ? `Waiting for ${place?.name} to be opened again` : phase === "waiting" ? `Trying ${place?.name} again in ${many(left, "second")}` : `In ${place?.name}, playing as ${status.name} on version ${status.version}`;
  const doing = !awake ? "" : state?.thinking ? "Thinking" : state?.doing ? upper(state.doing) : "Nothing at the moment";
  const [copied, setCopied] = useState(""), copyReport = async () => { try { await navigator.clipboard.writeText(await api.report()); setCopied("Copied"); } catch (e) { setCopied(problem(e)); } setTimeout(() => setCopied(""), 2500); };
  return html`<section class="center" aria-label="Companion">
    <div class="head"><div><h1>${title}</h1><p class="soft">${about}</p></div><div class="head-end">
      ${awake && html`<button class="button" disabled=${!state?.task && !state?.doing} onClick=${go(() => api.stopTask())}>Stop what it's doing</button>`}
      ${phase !== "asleep" ? html`<button class="button" onClick=${go(() => api.sleep())}>Leave this world</button>` : ""}
      <${IconButton} name=${big ? "shrink" : "expand"} label=${big ? "Shrink view" : "Expand view"} onClick=${expand} /></div></div>
    ${trouble && html`<div class="trouble" role="alert"><b>${trouble.title}</b><p>${trouble.help}</p><p><button class="link" onClick=${copyReport}>${copied || "Copy details"}</button> <span class="soft">for asking somebody for help. Names and accounts are left out.</span></p></div>`}
    <div class="sight">${awake && settings.view && frame ? html`<img src=${frame} alt="What the companion sees" />`
      : html`<div class="nothing"><p>${!awake ? ("Getting back into the world…") : settings.view ? "Drawing the first picture…" : "The live view is off."}</p>${awake && !settings.view && html`<button class="button" onClick=${() => save({ view: true })}>Turn it on</button>`}</div>`}</div>
    ${awake && state && html`<div class="facts">
      <${Meter} name="Health" value=${state.health} /><${Meter} name="Food" value=${state.food} />
      <dl><div><dt>Doing</dt><dd>${doing}</dd></div><div><dt>Holding</dt><dd>${upper(plain(state.held)) || "Nothing"}</dd></div><div><dt>Where</dt><dd>${state.position ? `${state.position.x}, ${state.position.y}, ${state.position.z}` : ""}</dd></div><div><dt>Place</dt><dd>${upper(plain(state.biome)) || "Unknown"}${state.dimension === "overworld" ? "" : `, ${DIMENSIONS[state.dimension] ?? plain(state.dimension)}`}</dd></div><div><dt>Time there</dt><dd>${gameTime(state.time)}</dd></div></dl></div>
      ${!big && html`<div class="under"><${Task} state=${state} /><${Things} state=${state} /></div>`}`}
    <p class="uses soft">${use ? `${many(use.session, "question")} to Claude since it woke, ${use.today} today. ${use.hourly ? `${use.hour} of ${use.hourly} used this hour.` : `${use.hour} this hour, with no limit set.`}` : ""}</p>
  </section>`;
}
const Meter = ({ name, value }) => html`<div class="meter ${value <= 6 ? "low" : ""}"><span>${name}</span><span>${Math.round(value)} of 20</span><i style=${{ "--full": `${Math.max(0, Math.min(100, value * 5))}%` }}></i></div>`;
function Task({ state }) {
  const t = state.task;
  return html`<div class="task"><h2>Task</h2>${t ? html`<p>${upper(t.request)}${t.who ? html`<span class="soft">, for ${t.who}</span>` : ""}</p>${t.plan?.length ? html`<ol>${t.plan.map((s) => html`<li class=${s.state}><span class="mark" aria-hidden="true"></span>${upper(plain(s.text))}<span class="hidden">${{ done: ", done", now: ", now", next: "" }[s.state]}</span></li>`)}</ol>` : html`<p class="soft">${upper(plain(t.step))}</p>`}`
    : html`<p class="soft">None. Ask for something in the game's chat, or in the box on the right.</p>`}
    ${state.waiting.length > 0 && html`<p class="soft">After that: ${state.waiting.map((w) => w.request).join("; ")}</p>`}</div>`;
}
const Things = ({ state }) => html`<div class="things"><h2>Carrying</h2>${state.items.length ? html`<ul>${state.items.map(([n, c]) => html`<li><span>${upper(plain(n))}</span><b>${c}</b></li>`)}</ul>` : html`<p class="soft">Nothing yet.</p>`}${state.armor.length > 0 && html`<p class="soft">Wearing ${state.armor.map(plain).join(", ")}</p>`}</div>`;
