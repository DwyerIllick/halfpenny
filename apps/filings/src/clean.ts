// Turns a filing's HTML or plain text into a list of simple blocks. The page is rebuilt from scratch: only the tags written
// here are ever produced and all text is escaped, so nothing active in a filing can reach the interface.
import { parseDocument } from "htmlparser2";

type Node = { type: string; name?: string; data?: string; attribs?: Record<string, string>; children?: Node[] };
export type Kind = "p" | "h" | "li" | "t" | "pre" | "img";
export interface Block {
  k: Kind;
  html: string;
  /** Table rows are lines, and cells are joined with " | ". A raised footnote mark is written ^1 so it isn't read as a digit. */
  text: string;
  /** Biggest letter size in the block, in points. */
  size: number;
}
export interface Cleaned { blocks: Block[]; textDocument: boolean }

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const SKIP = new Set(["script", "style", "head", "title", "noscript", "iframe", "object", "embed", "svg", "math", "form", "input", "button", "select", "textarea", "link", "meta", "ix:header", "template", "audio", "video", "canvas"]);
const BLOCK = new Set(["p", "div", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "dl", "dt", "dd", "center", "blockquote", "section", "article", "main", "header", "footer", "body", "html", "tr", "td", "th", "tbody", "thead", "tfoot", "caption", "address", "document", "type", "sequence", "filename", "description", "text", "page"]);
const FONT = [0, 7.5, 10, 12, 13.5, 18, 24, 36];

interface Look { b: boolean; i: boolean; sup: boolean; sub: boolean; u: boolean; size: number; center: boolean; link: string }
interface Seg { t: string; f: Look }
const PLAIN: Look = { b: false, i: false, sup: false, sub: false, u: false, size: 10, center: false, link: "" };

