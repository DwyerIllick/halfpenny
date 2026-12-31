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
/** The parts of a quote around "…" or a word in brackets. */
const pieces = (quote: string) => quote.split(/\.{3,}|…|\[[^\]]*\]/).map((p) => normal(p).replace(/^[.,;:]+|[.,;:]+$/g, "")).filter(Boolean);
const inOrder = (t: string | undefined, parts: string[], gaps?: Set<number>) => { if (!t) return false; let at = 0; for (const p of parts) { const i = findPart(t, p, at, gaps); if (i < 0) return false; at = i + p.length; } return true; };
export class QuoteFinder {
  private readonly texts: string[]; private readonly gaps: Set<number>[] = []; private readonly known = new Map<string, number | null>();
  constructor(blocks: Block[]) { this.texts = blocks.map((b, i) => normal(b.text, (this.gaps[i] = new Set()))); }
  /** The block that holds the quote, trying the one Claude named first. Null when the words aren't there. */
  find(quote: string, hint: number): number | null {
    const key = `${hint} ${quote}`, had = this.known.get(key); if (had !== undefined) return had; // asked again each time more of an answer arrives
    const at = this.look(quote, hint); if (this.known.size > 500) this.known.clear(); this.known.set(key, at); return at;
  }
  /** Whether one block holds the whole quote. */
  holds(quote: string, block: number): boolean { return inOrder(this.texts[block], pieces(quote), this.gaps[block]); }
  private look(quote: string, hint: number): number | null {
    const parts = pieces(quote);
    const all = parts.join(""); if (all.length < 2) return null;
    const holds = (t: string | undefined, gaps?: Set<number>) => inOrder(t, parts, gaps);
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

/** Citations in Claude's text look like [[c12|exact words]]. The letter stands for a report: c for the open one, e for the earlier one, and others for reports opened during a conversation. */
const MARK = /\[\[\s*([a-z])\s*(\d{1,6})\s*\|((?:(?!\]\])[\s\S]){1,900})\]\]/g;
export const LINK = "https://filing.invalid/";
export type Finders = Record<string, QuoteFinder | undefined>;
export interface Cite { id: string; quote: string; ok: boolean }
export function linkQuotes(raw: string, finders: Finders, streaming = false): { text: string; cites: Cite[] } {
  const cites: Cite[] = [];
  let text = raw.replace(MARK, (_, side: string, n: string, words: string) => {
    const quote = words.trim().replace(/^["“]|["”]$/g, "").trim(), shown = quote.replace(/\s*\|\s*/g, "; ").replace(/\s+/g, " ").replace(/[[\]]/g, "").replace(/([*_`])/g, "");
    // A letter that no report has does no harm when the words stand in one that was opened. A letter of the wrong report does, since the words would be put in another company's or another year's mouth.
    if (!finders[side] && quote.length > 24) side = Object.keys(finders).find((k) => finders[k]?.find(quote, Number(n)) != null) ?? side;
    if (!finders[side] && streaming) return `“${shown}”`; // that report is still being opened
    const at = finders[side]?.find(quote, Number(n)) ?? null;
    if (at === null) { cites.push({ id: `${side}${n}`, quote, ok: false }); return `“${shown}” *(these exact words were not found in the filing)*`; }
    cites.push({ id: `${side}${at}`, quote, ok: true });
    return `[“${shown}”](${LINK}${side}/${at}/${cites.length - 1})`;
  });
  if (streaming) text = text.replace(/\[\[[^\]]*\]?$/, "").replace(/\[$/, "");
  // Anything left over, such as [[c12]] or [c12] with no words, points nowhere useful.
  text = text.replace(/\s*\[\[?\s*[a-z]\d+(?:\s*[,;–-]\s*[a-z]?\d+)*\s*\]?\](?!\()/g, "");
  text = text.replace(/\[([^\[\]\n]+)\]\((?!https?:)[^()\s]*\)/g, "$1"); // a link that leads nowhere
  return { text, cites };
}
/** The letters of the reports that a text quotes. */
export const quoted = (raw: string) => [...new Set([...raw.matchAll(MARK)].map((m) => m[1]!))];
