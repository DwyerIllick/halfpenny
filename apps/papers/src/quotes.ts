import type { Quote, Section } from "./types.ts";

/**
 * Reduces text to the characters that carry meaning, remembering where each one came from. Spaces, line breaks,
 * punctuation and hyphens at line ends vary between copies of a paper, so they are ignored. Digits, decimal points,
 * minus signs, percent and comparison signs are kept, because changing one of those changes the finding.
 */
function bones(s: string): { text: string; at: number[] } {
  let text = ""; const at: number[] = [];
  for (let i = 0; i < s.length; ) {
    const raw = String.fromCodePoint(s.codePointAt(i)!), next = s[i + raw.length] ?? "", prev = s[i - 1] ?? "";
    let c = raw.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
    if (/^[\u2010-\u2015\u2212-]$/.test(raw)) c = /\d/.test(next) ? "-" : "";
    else if (raw === "." || raw === "·") c = /\d/.test(next) && (/\d/.test(prev) || !/[\p{L}\d]/u.test(prev)) ? "." : "";
    else if (raw === "≤" || raw === "≥") c = raw;
    else c = c.replace(/[^\p{L}\p{N}<>=%±]/gu, "");
    for (const x of c) { text += x; at.push(i); }
    i += raw.length;
  }
  return { text, at };
}
const word = (c: string | undefined) => !!c && /[\p{L}\p{N}]/u.test(c);

export interface Source { sections: Section[]; from: Quote["from"] }
const cache = new WeakMap<Section, ReturnType<typeof bones>>();
const bonesOf = (s: Section) => { let b = cache.get(s); if (!b) cache.set(s, (b = bones(s.text))); return b; };

/** Finds a quote in the paper's own text. Returns the passage as the paper has it, or null if it isn't there. */
export function findQuote(quote: string, sources: Source[]): Quote | null {
  const q = bones(quote.trim().replace(/^["“'‘]+|["”'’]+$/g, "")).text;
  if (q.length < 8 || q.length > 1200) return null;
  for (const { sections, from } of sources) for (const s of sections) {
    const b = bonesOf(s);
    for (let i = b.text.indexOf(q); i >= 0; i = b.text.indexOf(q, i + 1)) {
      const start = b.at[i]!, last = b.at[i + q.length - 1]!;
      let end = last + 1;
      if (word(s.text[start - 1]) || word(s.text[end])) continue; // starts or stops in the middle of a word or number
      if (/[\d.]/.test(s.text[start]!) && /[-−–.]/.test(s.text[start - 1] ?? "") && !word(s.text[start - 2]) && /[-−–]/.test(s.text[start - 1]!) && !q.startsWith("-")) continue; // lost its minus sign
      if (/\d/.test(s.text[last]!) && /^\.\d/.test(s.text.slice(end))) continue; // cut a decimal short
      while (/[.)\]”"’%]/.test(s.text[end] ?? "") && end < last + 3) end++;
      return { text: s.text.slice(start, end), before: around(s.text, start, -1), after: around(s.text, end, 1), from, ...(s.title ? { section: s.title } : {}) };
    }
  }
  return null;
}
/** Up to about 220 characters beside the quote, cut at a word. */
function around(s: string, i: number, dir: -1 | 1): string {
  if (dir < 0) { const x = s.slice(Math.max(0, i - 220), i); return i > 220 ? `…${x.slice(x.indexOf(" ") + 1)}` : x; }
  const x = s.slice(i, i + 220); return i + 220 < s.length ? `${x.slice(0, x.lastIndexOf(" "))}…` : x;
}

const ONES = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
const TENS = "twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
/** Every number in the text, with written-out numbers up to ninety-nine turned into digits. */
export function numbersIn(s: string): Set<number> {
  const out = new Set<number>();
  for (const m of s.normalize("NFKC").matchAll(/\d+(?:[,\u2009\u202f ]\d{3}(?!\d))*(?:[.·]\d+)?|(?<!\d)\.\d+/g)) { out.add(Number(m[0].replace(/[,\u2009\u202f ]/g, "").replace("·", "."))); for (const p of m[0].split(/[\u2009\u202f ]/).filter((x) => !x.includes(","))) out.add(Number(p.replace("·", "."))); }
  const words = s.toLowerCase().split(/[^a-z]+/);
  words.forEach((w, i) => {
    const one = ONES.indexOf(w), ten = TENS.indexOf(w), next = ONES.indexOf(words[i + 1] ?? "");
    if (one >= 0) out.add(one);
    if (ten >= 0) { out.add((ten + 2) * 10); if (next > 0 && next < 10) out.add((ten + 2) * 10 + next); }
  });
  return out;
}
/** Numbers in the summary that the passages don't contain. Any at all means the summary says more than its evidence does. */
export function strayNumbers(value: string, quotes: string[]): number[] {
  const have = numbersIn(quotes.join(" \n "));
  return [...value.normalize("NFKC").matchAll(/\d+(?:,\d{3})*(?:\.\d+)?|(?<!\d)\.\d+/g)].map((m) => Number(m[0].replace(/,/g, ""))).filter((n) => !have.has(n));
}
