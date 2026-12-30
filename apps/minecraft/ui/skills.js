// The Skills page: everything the companion knows how to do, with the code behind it.
import { html, useEffect, useState } from "./shell/preact.js";
import { Icon } from "./shell/icons.js";
import { Divider, useLayout } from "./shell/kit.js";
import { many, plain, upper } from "./words.js";

const api = window.suite;
const title = (s) => upper(plain(s.name));

export function Skills({ tell }) {
  const [list, setList] = useState([]), [find, setFind] = useState(""), [open, setOpen] = useState(null), [skill, setSkill] = useState(null), [sure, setSure] = useState(false), { layout, lay } = useLayout({ side: 288, feed: 372, min: {}, big: null, list: 300 });
  useEffect(() => { api.skills().then((l) => { setList(l); setOpen((o) => o ?? l[0]?.name ?? null); }, tell); return api.onSkills(setList); }, []);
  useEffect(() => { let live = true; setSure(false); if (open) api.skill(open).then((s) => live && setSkill(s), () => { if (live) { setSkill(null); setOpen(null); } }); else setSkill(null); return () => { live = false; }; }, [open, list]);
  const words = find.toLowerCase().split(/\s+/).filter(Boolean), hits = list.filter((s) => { const t = `${plain(s.name)} ${s.description} ${s.author} ${s.origin}`.toLowerCase(); return words.every((w) => t.includes(w)); });
  const group = (kind, name) => { const g = hits.filter((s) => s.kind === kind); return g.length > 0 && html`<h2>${name}</h2><ul>${g.map((s) => html`<li class=${open === s.name ? "on" : ""}><button class="pick" onClick=${() => setOpen(s.name)}><span>${title(s)}</span><small>${s.enabled ? s.origin : "Turned off"}</small></button></li>`)}</ul>`; };
  const act = async (f) => { try { await f(); setList(await api.skills()); } catch (e) { tell(e); } };
  const s = skill?.info;
  return html`<main style=${{ "--side": `${layout.list}px` }}>
    <div class="panel side skills"><div class="find"><${Icon} name="search" /><input type="search" aria-label="Search skills" placeholder="Search skills" value=${find} onInput=${(e) => setFind(e.target.value)} /></div>
      <div class="lists">${hits.length ? html`${group("code", "Skills with code")}${group("builtin", "Basic actions")}` : html`<p class="pad soft">No skill matches that.</p>`}</div></div>
    <${Divider} vertical label="Skill list width" value=${layout.list} min=${220} max=${() => 460} set=${(l) => lay({ list: l })} reset=${() => lay({ list: 300 })} />
    <section class="skill" aria-label="Skill">${s ? html`<div class="skill-head"><h1>${title(s)}</h1><div class="row tight"><button class="button" onClick=${() => act(() => api.turnSkill(s.name, !s.enabled))}>${s.enabled ? "Turn off" : "Turn on"}</button>${s.kind === "code" && (sure ? html`<button class="button main" onClick=${() => act(async () => { await api.deleteSkill(s.name); setOpen(null); })}>Delete for good</button><button class="button" onClick=${() => setSure(false)}>Keep it</button>` : html`<button class="button" onClick=${() => setSure(true)}>Delete</button>`)}</div></div>
      <p class="about">${s.description}</p>
      <p class="soft">${s.origin}${s.author && s.author !== "Your companion" ? `, made by ${s.author}` : ""}. ${s.runs ? `Used ${many(s.runs, "time")}, and it worked ${many(s.worked, "time")}.` : "Not used yet."}${s.enabled ? "" : " It is turned off, so the companion won't use it."}</p>
      ${skill.problem && html`<p class="soft">The last problem was: ${skill.problem}</p>`}
      ${skill.examples.length > 0 && html`<h2>Things to say</h2><ul class="plain">${skill.examples.map((x) => html`<li>${upper(x)}</li>`)}</ul>`}
      ${skill.params.length > 0 && html`<h2>What it can be told</h2><dl class="params">${skill.params.map((p) => html`<div><dt>${upper(plain(p.name))}</dt><dd>${p.about}${p.usual && html`<span class="soft"> Usually ${p.usual}.</span>`}</dd></div>`)}</dl>`}
      <h2>Code</h2>${skill.code ? html`<pre tabindex="0"><code>${skill.code}</code></pre>` : html`<p class="soft">This is one of the companion's basic actions. Its code is part of the app.</p>`}` : html`<p class="soft">Pick a skill to read what it does.</p>`}</section>
  </main>`;
}
