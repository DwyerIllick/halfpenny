// Checks that the words Claude quotes really are in the filing, and turns each quote into a link to its place.
import type { Block } from "./clean.ts";

/** Compares text without regard to spacing, capitals, cell borders or the style of quotation marks and dashes. */
export function normal(s: string, gaps?: Set<number>): string {
  let out = "";
  for (const c of s) {
    if (/[\s|^"“”„«»\u00ad\u200b-\u200f\ufeff*]/.test(c)) { gaps?.add(out.length); continue; }
    out += c === "‘" || c === "’" || c === "`" ? "'" : /[‐‑‒–—−]/.test(c) ? "-" : c === "‹" ? "<" : c === "›" ? ">" : c.toLowerCase();
  }
  return out;
}
const isDigit = (c: string | undefined) => !!c && c >= "0" && c <= "9";
/** Finds `part` in `text`, refusing to match "5%" inside "15%". `gaps` are the places where a space or cell border was left out, so figures in neighbouring cells aren't taken for one number. */
export function findPart(text: string, part: string, from = 0, gaps?: Set<number>): number {
  for (let i = text.indexOf(part, from); i >= 0; i = text.indexOf(part, i + 1)) {
    const e = i + part.length, a = gaps?.has(i) ? "" : text[i - 1], b = gaps?.has(e) ? "" : text[e], c = gaps?.has(e + 1) ? "" : text[e + 1];
    if (isDigit(part[0]) && (isDigit(a) || ((a === "." || a === ",") && isDigit(text[i - 2])))) continue;
    if (isDigit(part.at(-1)) && (isDigit(b) || ((b === "." || b === ",") && isDigit(c)))) continue;
    return i;
  }
  return -1;
}
export class QuoteFinder {
  private readonly texts: string[]; private readonly gaps: Set<number>[] = [];
  constructor(blocks: Block[]) { this.texts = blocks.map((b, i) => normal(b.text, (this.gaps[i] = new Set()))); }
  /** The block that holds the quote, trying the one Claude named first. Null when the words aren't there. */
  find(quote: string, hint: number): number | null {
    const parts = quote.split(/\.{3,}|…|\[[^\]]*\]/).map((p) => normal(p).replace(/^[.,;:]+|[.,;:]+$/g, "")).filter(Boolean);
    const all = parts.join(""); if (all.length < 2) return null;
    const holds = (t: string | undefined, gaps?: Set<number>) => { if (!t) return false; let at = 0; for (const p of parts) { const i = findPart(t, p, at, gaps); if (i < 0) return false; at = i + p.length; } return true; };
    if (holds(this.texts[hint], this.gaps[hint])) return hint;
    if (all.length < 10) return null; // too short to look for anywhere else
    let best: number | null = null;
    for (let i = 0; i < this.texts.length; i++) if (holds(this.texts[i], this.gaps[i]) && (best === null || Math.abs(i - hint) < Math.abs(best - hint))) best = i;
    if (best !== null) return best;
    // Last, a quote that runs from one paragraph into the next.
    for (const d of [-1, 0]) if (holds((this.texts[hint + d] ?? "") + (this.texts[hint + d + 1] ?? ""))) return Math.max(0, hint + d);
    return null;
  }
}

/** Citations in Claude's text look like [[c12|exact words]] for the open filing and [[e12|exact words]] for the earlier one. */
const MARK = /\[\[\s*([ce])\s*(\d{1,6})\s*\|((?:(?!\]\])[\s\S]){1,900})\]\]/g;
export const LINK = "https://filing.invalid/";
export interface Cite { id: string; quote: string; ok: boolean }
export function linkQuotes(raw: string, finders: { c?: QuoteFinder; e?: QuoteFinder }, streaming = false): { text: string; cites: Cite[] } {
  const cites: Cite[] = [];
  let text = raw.replace(MARK, (_, side: "c" | "e", n: string, words: string) => {
    const quote = words.trim().replace(/^["“]|["”]$/g, "").trim(), shown = quote.replace(/\s*\|\s*/g, ", ").replace(/\s+/g, " ").replace(/[[\]]/g, "").replace(/([*_`])/g, "");
    const at = finders[side]?.find(quote, Number(n)) ?? null;
    if (at === null) { cites.push({ id: `${side}${n}`, quote, ok: false }); return `“${shown}” *(these exact words were not found in the filing)*`; }
    cites.push({ id: `${side}${at}`, quote, ok: true });
    return `[“${shown}”](${LINK}${side}/${at}/${cites.length - 1})`;
  });
  if (streaming) text = text.replace(/\[\[[^\]]*\]?$/, "").replace(/\[$/, "");
  // Anything left over, such as [[c12]] or [c12] with no words, points nowhere useful.
  text = text.replace(/\s*\[\[?\s*[ce]\d+(?:\s*[,;]\s*[ce]?\d+)*\s*\]?\]/g, "");
  return { text, cites };
}
