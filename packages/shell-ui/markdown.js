// Turns Claude's markdown into page elements. Nothing is ever inserted as raw HTML, so an answer can't run code.
import { html } from "./preact.js";
const INLINE = /(`[^`]+`)|\[((?:[^\[\]]|\[[^\]]*\])+)\]\((https?:\/\/(?:[^\s()]|\([^\s()]*\))+)\)|(\*\*|__)(?=\S)(.+?)\4|(?<![\w*])([*_])(?=\S)(.+?)\6(?![\w*])/;
export function inline(s) {
  const out = [];
  for (let m; (m = INLINE.exec(s)); s = s.slice(m.index + m[0].length)) {
    out.push(s.slice(0, m.index));
    if (m[1]) out.push(html`<code>${m[1].slice(1, -1)}</code>`);
    else if (m[3]) out.push(html`<a href=${m[3]} target="_blank" rel="noopener" title=${m[3]}>${inline(m[2])}</a>`);
    else if (m[5]) out.push(html`<strong>${inline(m[5])}</strong>`);
    else out.push(html`<em>${inline(m[7])}</em>`);
  }
  out.push(s);
  return out;
}
const ITEM = /^\s*(?:[-*+]|(\d+)[.)])\s+/;
export function Markdown({ text }) {
  const lines = text.replace(/\r/g, "").split("\n"), out = [];
  for (let i = 0; i < lines.length; ) {
    const l = lines[i], h = l.match(/^(#{1,4})\s+(.*)/);
    if (!l.trim()) i++;
    else if (l.startsWith("```")) { const a = ++i; while (i < lines.length && !lines[i].startsWith("```")) i++; out.push(html`<pre><code>${lines.slice(a, i++).join("\n")}</code></pre>`); }
    else if (h) { out.push(h[1].length < 3 ? html`<h3>${inline(h[2])}</h3>` : html`<h4>${inline(h[2])}</h4>`); i++; }
    else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(l)) i++;
    else if (/^\s*\|/.test(l) && /^\s*\|?[\s:|-]+$/.test(lines[i + 1] ?? "")) {
      const row = (x) => x.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim()), head = row(l), rows = []; i += 2;
      while (/^\s*\|/.test(lines[i] ?? "")) rows.push(row(lines[i++]));
      out.push(html`<div class="table"><table><thead><tr>${head.map((c) => html`<th>${inline(c)}</th>`)}</tr></thead><tbody>${rows.map((r) => html`<tr>${r.map((c) => html`<td>${inline(c)}</td>`)}</tr>`)}</tbody></table></div>`);
    } else if (ITEM.test(l)) {
      const first = l.match(ITEM), items = [];
      while (i < lines.length && (ITEM.test(lines[i]) || (/^\s{2,}\S/.test(lines[i]) && items.length) || (!lines[i].trim() && ITEM.test(lines[i + 1] ?? "")))) {
        if (ITEM.test(lines[i])) items.push(lines[i].replace(ITEM, "")); else if (lines[i].trim()) items[items.length - 1] += " " + lines[i].trim(); i++;
      }
      const li = items.map((x) => html`<li>${inline(x)}</li>`);
      out.push(first[1] ? html`<ol start=${first[1]}>${li}</ol>` : html`<ul>${li}</ul>`);
    } else { const p = [l.replace(/^>\s?/, "")]; i++; while (i < lines.length && lines[i].trim() && !/^(#{1,4}\s|```|\s*\|)/.test(lines[i]) && !ITEM.test(lines[i])) p.push(lines[i++].replace(/^>\s?/, "")); out.push(html`<p>${inline(p.join(" "))}</p>`); }
  }
  return html`<div class="prose">${out}</div>`;
}
