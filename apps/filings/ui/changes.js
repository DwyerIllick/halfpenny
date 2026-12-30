// This report beside last year's: the paragraphs that were added, removed or reworded.
import { html, useEffect, useState } from "./shell/preact.js";
const Raw = ({ html: h, k }) => html`<div class=${`copy ${k}`} dangerouslySetInnerHTML=${{ __html: h }}></div>`;
const Words = ({ ops, side }) => html`<p>${ops.filter(([k]) => !side || k === 0 || k === side).map(([k, t]) => (k === 1 ? html`<ins>${t}</ins>` : k === -1 ? html`<del>${t}</del>` : t))}</p>`;
const Rows = ({ rows, now, was }) => html`<div class="t"><table class="rows"><thead><tr><th>This report, ${now}</th><th>Earlier report, ${was}</th></tr></thead><tbody>${rows.slice(0, 60).map((r) => html`<tr><td>${r.now?.replaceAll(" | ", "   ") ?? html`<span class="soft">Not in this table</span>`}</td><td>${r.was?.replaceAll(" | ", "   ") ?? html`<span class="soft">Not in this table</span>`}</td></tr>`)}</tbody></table></div>`;
const NAME = { added: "Added", removed: "Removed", reworded: "Reworded" }, count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function Changes({ data, loading, error, sections, where, choose, side, setSide, show, now }) {
  const [open, setOpen] = useState({}), [minor, setMinor] = useState(false); useEffect(() => { setOpen({}); setMinor(false); }, [data]);
  const pick = html`<div class="changes-tools"><select aria-label="Section to compare" value=${where.section ?? ""} onChange=${(e) => choose({ section: e.target.value })}>${where.section === undefined && html`<option value="">Highlighted passage</option>`}${sections.map((s) => html`<option value=${s.key}>${s.title}</option>`)}</select>
    <div class="seg" aria-label="Layout"><button aria-pressed=${!side} onClick=${() => setSide(false)}>Together</button><button aria-pressed=${side} onClick=${() => setSide(true)}>Side by side</button></div></div>`;
  if (loading || error || !data) return html`<div class="changes">${pick}<p class=${error ? "error" : "soft"} role="status">${error || "Getting the earlier report and comparing the two texts…"}</p></div>`;
  const c = data.counts, items = []; let same = [];
  const flush = () => { if (same.length) items.push({ same }); same = []; };
  data.changes.forEach((x, i) => { if (x.kind === "same" || ((x.minor || x.moved) && !minor)) same.push(x); else { flush(); items.push({ x, i }); } }); flush();
  const real = c.reworded + c.added + c.removed, was = data.earlier.period.slice(0, 4);
  return html`<div class="changes">${pick}
    <h2>${data.title}</h2>
    <p class="soft">${!data.matched ? "The earlier report has no section that matches this one." : html`Compared with the ${data.earlierTitle[0].toLowerCase() + data.earlierTitle.slice(1)}. ${real ? [c.reworded && `${count(c.reworded, "paragraph or table", "paragraphs and tables")} reworded`, c.added && `${c.added} added`, c.removed && `${c.removed} removed`].filter(Boolean).join(", ") + "." : "Nothing changed beyond dates and numbering."}`}${c.minor + c.moved > 0 && html` <button class="link" onClick=${() => setMinor(!minor)}>${minor ? "Hide" : "Show"} ${c.minor + c.moved} more where only dates changed or text moved</button>`}</p>
    ${items.map((it, n) => it.same ? html`<div class="same" key=${`s${n}`}><button class="link soft" onClick=${() => setOpen({ ...open, [n]: !open[n] })}>${count(it.same.length, "paragraph")} ${it.same.every((x) => x.kind === "same") ? "unchanged" : "without important changes"}</button>${open[n] && it.same.map((x) => html`<${Raw} ...${x.now ?? x.was} />`)}</div>`
      : html`<article class=${`change ${it.x.kind}`} key=${it.i}><header><h3>${NAME[it.x.kind]}${it.x.moved ? ", moved from or to another part" : it.x.minor ? ", dates only" : ""}</h3>${it.x.now && html`<button class="link soft" onClick=${() => show("c", it.x.now.block)}>Show in this report</button>`}${it.x.was && html`<button class="link soft" onClick=${() => show("e", it.x.was.block)}>Show in the ${was} report</button>`}</header>
        ${it.x.rows ? html`<${Rows} rows=${it.x.rows} now=${now} was=${was} />`
          : it.x.ops ? (side ? html`<div class="pair"><div><small>${was}</small><${Words} ops=${it.x.ops} side=${-1} /></div><div><small>${now}</small><${Words} ops=${it.x.ops} side=${1} /></div></div>` : html`<${Words} ops=${it.x.ops} />`)
          : side ? html`<div class="pair">${it.x.kind === "added" ? html`<div><small>${was}</small><p class="soft">Not in this report</p></div>` : ""}<div><small>${it.x.kind === "added" ? now : was}</small><${Raw} ...${it.x.now ?? it.x.was} /></div>${it.x.kind === "removed" ? html`<div><small>${now}</small><p class="soft">Not in this report</p></div>` : ""}</div>`
          : html`<${Raw} ...${it.x.now ?? it.x.was} />`}</article>`)}
  </div>`;
}
