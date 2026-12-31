// Finds words inside the page and returns them as browser ranges, so they can be marked without changing the document.
const IGNORE = /[\s|^"“”„«»\u00ad\u200b-\u200f\ufeff*]/;
const fold = (c) => (c === "‘" || c === "’" || c === "`" ? "'" : /[‐‑‒–—−]/.test(c) ? "-" : c === "‹" ? "<" : c === "›" ? ">" : c.toLowerCase());
export function normal(s) { let out = ""; for (const c of s) if (!IGNORE.test(c)) out += fold(c); return out; }

/** The text of some elements, with the place each kept character came from. */
function trace(elements) {
  let text = ""; const at = [];
  for (const el of elements) {
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n; (n = w.nextNode()); ) { let i = 0; for (const c of n.data) { if (!IGNORE.test(c)) { const f = fold(c); text += f; for (let k = 0; k < f.length; k++) at.push([n, i, i + c.length]); } i += c.length; } }
  }
  return { text, at };
}
const range = (a, b) => { const r = new Range(); r.setStart(a[0], a[1]); r.setEnd(b[0], b[2]); return r; };
const digit = (c) => !!c && c >= "0" && c <= "9";
// Figures in neighbouring cells aren't one number, so only characters that really touch count.
const touch = (a, b) => !!a && !!b && a[0] === b[0] && a[2] === b[1];
/** Where a quote stands within these elements. Handles "…" in the quote and won't match 5% inside 15%. */
export function findQuote(elements, quote) {
  const { text, at } = trace(elements), parts = quote.split(/\.{3,}|…|\[[^\]]*\]/).map((p) => normal(p).replace(/^[.,;:]+|[.,;:]+$/g, "")).filter(Boolean), out = []; let from = 0;
  for (const p of parts) {
    // The same rule as in the main program: 5% is not found inside 15% or 1.5%.
    const part = (i) => { const e = i + p.length, a = touch(at[i - 1], at[i]) ? text[i - 1] : "", b = touch(at[e - 1], at[e]) ? text[e] : "", c = b && touch(at[e], at[e + 1]) ? text[e + 1] : ""; return (digit(p[0]) && (digit(a) || ((a === "." || a === ",") && digit(text[i - 2])))) || (digit(p.at(-1)) && (digit(b) || ((b === "." || b === ",") && digit(c)))); };
    let i = text.indexOf(p, from); while (i >= 0 && part(i)) i = text.indexOf(p, i + 1);
    if (i < 0) return []; out.push(range(at[i], at[i + p.length - 1])); from = i + p.length;
  }
  return out;
}
/** A highlighted passage that may run over several paragraphs. Falls back to the whole paragraphs. */
export function findPassage(elements, text) {
  if (!elements.length) return null; const t = trace(elements), want = normal(text ?? ""); if (!t.at.length) return null;
  const whole = want ? t.text.indexOf(want) : -1; if (whole >= 0) return range(t.at[whole], t.at[whole + want.length - 1]);
  const a = t.text.indexOf(want.slice(0, 40)), b = t.text.lastIndexOf(want.slice(-40));
  return want.length > 40 && a >= 0 && b > a ? range(t.at[a], t.at[b + 39]) : range(t.at[0], t.at.at(-1));
}
/** Every place some words appear in one element, matching spaces and ignoring capitals. */
export function findAll(el, words) {
  const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), nodes = []; let text = "";
  for (let n; (n = w.nextNode()); ) { nodes.push([text.length, n]); text += [...n.data].map((c) => { const f = fold(c); return f.length === c.length ? f : c; }).join("").replace(/\s/g, " "); }
  const spot = (i) => { let k = nodes.length - 1; while (nodes[k][0] > i) k--; return [nodes[k][1], i - nodes[k][0]]; }, out = [];
  for (let i = text.indexOf(words); i >= 0; i = text.indexOf(words, i + words.length)) { const r = new Range(); r.setStart(...spot(i)); const [n, o] = spot(i + words.length - 1); r.setEnd(n, o + 1); out.push(r); }
  return out;
}
export const foldWords = (s) => [...s].map(fold).join("").replace(/\s+/g, " ").trim();
