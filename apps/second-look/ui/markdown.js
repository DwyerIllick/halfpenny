// Written answers as page elements. Adds nested lists, quotes and copyable code to the shared version.
// Nothing is ever inserted as raw HTML, so an answer can't run code.
import { html, useMemo, useState } from "./shell/preact.js";
import { inline } from "./shell/markdown.js";

const ITEM = /^(\s*)([-*+]|\d+[.)])(\s+)(.*)$/, FENCE = /^\s*(```+|~~~+)\s*([\w+#.-]*)/, HEAD = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*$/, RULE = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/, QUOTE = /^\s{0,3}>\s?/;
const isTable = (a, b) => /^\s*\|?.*\|/.test(a ?? "") && /\|/.test(b ?? "") && /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(b ?? "");
const starts = (l, next) => FENCE.test(l) || HEAD.test(l) || RULE.test(l) || QUOTE.test(l) || ITEM.test(l) || isTable(l, next);
const cells = (l) => l.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, "|"));

export function useCopied() {
  const [done, setDone] = useState(false);
  return [done, (text) => navigator.clipboard.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1600); }, () => {})];
}
function Code({ text, lang }) {
  const [done, copy] = useCopied();
  return html`<div class="code"><div class="code-head"><span>${lang}</span><button type="button" onClick=${() => copy(text)}>${done ? "Copied" : "Copy code"}</button></div><pre tabindex="0"><code>${text}</code></pre></div>`;
}
function blocks(lines, tight) {
  const out = [];
  for (let i = 0; i < lines.length; ) {
    const l = lines[i]; let m;
    if (!l.trim() || RULE.test(l)) { i++; continue; }
    if ((m = l.match(FENCE))) {
      const body = [], close = new RegExp(`^\\s*${m[1][0]}{${m[1].length},}\\s*$`), pad = l.match(/^\s*/)[0].length; i++;
      while (i < lines.length && !close.test(lines[i])) body.push(lines[i++].replace(new RegExp(`^\\s{0,${pad}}`), "")); i++;
      out.push(html`<${Code} text=${body.join("\n")} lang=${m[2]} />`);
    } else if ((m = l.match(HEAD))) { out.push(m[1].length < 3 ? html`<h3>${inline(m[2])}</h3>` : html`<h4>${inline(m[2])}</h4>`); i++; }
    else if (QUOTE.test(l)) { const q = []; while (i < lines.length && lines[i].trim() && (QUOTE.test(lines[i]) || !starts(lines[i], lines[i + 1]))) q.push(lines[i++].replace(QUOTE, "")); out.push(html`<blockquote>${blocks(q)}</blockquote>`); }
    else if (isTable(l, lines[i + 1])) {
      const head = cells(l), rows = []; i += 2;
      while (lines[i]?.trim() && lines[i].includes("|")) rows.push(cells(lines[i++]));
      out.push(html`<div class="table"><table><thead><tr>${head.map((c) => html`<th>${inline(c)}</th>`)}</tr></thead><tbody>${rows.map((r) => html`<tr>${r.map((c) => html`<td>${inline(c)}</td>`)}</tr>`)}</tbody></table></div>`);
    } else if ((m = l.match(ITEM))) {
      const base = m[1].length, numbered = /\d/.test(m[2]), items = []; let gap = false;
      while (i < lines.length) {
        const n = lines[i].match(ITEM);
        if (n && n[1].length <= base + 1 && /\d/.test(n[2]) === numbered && !RULE.test(lines[i])) { items.push({ width: n[1].length + n[2].length + Math.min(n[3].length, 4), lines: [n[4]] }); gap = false; i++; continue; }
        const now = items.at(-1), indent = lines[i].match(/^\s*/)[0].length;
        if (!lines[i].trim()) { gap = true; now.lines.push(""); i++; continue; }
        if (indent > base + 1 || (!gap && !starts(lines[i], lines[i + 1]))) { now.lines.push(lines[i].slice(Math.min(indent, now.width))); gap = false; i++; continue; }
        break;
      }
      const li = items.map((x) => html`<li>${blocks(x.lines, true)}</li>`);
      out.push(numbered ? html`<ol start=${parseInt(m[2], 10)}>${li}</ol>` : html`<ul>${li}</ul>`);
    } else { const p = [l.trim()]; i++; while (i < lines.length && lines[i].trim() && !starts(lines[i], lines[i + 1])) p.push(lines[i++].trim()); const words = inline(p.join(" ")); out.push(tight && !out.length ? html`<span>${words}</span>` : html`<p>${words}</p>`); }
  }
  return out;
}
export const Markdown = ({ text }) => useMemo(() => html`<div class="prose">${blocks(text.replace(/\r/g, "").split("\n"))}</div>`, [text]);
