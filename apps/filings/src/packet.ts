// Builds what Claude is given. Everything from a filing is labelled by paragraph and wrapped in tags, and only the parts that matter are sent.
import type { Block } from "./clean.ts";
import { compare, describe, matchSection, narrow, type Comparison, type Span } from "./compare.ts";
import { describeFiling, type Filing } from "./forms.ts";
import { normal, QuoteFinder } from "./quotes.ts";
import { Index, type Part } from "./search.ts";
import { headingAbove, sectionAt, sections, type OutlineEntry, type Section } from "./sections.ts";
import type { Read } from "./types.ts";

/** `doc` is the file that was read: the report itself, or one of its attachments. */
export interface Loaded { filing: Filing; doc: string; company: string; blocks: Block[]; sections: Section[]; outline: OutlineEntry[]; finder: QuoteFinder; index: Index }
export function load(filing: Filing, company: string, blocks: Block[], form = filing.form, doc = filing.doc): Loaded {
  const s = sections(blocks, form); let finder: QuoteFinder | undefined, index: Index | undefined;
  return { filing, doc, company, blocks, ...s, get finder() { return (finder ??= new QuoteFinder(blocks)); }, get index() { return (index ??= new Index(blocks, s.sections)); } };
}
/** Angle brackets are swapped for look-alikes, so text in a filing can't close the tags around it. */
export const safe = (s: string) => s.replace(/</g, "‹").replace(/>/g, "›").replace(/\[\[/g, "[").replace(/\]\]/g, "]");
const line = (side: string, b: Block, i: number, max = 6000) => `[${side}${i}] ${b.k === "t" ? "(table)\n" : b.k === "h" ? "(heading) " : ""}${safe(b.text.length > max ? `${b.text.slice(0, max)} (cut short here)` : b.text)}`;
export const lines = (d: Loaded, from: number, to: number, side = "c", max?: number) => d.blocks.slice(from, to + 1).map((b, k) => ({ b, i: from + k })).filter(({ b }) => b.k !== "img").map(({ b, i }) => line(side, b, i, max)).join("\n");
export const where = (d: Loaded, block: number) => { const s = sectionAt(d.sections, block), h = headingAbove(d.blocks, block, s.from); return h && h !== s.title && !s.title.endsWith(h) ? `${s.title}, under “${h}”` : s.title; };
/** What a report is called, saying so when it is only an attachment. */
export const titleOf = (d: { filing: Filing; doc?: string }) => `${d.doc && d.doc !== d.filing.doc ? `Attachment ${d.doc} of the ` : ""}${describeFiling(d.filing)}`;
const header = (d: Loaded) => `<report>\nCompany: ${safe(d.company)}\nReport: ${titleOf(d)}\nFiled with the SEC: ${d.filing.filed}\nToday: ${new Date().toISOString().slice(0, 10)}\n</report>`;
const ask = (q: string, fallback: string) => `<question>\n${safe(q) || fallback}\n</question>`;
const reads = (d: Loaded, parts: Part[], side: "c" | "e" = "c"): Read[] => { const out: Read[] = []; for (const p of parts) if (!out.some((r) => r.title === p.section.title)) out.push({ side, block: p.from, title: p.section.title }); return out; };
export const written = (d: Loaded, parts: Part[], side = "c") => parts.map((p) => `(${safe(p.section.title)})\n${lines(d, p.from, p.to, side)}`).join("\n\n");
export const outlineText = (d: Loaded, max = 3000) => `<outline>\n${safe(d.outline.filter((o) => o.level < 3).map((o) => `${"  ".repeat(o.level - 1)}${o.title}`).join("\n").slice(0, max) || d.sections.map((s) => s.title).join("\n").slice(0, max))}\n</outline>`;
const figuresTag = (f: string) => (f ? `<figures note="Yearly figures from SEC's structured data, for background. They are not quotable text.">\n${f}\n</figures>` : "");

