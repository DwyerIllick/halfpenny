// How the studies divide on the statement, by kind of study. The counting is done in src/evidence.ts.
import { html } from "./shell/preact.js";
import { POSITION, SIDES } from "./format.js";
export function Split({ thread, open, current }) {
  const s = thread.split, total = s.tested; if (!total) return "";
  const chip = (side) => (id) => { const p = thread.papers.find((x) => x.id === id); return html`<li key=${id}><button class=${`chip ${current?.paper === id ? "on" : ""}`} title=${p && `${p.title}${p.preprint ? " (not yet peer reviewed)" : ""}`} onClick=${() => open(id, "stance")}>${thread.names[id]}</button></li>`; };
  return html`<section class="split" aria-label="How the studies split"><div class="bar-of" aria-hidden="true">${SIDES.map((k) => s.counts[k] > 0 && html`<i class=${k} style=${{ flexGrow: s.counts[k] }}></i>`)}</div>
    <div class="split-scroll" tabindex="0"><table><thead><tr><td></td>${SIDES.map((k) => html`<th scope="col" class=${k}>${POSITION[k]} ${s.counts[k]}</th>`)}</tr></thead>
      <tbody>${s.rows.map((r) => html`<tr key=${r.id}><th scope="row">${r.name}</th>${SIDES.map((k) => html`<td>${r[k].length ? html`<ul>${r[k].map(chip(k))}</ul>` : html`<span class="soft">None</span>`}</td>`)}</tr>`)}</tbody></table>
    <p class="soft">${s.notes.join(" ")}${s.unclear > 0 ? ` ${s.unclear === 1 ? "One study here doesn't" : `${s.unclear} studies here don't`} test the statement.` : ""}${s.retracted > 0 ? ` ${s.retracted === 1 ? "One retracted study isn't" : `${s.retracted} retracted studies aren't`} counted.` : ""}</p></div></section>`;
}
