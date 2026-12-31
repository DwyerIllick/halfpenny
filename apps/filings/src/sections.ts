// Finds the parts of a filing (Item 1A Risk Factors and so on), so the reader can jump to them and code can match them between years.
import type { Block } from "./clean.ts";

export interface Section { key: string; title: string; from: number; /** One past the last block. */ to: number }
export interface OutlineEntry { block: number; title: string; level: 1 | 2 | 3 }

const ITEM = /^(?:part\s+([iv]+)\s*[,.:–—-]*\s*)?items?\s+(\d{1,2}(?:\.\d\d)?)\s*([a-z](?![a-z’']))?(?:\s*(?:\([a-z]\)|and|&)\s*\d*[a-z]?)?\s*[.:–—-]*\s*(.*)$/i;
const PART = /^parts?\s+(iv|iii|ii|i)\b\s*[.:–—-]*\s*(.*)$/i;
const NOTE = /^note\s+(\d{1,2})\s*[.:–—-]*\s*(.*)$/i;
const PLAIN_TITLES: Record<string, string> = {
  "1": "Business", "1A": "Risk Factors", "1B": "Unresolved Staff Comments", "1C": "Cybersecurity", "2": "Properties", "3": "Legal Proceedings", "4": "Mine Safety Disclosures", "5": "Market for the Company’s Stock", "6": "Selected Financial Data",
  "7": "Management’s Discussion and Analysis", "7A": "Market Risk", "8": "Financial Statements", "9": "Changes in and Disagreements with Accountants", "9A": "Controls and Procedures", "9B": "Other Information", "10": "Directors and Executive Officers", "11": "Executive Compensation", "12": "Ownership of the Company’s Stock", "13": "Related Transactions", "14": "Accountant Fees", "15": "Exhibits and Schedules", "16": "Form 10-K Summary",
};
/** Titles the rules prescribe. Some are long enough to look like a sentence. */
const KNOWN = /^(market for|management['’]?s discussion|quantitative and qualitative|changes in and disagreements|security ownership|certain relationships|directors|financial statements|disclosure regarding|exhibits?\b)/i, VERB = /\b(is|are|was|were|has|have|appears?|includes?|included|contains?|incorporated)\b/i;
/** Turns SHOUTED headings into ordinary ones, keeping short abbreviations. */
export function calm(s: string): string {
  const t = s.replace(/\n/g, " ").replace(/\s+/g, " ").replace(/\^\S+/g, "").trim();
  const u = t.replace(/\((?:unaudited|continued)\)/gi, ""); if (u !== u.toUpperCase() || !/[A-Z]{4}/.test(u)) return t;
  const small = new Set(["AND", "OF", "THE", "TO", "IN", "FOR", "ON", "BY", "WITH", "A", "AN", "OR", "FROM", "AT", "AS", "ABOUT"]), keep = new Set(["U.S.", "SEC", "GAAP", "IFRS", "II", "III", "IV", "AI", "LLC", "R&D", "U.K."]);
  return t.split(" ").map((w, i) => (keep.has(w) ? w : i && small.has(w) ? w.toLowerCase() : /[a-z]/.test(w) ? w : w.replace(/[A-Z][A-Z’']*/g, (x) => x[0] + x.slice(1).toLowerCase()))).join(" ");
}
const cut = (s: string, n = 110) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

export function sections(blocks: Block[], form = ""): { outline: OutlineEntry[]; sections: Section[] } {
  const quarterly = /^10-Q/.test(form), size = new Array<number>(blocks.length + 1).fill(0);
  for (let i = 0; i < blocks.length; i++) size[i + 1] = size[i]! + blocks[i]!.text.length;
  interface Found { at: number; key: string; title: string; named: boolean; order: number }
  const found: Found[] = []; let part = "", before = 0;
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i]!; if (b.k === "t" || b.k === "pre" || b.k === "img" || b.text.length > 260) continue;
    const text = b.text.replace(/^[^\w]+/, ""), p = text.match(PART), m = text.match(ITEM);
    if (p && (b.k === "h" || text.length < 60) && (!m || !m[2])) { part = p[1]!.toUpperCase(); continue; }
    if (!m) continue;
    const rest = m[4]!.trim(), shouted = /^ITEM/.test(text);
    // A sentence that merely mentions an item isn't a heading.
    if (b.k !== "h" && !(rest.length < 120 && (shouted || !rest || /^[A-Z[(]/.test(rest)) && !/\b(of this|see|above|below|herein|refer|incorporated by reference to)\b/i.test(text) && ((KNOWN.test(rest) && !VERB.test(rest)) || !/[a-z],? \w+ \w+ \w+ \w+ \w+ \w+ \w+ \w+[.;]$/.test(rest)))) continue;
    if (/^,|^(of|to|in|and|above|below)\b/.test(rest) || /\(?continued\)?\.?$/i.test(rest)) continue;
    if (m[1]) part = m[1].toUpperCase();
    const n = Number(m[2]), id = `${m[2]}${(m[3] ?? "").toUpperCase()}`.replace(/^0/, "");
    // "Item 14(a)(1)" is a piece of the item it follows, not a new one.
    if (/^items?\s+\d+[a-z]?\s*\([a-z]\)/i.test(text) && found.at(-1)?.key.split("-").at(-1) === id) continue;
    if (quarterly && !m[1] && n < before && part === "I" && n <= 1) part = "II"; // numbering starts again in Part II
    before = n;
    let title = rest; if (!title) { const next = blocks[i + 1]; if (next && next.k !== "t" && next.text.length < 160 && !ITEM.test(next.text)) title = next.text; }
    found.push({ at: i, key: quarterly ? `${part || "I"}-${id}` : id, title, named: !!rest, order: (quarterly && part === "II" ? 100 : 0) + n + (m[3] ? (m[3].toLowerCase().charCodeAt(0) - 96) / 30 : 0) });
  }
  // The table of contents lists every item too. The real heading is the one followed by a real amount of text.
  const ends = found.map((f, i) => size[found[i + 1]?.at ?? blocks.length]! - size[f.at]!);
  const best = new Map<string, number>();
  found.forEach((f, i) => { const had = best.get(f.key); if (had === undefined || (ends[had]! < 400 && ends[i]! >= ends[had]!) || (!found[had]!.named && f.named && ends[i]! >= 400 && i - had < 3)) best.set(f.key, i); });
  const chosen = [...best.values()].sort((a, b) => a - b), kept: Found[] = [];
  const firstBig = chosen.find((i) => ends[i]! >= 400 && found[i]!.order < 3);
  for (const i of chosen) { // keep the headings that run in order
    let f = found[i]!;
    if (firstBig !== undefined && i < firstBig && f.order > found[firstBig]!.order) { const later = found.findIndex((x, j) => j > firstBig && x.key === f.key); if (later < 0) continue; f = found[later]!; }
    kept.push(f);
  }
  kept.sort((a, b) => a.at - b.at);
  const label = (f: Found) => { const id = f.key.split("-").at(-1)!, own = calm(f.title).replace(/[.:]$/, ""), t = (f.named || quarterly || /^(20|40|6|8)/.test(form)) && /[A-Za-z]{3}/.test(own) ? own : ""; return `Item ${id}${t ? `. ${cut(t)}` : !/^(20|40|6|8)/.test(form) && !quarterly && PLAIN_TITLES[id] && !(id === "14" && !kept.some((k) => k.key === "15")) ? `. ${PLAIN_TITLES[id]}` : ""}`; };
  const usable = kept.length >= 3 || (/^8-K/.test(form) && kept.length > 0);
  let list: Section[] = usable ? kept.map((f, i) => ({ key: f.key, title: label(f), from: f.at, to: kept[i + 1]?.at ?? blocks.length })) : [];

  // Headings: the ones set larger than the text around them, or bold ones when there are few.
  const text = blocks.filter((b) => b.k === "p" && b.text.length > 200).map((b) => b.size).sort((a, b) => a - b), body = text[text.length >> 1] ?? 10, start = list[0]?.from ?? 0;
  const heads = blocks.flatMap((b, i) => (b.k === "h" && b.text.length <= 150 && i >= start && !ITEM.test(b.text) && !PART.test(b.text) && /[A-Za-z]{3}/.test(b.text) && !/^(\(|\$)|:$|\b(in millions|in thousands|signature|continued)\b/i.test(b.text) ? [{ i, b, note: NOTE.test(b.text), big: b.size >= body * 1.15, caps: b.text === b.text.toUpperCase() }] : []));
  const big = heads.filter((h) => h.big || h.note), caps = heads.filter((h) => h.caps || h.note);
  const main = big.length >= 4 && big.length <= 400 ? big : caps.length >= 4 && caps.length <= 250 ? caps : !list.length && caps.length > 250 ? caps.slice(0, 1200) : [];
  const mainSet = new Set(main.map((h) => h.i)), rest = heads.length <= 600 ? heads.filter((h) => !mainSet.has(h.i)) : [];
  const seen = new Map<string, number>(); for (const h of heads) seen.set(h.b.text, (seen.get(h.b.text) ?? 0) + 1);
  const outline: OutlineEntry[] = [
    ...list.map((s) => ({ block: s.from, title: s.title, level: 1 as const })),
    ...main.filter((h) => (seen.get(h.b.text) ?? 0) < 6).map((h) => ({ block: h.i, title: cut(calm(h.b.text)), level: (list.length ? 2 : 1) as 1 | 2 })),
    ...rest.filter((h) => (seen.get(h.b.text) ?? 0) < 6).map((h) => ({ block: h.i, title: cut(calm(h.b.text)), level: (list.length && !main.length ? 2 : list.length || main.length ? 3 : 1) as 1 | 2 | 3 })),
  ].sort((a, b) => a.block - b.block || a.level - b.level);
  if (!list.length) { // no numbered items: the main headings mark the sections
    const m = main.length ? main : heads.length <= 60 ? heads : [], used = new Set<string>();
    list = m.map((h, i) => ({ key: headingKey(h.b.text), title: cut(calm(h.b.text)), from: h.i, to: m[i + 1]?.i ?? blocks.length })).filter((s) => s.key && !used.has(s.key) && used.add(s.key));
  }
  // One item can hold most of a report, as when a bank puts everything under Item 15. Split it at its main headings.
  list = list.flatMap((s) => {
    const inside = s.to - s.from > 450 ? main.filter((h) => h.i > s.from + 3 && h.i < s.to && (seen.get(h.b.text) ?? 0) < 4) : []; if (inside.length < 3) return [s];
    const used = new Set<string>(), parts = inside.map((h) => ({ key: `${s.key}/${headingKey(h.b.text)}`, title: cut(calm(h.b.text)), from: h.i, to: 0 })).filter((x) => !used.has(x.key) && used.add(x.key));
    return [{ ...s }, ...parts].map((x, i, all) => ({ ...x, to: all[i + 1]?.from ?? s.to }));
  });
  if (!list.length || list[0]!.from > 0) list.unshift({ key: "start", title: "Opening pages", from: 0, to: list[0]?.from ?? blocks.length });
  return { outline, sections: list };
}
export const headingKey = (s: string) => s.toLowerCase().replace(/\^\S+/g, "").replace(/\b(19|20)\d\d\b/g, "").replace(/[^a-z]+/g, " ").trim();
export const sectionAt = (list: Section[], block: number): Section => list.findLast((s) => s.from <= block) ?? list[0]!;
/** The nearest heading above a block, for naming a passage more exactly than its section. */
export function headingAbove(blocks: Block[], block: number, stop: number): string | null {
  for (let i = block; i >= stop && i > block - 60; i--) { const b = blocks[i]!; if (b.k === "h" && b.text.length < 160 && !ITEM.test(b.text)) return calm(b.text); }
  return null;
}