/** A few paragraphs either side of the passage, stopping at the edges of its section where possible. */
function around(d: Loaded, p: Span, budget: number): Span {
  let from = p.from, to = p.to, used = 0; const s = sectionAt(d.sections, p.from);
  const size = (i: number) => Math.min(6000, d.blocks[i]?.text.length ?? Infinity);
  for (let step = 0; step < 14; step++) {
    if (from > s.from && used + size(from - 1) <= budget) used += size(--from);
    if (to < Math.max(s.to, p.to + 1) - 1 && used + size(to + 1) <= budget) used += size(++to);
  }
  return { from, to };
}
export interface Passage extends Span { text: string }
/** Uses the reader's exact selection when it really is in those paragraphs, and otherwise the whole paragraphs. `to` is included. */
export function passage(d: Loaded, from: number, to: number, picked: string): Passage {
  const whole = d.blocks.slice(from, to + 1).map((b) => b.text).join("\n"), clean = (s: string) => normal(s).replace(/[•●]/g, ""), mine = clean(picked);
  return { from, to, text: mine.length > 1 && clean(whole).includes(mine) ? picked.trim() : whole };
}
export function passageFirst(d: Loaded, p: Passage, question: string): { prompt: string; read: Read[] } {
  const a = around(d, p, 5000);
  return { prompt: [header(d), `<passage where="${safe(where(d, p.from)).replace(/"/g, "'")}" paragraphs="c${p.from} to c${p.to}">\n${safe(p.text)}\n</passage>`, `<filing note="The highlighted paragraphs and the ones around them">\n${lines(d, a.from, a.to)}\n</filing>`, ask(question, "What does the highlighted passage mean, and why does it matter for this company?")].join("\n"), read: [] };
}
export function passageMore(d: Loaded, p: Passage, question: string, first: string, figures: string, older: { d: Loaded; c: Comparison } | null): { prompt: string; read: Read[] } {
  const a = around(d, p, 9000), parts = d.index.pick(`${question} ${p.text.slice(0, 1500)}`, 14_000, a, d.company);
  const old = older ? describe(older.c, d.blocks, older.d.blocks, 9000, safe) : null, same = older?.c.changes.length && !old?.text;
  return {
    prompt: [header(d), figuresTag(figures), `<passage where="${safe(where(d, p.from)).replace(/"/g, "'")}" paragraphs="c${p.from} to c${p.to}">\n${safe(p.text)}\n</passage>`,
      `<filing note="The highlighted paragraphs and the ones around them">\n${lines(d, a.from, a.to)}\n</filing>`, parts.length ? `<context note="Other parts of the same report on the same subject">\n${written(d, parts)}\n</context>` : "",
      old?.text ? `<earlier_filing note="How this passage differs from the report for ${older!.d.filing.period}, worked out by comparing the two texts">\n${old.text}\n</earlier_filing>` : same ? `<earlier_filing>The passage is essentially word for word the same as in the report for ${older!.d.filing.period}, apart from dates.</earlier_filing>` : "",
      ask(question, "What does the highlighted passage mean, and why does it matter for this company?"), `<first_answer>\n${first || "(The first answer didn't finish, so cover the basics too.)"}\n</first_answer>`].filter(Boolean).join("\n"),
    read: [{ side: "c", block: p.from, title: sectionAt(d.sections, p.from).title }, ...reads(d, parts), ...(older?.c.changes.length ? [{ side: "e" as const, block: older.c.changes.find((x) => x.was !== null)?.was ?? 0, title: `The same passage in the report for ${older.d.filing.period.slice(0, 4)}` }] : [])].filter((r, i, all) => all.findIndex((x) => x.title === r.title && x.side === r.side) === i) as Read[],
  };
}
export function questionPacket(d: Loaded, question: string, budget: number, figures: string, first?: string): { prompt: string; read: Read[] } {
  const parts = d.index.pick(question, budget, undefined, d.company), general = parts.length < 3 ? opening(d, budget / 2) : [], all = [...parts, ...general.filter((g) => !parts.some((p) => p.from <= g.to && p.to >= g.from))].sort((a, b) => a.from - b.from);
  return { prompt: [header(d), outlineText(d), figuresTag(figures), `<filing note="Parts of the report chosen for this question">\n${written(d, all)}\n</filing>`, ask(question, "What is this report about?"), first === undefined ? "" : `<first_answer>\n${first || "(The first answer didn't finish, so cover the basics too.)"}\n</first_answer>`].filter(Boolean).join("\n"), read: reads(d, all) };
}
/** For questions with no useful search words, such as "summarize this": the start of each main section, shared out evenly. */
function opening(d: Loaded, budget: number): Part[] {
  const main = d.sections.filter((s) => s.to - s.from > 3 && s.key !== "start").sort((a, b) => (b.to - b.from) - (a.to - a.from)).slice(0, 6), use = main.length ? main : d.sections.slice(0, 1), each = budget / Math.max(1, use.length);
  return use.sort((a, b) => a.from - b.from).map((section) => { let to = section.from, n = 0; while (to < section.to - 1 && n + d.blocks[to + 1]!.text.length < each) n += d.blocks[++to]!.text.length; return { from: section.from, to, section }; });
}
export interface Compared { comparison: Comparison; title: string; now: Span; was: Span | null }
/** Compares one section, or only the paragraphs in `span`, with the matching part of the earlier report. */
export function compareSpan(d: Loaded, old: Loaded, span: { section: Section } | { passage: Span }): Compared {
  const section = "section" in span ? span.section : sectionAt(d.sections, span.passage.from), other = matchSection(section, old.sections);
  const now = "section" in span || !other ? { from: section.from, to: section.to } : { from: section.from, to: Math.max(section.to, span.passage.to) }, was = other ? { from: other.from, to: other.to } : "passage" in span ? { from: 0, to: old.blocks.length } : null;
  if (!was) return { comparison: { changes: [], counts: { same: 0, reworded: 0, added: 0, removed: 0, minor: 0, moved: 0 } }, title: section.title, now, was };
  const c = compare(d.blocks, now, old.blocks, was);
  return { comparison: "passage" in span ? narrow(c, span.passage) : c, title: section.title, now, was };
}
export function changesPacket(d: Loaded, old: Loaded, x: Compared, question: string, budget: number, figures: string, first?: string): string {
  const { text, left } = describe(x.comparison, d.blocks, old.blocks, budget, safe), n = x.comparison.counts;
  return [header(d), figuresTag(figures), `<compared>\nPart: ${safe(x.title)}\nEarlier report: ${describeFiling(old.filing)}\nParagraphs and tables: ${n.same} unchanged, ${n.reworded} reworded, ${n.added} added, ${n.removed} removed, ${n.moved} moved to or from another part, ${n.minor} with only dates or numbering changed.${left ? `\n${left} smaller changes are left out below for length.` : ""}\n</compared>`,
    `<changes>\n${text || "(No changes beyond dates and numbering.)"}\n</changes>`, ask(question, "Which of these changes matter, and why?"), first === undefined ? "" : `<first_answer>\n${first || "(The first answer didn't finish, so cover the basics too.)"}\n</first_answer>`].filter(Boolean).join("\n");
}
export function followPacket(d: Loaded, question: string, talk: string, p: Passage | null, figures: string, old: { d: Loaded; x: Compared } | null): { prompt: string; read: Read[] } {
  const parts = d.index.pick(`${question} ${p ? p.text.slice(0, 400) : ""}`, 16_000, p ?? undefined, d.company);
  return { prompt: [header(d), outlineText(d, 1500), figuresTag(figures), p ? `<passage paragraphs="c${p.from} to c${p.to}">\n${lines(d, p.from, p.to)}\n</passage>` : "", `<filing note="Parts of the report chosen for this question">\n${written(d, parts)}\n</filing>`, old ? `<changes note="Differences from the report for ${old.d.filing.period}">\n${describe(old.x.comparison, d.blocks, old.d.blocks, 12_000, safe).text}\n</changes>` : "", `<conversation>\n${talk}\n</conversation>`, ask(question, question)].filter(Boolean).join("\n"), read: reads(d, parts) };
}