function points(v: string): number | null {
  const m = v.match(/^([\d.]+)\s*(pt|px|em|rem|%)?/); if (!m) return null;
  const n = Number(m[1]); return m[2] === "px" ? n * 0.75 : m[2] === "em" || m[2] === "rem" ? n * 10 : m[2] === "%" ? n / 10 : n;
}
function look(n: Node, f: Look): Look {
  const a = n.attribs ?? {}, name = n.name!, st = a.style ?? "";
  let g = f;
  const set = (x: Partial<Look>) => { g = { ...g, ...x }; };
  if (name === "b" || name === "strong" || name === "th" || /^h[1-6]$/.test(name)) set({ b: true });
  if (name === "i" || name === "em") set({ i: true });
  if (name === "u") set({ u: true });
  if (name === "sup") set({ sup: true });
  if (name === "sub") set({ sub: true });
  if (name === "center" || a.align?.toLowerCase() === "center") set({ center: true });
  else if (a.align) set({ center: false });
  if (name === "font" && a.size) { const s = Number(a.size); set({ size: /^[+-]/.test(a.size) ? FONT[Math.max(1, Math.min(7, 3 + s))]! : FONT[s] ?? g.size }); }
  if (name === "h1" || name === "h2") set({ size: 14 });
  if (st) {
    const w = st.match(/font-weight\s*:\s*(\w+)/i)?.[1]; if (w) set({ b: /bold/i.test(w) || Number(w) >= 600 });
    const s = st.match(/font-size\s*:\s*([^;]+)/i)?.[1]; if (s) { const p = points(s.trim()); if (p) set({ size: p }); }
    if (/font\s*:[^;]*\bbold\b/i.test(st)) set({ b: true });
    const fs = st.match(/font-style\s*:\s*(\w+)/i)?.[1]; if (fs) set({ i: /italic|oblique/i.test(fs) });
    if (/text-decoration[^;]*underline/i.test(st)) set({ u: true });
    const al = st.match(/text-align\s*:\s*(\w+)/i)?.[1]; if (al) set({ center: al.toLowerCase() === "center" });
    if (/vertical-align\s*:\s*super/i.test(st)) set({ sup: true });
    if (/vertical-align\s*:\s*sub/i.test(st)) set({ sub: true });
  }
  if (name === "a" && a.href) {
    const h = a.href.trim();
    if (h.startsWith("#") && h.length > 1) set({ link: h }); else if (/^https?:\/\/[^\s"<>]+$/i.test(h)) set({ link: h });
  }
  return g;
}
const hidden = (n: Node) => /display\s*:\s*none|visibility\s*:\s*hidden/i.test(n.attribs?.style ?? "");
const breaks = (n: Node, when: "before" | "after") => new RegExp(`(page-)?break-${when}\\s*:\\s*(always|page)`, "i").test(n.attribs?.style ?? "");

const render = (segs: Seg[]) => segs.map(({ t, f }) => {
  let h = esc(t).replace(/\n/g, "<br>");
  if (f.sup) h = `<sup>${h}</sup>`; else if (f.sub) h = `<sub>${h}</sub>`;
  if (f.i) h = `<i>${h}</i>`;
  if (f.b) h = `<b>${h}</b>`;
  if (f.link.startsWith("#")) h = `<a data-to="\u0001${encodeURIComponent(f.link.slice(1)).slice(0, 200)}\u0002">${h}</a>`;
  else if (f.link) h = `<a href="${esc(f.link)}" target="_blank" rel="noopener noreferrer">${h}</a>`;
  return h;
}).join("");
const plain = (segs: Seg[]) => segs.map(({ t, f }) => (f.sup && t.trim() ? `^${t.trim()}${/\s$/.test(t) ? " " : ""}` : t)).join("").replace(/[ \n]+/g, " ").trim();

/** Collects running text until a block ends, then decides what kind of block it was. */
class Writer {
  blocks: Block[] = [];
  /** Indexes of blocks that begin a new printed page. */
  pages = new Set<number>();
  ids = new Map<string, number>();
  private segs: Seg[] = [];
  private kind: Kind = "p";
  text(raw: string, f: Look) {
    let t = raw.replace(/[\s\u00a0\u2002\u2003\u2009\u200b\ufeff]+/g, " ");
    const last = this.segs.at(-1);
    if (!last || /[ \n]$/.test(last.t)) t = t.replace(/^ /, "");
    if (!t) return;
    if (last && (last.f === f || (last.f.b === f.b && last.f.i === f.i && last.f.sup === f.sup && last.f.sub === f.sub && last.f.u === f.u && last.f.size === f.size && last.f.link === f.link))) last.t += t;
    else this.segs.push({ t, f });
  }
  br() {
    const last = this.segs.at(-1); if (!last) return;
    if (/\n$/.test(last.t)) return this.flush(); // two line breaks in a row separate paragraphs
    last.t = last.t.replace(/ $/, "") + "\n";
  }
  start(kind: Kind) { this.flush(); this.kind = kind; }
  push(b: Block) { this.flush(); this.blocks.push(b); }
  page() { this.flush(); this.pages.add(this.blocks.length); }
  id(name: string) { if (!this.ids.has(name)) this.ids.set(name, this.blocks.length); }
  flush() {
    const segs = this.segs, kind = this.kind; this.segs = []; this.kind = "p";
    while (segs.length && !segs.at(-1)!.t.trim()) segs.pop();
    if (!segs.length) return;
    segs.at(-1)!.t = segs.at(-1)!.t.trimEnd();
    const bullet = /^[•●○▪■◦]/.test(segs[0]!.t); if (bullet) segs[0]!.t = segs[0]!.t.replace(/^(.)\s*/, "$1 ");
    const text = plain(segs); if (!text) return;
    const count = (g: (f: Look) => boolean) => segs.reduce((n, s) => n + (g(s.f) ? s.t.replace(/\s/g, "").length : 0), 0), all = count(() => true);
    const size = Math.max(...segs.filter((s) => s.t.trim().length > 1 || segs.length === 1).map((s) => s.f.size), 1);
    const caps = text === text.toUpperCase() && /[A-Z]{3}/.test(text), center = segs[0]!.f.center;
    const title = text.length <= 220 && /[A-Za-z]{2}/.test(text) && !/^[•●○▪·*]/.test(text) &&
      (count((f) => f.b) > all * 0.85 || (caps && center && text.length <= 140) || (count((f) => f.u) > all * 0.9 && text.length <= 120) || (count((f) => f.i) > all * 0.95 && text.length <= 90 && !/[.;,]$/.test(text)));
    this.blocks.push({ k: kind === "li" || bullet ? "li" : title ? "h" : "p", html: render(segs), text, size });
  }
}

function walk(n: Node, f: Look, w: Writer): void {
  if (n.type === "text") return w.text(n.data ?? "", f);
  if (n.type === "comment" || n.type === "directive" || n.type === "script" || n.type === "style") return;
  const name = n.name ?? "";
  if (SKIP.has(name) || hidden(n)) return;
  const a = n.attribs ?? {};
  if (breaks(n, "before")) w.page();
  if (a.id || a.name) w.id(a.id ?? a.name!);
  const inside = () => { const g = n.name ? look(n, f) : f; for (const c of n.children ?? []) walk(c, g, w); };
  if (name === "br") w.br();
  else if (name === "hr") w.page();
  else if (name === "img") { const alt = (a.alt ?? "").replace(/\s+/g, " ").trim(); w.push({ k: "img", html: "", text: /^(img|image|graphic|logo)?[\w-]*(\.\w+)?$/i.test(alt) ? "" : alt.slice(0, 200), size: 0 }); }
  else if (name === "table") { w.flush(); table(n, look(n, f), w); w.flush(); }
  else if (name === "pre") { w.flush(); plainText(rawText(n), w); }
  else if (name === "li") { w.start("li"); inside(); w.flush(); }
  else if (BLOCK.has(name) && !/display\s*:\s*inline/i.test(a.style ?? "")) { w.flush(); inside(); w.flush(); }
  else inside();
  if (breaks(n, "after")) w.page();
}
const rawText = (n: Node): string => (n.type === "text" ? n.data ?? "" : (n.name === "br" ? "\n" : "") + (n.children ?? []).map(rawText).join(""));

// ---------- tables ----------
interface Cell { from: number; to: number; html: string; text: string; center: boolean; size: number; pad: number; blocks: Block[] }
const NUMBER = /^[($€£¥\s]*[-–—]?[\d,.]*\d[\d,.]*\s*(%|x|bps|pts?|points)?\s*[)%]*\s*(\(?\^?\w\)?)?$|^[—–-]+\s*%?$|^(N\/?A|NM|nm|n\/m|\*)$/;
const OPEN = /^(\(?\s*([A-Z]{0,3}\s?[$€£¥₹]|USD|EUR|RMB|CHF|C\$)\s*\(?|\()$/, CLOSE = /^(\)|%|\)\s*%|%\s*\)|x|bps|pts?\.?|\)?\s*(\^\(?\w{1,2}\)?|\(\w\)))$/;
const MARKER = /^([•●○▪■◦·o§–—*\-►✓☐☒]|\(?(\d{1,2}|[ivx]{1,5}|[a-z]{1,2})[.)]|item\s+\d+[a-z]?\s*[.:—-]?|note\s+\d+\s*[.:—-]?|part\s+[iv]+\s*[.:—-]?)$/i;

function rowsOf(t: Node, out: Node[] = []): Node[] {
  for (const c of t.children ?? []) { if (c.name === "tr") out.push(c); else if (["tbody", "thead", "tfoot"].includes(c.name ?? "")) rowsOf(c, out); }
  return out;
}
const nested = (n: Node): boolean => (n.children ?? []).some((c) => c.name === "table" ? !hidden(c) : nested(c));

function table(t: Node, f: Look, w: Writer): void {
  const trs = rowsOf(t).filter((r) => !hidden(r));
  if (nested(t)) { // a page laid out with tables: read it straight through
    for (const r of trs) for (const c of r.children ?? []) if (c.name === "td" || c.name === "th") { w.flush(); const g = look(c, look(r, f)); for (const x of c.children ?? []) walk(x, g, w); w.flush(); }
    return;
  }
  const held = new Map<number, number>(); // columns still covered by a taller cell above
  const rows: Cell[][] = trs.map((r) => {
    if (r.attribs?.id) w.id(r.attribs.id);
    const rf = look(r, f), cells: Cell[] = []; let col = 0;
    const skip = () => { while ((held.get(col) ?? 0) > 0) { held.set(col, held.get(col)! - 1); col++; } };
    for (const c of r.children ?? []) {
      if ((c.name !== "td" && c.name !== "th") || hidden(c)) continue;
      skip();
      const span = Math.max(1, Math.min(200, Number(c.attribs?.colspan) || 1)), tall = Math.max(1, Math.min(200, Number(c.attribs?.rowspan) || 1));
      const sub = new Writer(), g = look(c, rf); for (const x of c.children ?? []) walk(x, g, sub); sub.flush();
      for (const id of sub.ids.keys()) w.id(id);
      const b = sub.blocks.filter((x) => x.k !== "img");
      cells.push({ from: col, to: col + span, html: b.map((x) => x.html).join("<br>"), text: b.map((x) => x.text.replace(/\n/g, " ")).join(" ").trim(), center: g.center, size: Math.max(0, ...b.map((x) => x.size)), pad: Math.max(points(c.attribs?.style?.match(/padding(?:-left)?\s*:\s*(?:[\d.]+\w*\s+){0,3}([\d.]+pt)/i)?.[1] ?? "") ?? 0, points(c.attribs?.style?.match(/text-indent\s*:\s*([\d.]+\w*)/i)?.[1] ?? "") ?? 0), blocks: b });
      if (tall > 1) for (let k = col; k < col + span; k++) held.set(k, tall - 1);
      col += span;
    }
    skip();
    return cells;
  }).filter((r) => r.some((c) => c.text));
  if (!rows.length) return;

  // Filings put "$", ")" and "%" in columns of their own. Join each to its number, and remember which columns belong together.
  const width = Math.max(...rows.map((r) => Math.max(...r.map((c) => c.to)))), glued = new Uint8Array(width + 1);
  const merged = rows.map((r) => {
    const out: Cell[] = []; let open: Cell | null = null;
    for (const c of r) {
      if (!c.text) continue;
      if (open) { const o: Cell = open; open = null; if (/^[\d(.,—–-]/.test(c.text)) { out.push({ ...c, from: o.from, html: o.html + c.html, text: (o.text + c.text).replace(/\s+/g, " ") }); for (let k = o.from + 1; k < c.to; k++) glued[k] = 1; continue; } out.push(o); }
      const last = out.at(-1);
      if (OPEN.test(c.text) && c !== r[0]) { open = c; continue; }
      if (last && CLOSE.test(c.text) && c.from - last.to < 3 && /\d|[—–-]$/.test(last.text) && c !== r[0]) { last.html += c.html; last.text += c.text; for (let k = last.from + 1; k < c.to; k++) glued[k] = 1; last.to = c.to; continue; }
      out.push({ ...c });
    }
    if (open) out.push(open);
    return out;
  });
  for (const r of merged) for (const c of r) if (NUMBER.test(c.text) && c.to - c.from <= 3) for (let k = c.from + 1; k < c.to; k++) glued[k] = 1;
  const group = new Array<number>(width).fill(0); for (let k = 1; k < width; k++) group[k] = group[k - 1]! + (glued[k] ? 0 : 1);
  const live = new Set<number>(), groups = (c: Cell) => { const s: number[] = []; for (let g = group[c.from]!; g <= group[c.to - 1]!; g++) s.push(g); return s; };
  for (const c of merged.flat().sort((a, b) => (a.to - a.from) - (b.to - b.from))) { const g = groups(c); if (!g.some((x) => live.has(x))) live.add(g[0]!); }
  const cols = [...live].sort((a, b) => a - b);
  const placed = merged.map((r) => r.map((c) => { const at = groups(c).filter((g) => live.has(g)).map((g) => cols.indexOf(g)); return { ...c, a: at[0]!, z: at.at(-1)! }; }));

  const emit = (cells: Cell[], kind: Kind) => {
    const html = cells.map((c) => c.html).join(" "), text = cells.map((c) => c.text).join(" "), all = cells.flatMap((c) => c.blocks);
    const heading = kind !== "li" && text.length <= 220 && all.length > 0 && all.every((b) => b.k === "h" || /^\W*$/.test(b.text));
    w.push({ k: heading ? "h" : kind, html, text, size: Math.max(0, ...cells.map((c) => c.size)) });
  };
  if (cols.length === 1) { for (const r of merged) for (const c of r) for (const b of c.blocks) w.push(b); return; }
  if (placed.every((r) => r.length === 1 || (r.length === 2 && MARKER.test(r[0]!.text)))) { // bullets and headings laid out as tables
    for (const r of merged) emit(r, r.length === 2 && !/^(item|part|note)/i.test(r[0]!.text) ? "li" : "p");
    return;
  }
  if (rows.length === 1 && !merged[0]!.some((c) => NUMBER.test(c.text))) return emit(merged[0]!, "p");

  const numeric = cols.map((_, i) => { const v = placed.flatMap((r) => r.filter((c) => c.a === i && c.z === i && i > 0).map((c) => NUMBER.test(c.text))); return v.length > 0 && v.filter(Boolean).length >= v.length / 2; });
  const html: string[] = [], lines: string[] = [];
  for (const r of placed) {
    let s = "", at = 0; const parts: string[] = [];
    const byCol = new Map<number, typeof r>(); for (const c of r) byCol.set(c.a, [...(byCol.get(c.a) ?? []), c]);
    while (at < cols.length) {
      const here = byCol.get(at);
      if (!here) { s += "<td></td>"; at++; continue; }
      const c = here[0]!, z = Math.max(at, Math.min(c.z, ...[...byCol.keys()].filter((k) => k > at).map((k) => k - 1))), text = here.map((x) => x.text).join(" ");
      const cls = [z > at && at > 0 ? "m" : numeric[at] ? "n" : "", at === 0 && c.pad >= 18 ? "d2" : at === 0 && c.pad >= 9 ? "d1" : ""].filter(Boolean).join(" ");
      s += `<td${cls ? ` class="${cls}"` : ""}${z > at ? ` colspan="${z - at + 1}"` : ""}>${here.map((x) => x.html).join(" ")}</td>`; parts.push(text); at = z + 1;
    }
    html.push(`<tr>${s}</tr>`); lines.push(parts.join(" | "));
  }
  w.push({ k: "t", html: `<table>${html.join("")}</table>`, text: lines.join("\n"), size: Math.max(0, ...merged.flat().map((c) => c.size)) });
}

// ---------- plain text filings, mostly from before 2001 ----------
function plainText(raw: string, w: Writer) {
  for (const page of raw.replace(/\r\n?/g, "\n").replace(/<\/?(c|s|fn|caption|table|page|text)>/gi, (m) => (/page/i.test(m) ? "\f" : "")).split("\f")) {
    for (const part of page.split(/\n[ \t]*\n+/)) {
      const lines = part.split("\n").map((l) => l.trimEnd()).filter((l) => l.trim()); if (!lines.length) continue;
      const text = lines.join(" ").replace(/\s+/g, " ").trim(); if (!/\w/.test(text)) continue;
      // Wide gaps inside several lines mean columns, so the spacing has to be kept.
      const columns = lines.filter((l) => /\S\s{3,}\S/.test(l.trim()) || /\.{4,}|-{4,}|={3,}/.test(l)).length;
      if (columns > lines.length * 0.4 && lines.length > 1) { const t = lines.join("\n"); w.push({ k: "pre", html: esc(t), text: t.replace(/[ \t]{3,}/g, " | "), size: 10 }); continue; }
      const caps = text === text.toUpperCase() && /[A-Z]{3}/.test(text), indent = lines[0]!.match(/^\s*/)![0].length;
      const heading = text.length < 140 && lines.length < 4 && (caps || /^(item|part)\s+[\divx]+[a-z]?[.:]/i.test(text)) && (caps || indent > 8 || lines.length === 1);
      w.push({ k: heading ? "h" : "p", html: esc(text), text, size: 10 });
    }
    w.page();
  }
}

// ---------- tidying ----------
/** Removes page numbers and the headers and footers repeated on every printed page, and rejoins paragraphs a page break split. */
function tidy(w: Writer): { blocks: Block[]; at: (i: number) => number } {
  const b = w.blocks, norm = (t: string) => t.replace(/\d+/g, "#").replace(/\s+/g, " ").toLowerCase(), seen = new Map<string, number>();
  for (const x of b) if (x.text.length <= 130) seen.set(norm(x.text), (seen.get(norm(x.text)) ?? 0) + 1);
  const near = new Uint8Array(b.length + 4); for (const p of w.pages) for (let k = p - 4; k < p + 4; k++) if (k >= 0) near[k] = 1;
  const had = new Set<string>(), titled = new Set(b.flatMap((x) => { const m = x.k === "h" ? x.text.match(/^items?\s+(\d+[a-z]?)[\s.:–—-]+[a-z[]/i) : null; return m ? [m[1]!.toUpperCase()] : []; }));
  const drop = b.map((x, i) => {
    if (x.k === "img") return !x.text;
    const t = x.text.replace(/\|/g, " ").trim();
    if (x.k !== "t" && x.k !== "pre" && /^[-–—\s]*(page\s*)?([A-Z]{1,2}\s?-\s?)?\d{1,3}[-–—\s]*$/i.test(t)) return true;
    if (/^(\d{1,3}\s*)?(back to |return to )?table of contents(\s*\d{1,3})?$/i.test(t) && (seen.get(norm(x.text)) ?? 0) > 2) return true;
    const n = seen.get(norm(x.text)) ?? 0;
    const bare = near[i] ? t.match(/^items?\s+(\d+[a-z]?)(\s*(,|and|&)\s*\d+[a-z]?)*\.?$/i)?.[1] : null; if (bare && titled.has(bare.toUpperCase())) return true; // "Item 1C" alone at the top of a page
    if (n >= 4 && near[i] && /^part\s+[iv]+([\s,.–—-]+items?\s+\d+[a-z]?(\s*(,|and|&)\s*\d*[a-z]?)*\.?)?$|^items?\s+\d+[a-z]?(\s*(,|and|&)\s*\d+[a-z]?)*\.?$/i.test(t)) { const first = !had.has(norm(x.text)); had.add(norm(x.text)); return !first; }
    return !!near[i] && t.length <= 130 && n >= 5 && n >= w.pages.size * 0.12 && (/\d/.test(t) || n >= w.pages.size * 0.4);
  });
  const out: Block[] = [], map = new Array<number>(b.length + 1); let pageBetween = false;
  for (let i = 0; i < b.length; i++) {
    const x = b[i]!; map[i] = out.length; if (w.pages.has(i)) pageBetween = true;
    if (drop[i]) continue;
    const last = out.at(-1);
    if (pageBetween && last && (last.k === "p" || last.k === "li") && x.k === "p" && /[a-z,;–—-]$/i.test(last.text) && /^[a-z(]/.test(x.text) && last.text.length > 60) {
      out[out.length - 1] = { ...last, html: `${last.html} ${x.html}`, text: `${last.text} ${x.text}` }; map[i] = out.length - 1; pageBetween = false; continue;
    }
    out.push(x); pageBetween = false;
  }
  map[b.length] = Math.max(0, out.length - 1);
  return { blocks: out, at: (i) => Math.min(map[Math.min(i, b.length)] ?? 0, Math.max(0, out.length - 1)) };
}

/** Full submissions (.txt) hold several documents. The first is the report itself. */
function firstDocument(raw: string): string {
  const m = raw.match(/<DOCUMENT>[\s\S]*?<TEXT>([\s\S]*?)<\/TEXT>/i); return m ? m[1]! : raw;
}

/** Old filings are often typewriter-style text inside a thin wrapper of tags. */
function markedUp(raw: string): boolean {
  const mid = raw.length >> 1, some = raw.length < 600_000 ? raw : raw.slice(0, 200_000) + raw.slice(mid, mid + 200_000) + raw.slice(-200_000), tags = some.match(/<(p|br|td|li|h\d)[\s>\/]/gi)?.length ?? 0, divs = some.match(/<(div|span)[\s>]/gi)?.length ?? 0, lines = some.split("\n").length;
  return tags + divs > Math.max(3, lines / 40) && !(/<(PAGE|C|S)>/.test(some) && tags < lines / 40);
}

export function clean(source: string): Cleaned {
  const raw = firstDocument(source), isHtml = markedUp(raw), w = new Writer();
  if (isHtml) { for (const n of (parseDocument(raw) as unknown as Node).children ?? []) walk(n, PLAIN, w); w.flush(); }
  else plainText(raw.replace(/<\/?(html|body|div|span|pre|title|head|font|b|i|u|p|center)\b[^>]*>/gi, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">"), w);
  const { blocks, at } = tidy(w);
  const link = (id: string) => { try { const i = w.ids.get(decodeURIComponent(id)); return i === undefined ? "" : String(at(i)); } catch { return ""; } };
  for (const b of blocks) if (b.html.includes("\u0001")) b.html = b.html.replace(/<a data-to="\u0001([^\u0002]*)\u0002">/g, (_, id: string) => { const i = link(id); return i ? `<a data-to="${i}">` : "<a>"; });
  return { blocks, textDocument: !isHtml };
}
