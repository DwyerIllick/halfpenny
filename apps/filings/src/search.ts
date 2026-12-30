// Picks the parts of a filing that bear on a question, so only those are sent to Claude.
import type { Block } from "./clean.ts";
import { sectionAt, type Section } from "./sections.ts";

const STOP = new Set("a an the and or but if of to in on for by with from as at is are was were be been being it its this that these those they their them we our us you your i my me he she his her not no nor so than then there here when where which who whom whose what why how do does did done can could will would should may might must shall have has had having about into over under between during after before above below again any all each both more most other some such only own same too very just also company companies tell explain mean means meaning filing report say says does's please give show".split(" "));
const stem = (w: string) => w.replace(/['’]s$/, "").replace(/(ies)$/, "y").replace(/(sses|shes|ches|xes)$/, (m) => m.slice(0, -2)).replace(/([^su])s$/, "$1").replace(/(ing|ed)$/, (m, _a, i: number) => (i > 3 ? "" : m));
export const words = (s: string): string[] => (s.toLowerCase().match(/[a-z][a-z'’&-]*[a-z]|\d{4}|[a-z]/g) ?? []).flatMap((w) => (w.includes("-") ? [w.replace(/-/g, ""), ...w.split("-")] : [w])).filter((w) => w.length > 1 && !STOP.has(w)).map(stem);

/** Everyday words and what filings call the same thing. */
const ALSO: [RegExp, string][] = [
  [/\b(sales?|revenues?|sell|sells|turnover)\b/i, "revenue sales net"], [/\b(profits?|profitable|earn(s|ings)?|money|losing|loss(es)?|bottom line)\b/i, "net income loss operating profit margin"],
  [/\bmargins?\b/i, "gross margin percentage operating"], [/\b(debts?|owes?|borrow\w*|loans?|bonds?|leverage)\b/i, "debt notes borrowings term maturity credit facility interest principal"], [/\b(cash|liquidity|runway|afford)\b/i, "cash liquidity equivalents capital resources operating activities"],
  [/\b(risks?|dangers?|threats?|worr\w+|wrong)\b/i, "risk adversely affect materially"], [/\b(compet\w+|rivals?)\b/i, "competition competitors competitive"], [/\b(lawsuits?|sued|suing|legal|court|litigation)\b/i, "legal proceedings litigation claims court"],
  [/\b(pay|paid|salary|salaries|compensation|bonus)\b/i, "compensation salary stock awards executive"], [/\b(boss|ceo|executives?|directors?|board|management team)\b/i, "chief executive officer director board"], [/\b(tax(es)?)\b/i, "income taxes effective tax rate provision"],
  [/\b(dividends?|buybacks?|repurchas\w+|shareholders?)\b/i, "dividend repurchase shares common stock"], [/\b(employees?|staff|workers?|layoffs?|headcount|people)\b/i, "employees human capital workforce headcount restructuring"], [/\b(customers?|clients?|buyers?)\b/i, "customers concentration percent revenue"],
  [/\b(suppl(y|ier|iers)|factor(y|ies)|manufactur\w+)\b/i, "suppliers manufacturing supply components"], [/\b(tariffs?|trade|china|countr(y|ies)|abroad|foreign|geograph\w+|region\w*)\b/i, "tariffs trade international geographic region china foreign currency"], [/\b(grow\w*|increas\w*|declin\w*|fall\w*|fell|drop\w*|chang\w*)\b/i, "increase decrease compared prior primarily"],
  [/\b(hack\w*|cyber\w*|security|breach\w*|data)\b/i, "cybersecurity security incident data breach"], [/\b(ai|artificial)\b/i, "artificial intelligence ai"], [/\b(accounting|estimates?|judg\w+|audit\w*)\b/i, "critical accounting estimates audit auditor internal control"], [/\b(outlook|future|expect\w*|guidance|forecast\w*|plans?)\b/i, "expect outlook future anticipate"],
  [/\b(goodwill|impair\w*|acqui\w+|bought|merger|buy)\b/i, "goodwill impairment acquisition acquired purchase intangible"], [/\b(rent|leases?|property|properties|offices?|stores?)\b/i, "lease properties facilities square feet"], [/\b(r&d|research|develop\w*)\b/i, "research development expense"], [/\b(segments?|divisions?|business(es)?|makes? money|products?|does)\b/i, "segment business products services"],
];
/** Sections that usually answer a kind of question. */
const PLACES: [RegExp, RegExp][] = [
  [/\brisks?|threat|danger|worr/i, /risk factors/i], [/lawsuit|sued|legal|litigation|court/i, /legal proceedings|litigation|contingenc/i], [/what (does|do) .* (do|make|sell)|business model|make.* money/i, /\bbusiness\b|overview/i],
  [/grow|profit|margin|revenue|sales|perform/i, /management.s discussion|results of operations/i], [/\bpay|compensation|salary/i, /compensation/i], [/cyber|hack/i, /cybersecurity/i], [/audit|internal control/i, /controls and procedures|audit/i],
];

export interface Part { from: number; to: number; section: Section }
export class Index {
  private readonly counts: Map<string, number>[];
  private readonly df = new Map<string, number>();
  private readonly length: number[];
  private readonly average: number;
  private readonly blocks: Block[];
  private readonly sections: Section[];
  constructor(blocks: Block[], sections: Section[]) {
    this.blocks = blocks; this.sections = sections;
    this.counts = blocks.map((b) => { const m = new Map<string, number>(); for (const w of words(b.text)) m.set(w, (m.get(w) ?? 0) + 1); for (const w of m.keys()) this.df.set(w, (this.df.get(w) ?? 0) + 1); return m; });
    this.length = this.counts.map((m) => [...m.values()].reduce((a, b) => a + b, 0)); this.average = this.length.reduce((a, b) => a + b, 0) / Math.max(1, blocks.length);
  }
  scores(query: string, extra = ""): Float64Array {
    const weight = new Map<string, number>(); for (const w of words(extra)) weight.set(w, 0.35); for (const w of words(query)) weight.set(w, 1);
    const out = new Float64Array(this.blocks.length), n = this.blocks.length;
    for (const [w, k] of weight) {
      const df = this.df.get(w); if (!df) continue; const idf = Math.log(1 + (n - df + 0.5) / (df + 0.5));
      for (let i = 0; i < n; i++) { const tf = this.counts[i]!.get(w); if (tf) out[i]! += k * idf * (tf * 2.2) / (tf + 1.2 * (0.25 + 0.75 * this.length[i]! / this.average)); }
    }
    return out;
  }
  /** The most relevant stretches of the filing for a question, in reading order, within `budget` characters. */
  pick(question: string, budget: number, avoid?: { from: number; to: number }, ignore = ""): Part[] {
    // The company's own name is on every page, so it says nothing about where to look.
    for (const w of ignore.split(/[^A-Za-z]+/)) if (w.length > 2) question = question.replace(new RegExp(`\\b${w}(['’]s)?\\b`, "gi"), " ");
    const extra = ALSO.filter(([r]) => r.test(question)).map(([, w]) => w).join(" "), score = this.scores(question, extra), liked = PLACES.filter(([r]) => r.test(question)).map(([, r]) => r);
    const start = this.sections[0]?.key === "start" ? this.sections[0]!.to : 0;
    for (let i = 0; i < score.length; i++) {
      const b = this.blocks[i]!; if (!score[i]) continue;
      if (b.k === "h") { for (let k = 1; k <= 3 && i + k < score.length && this.blocks[i + k]!.k !== "h"; k++) score[i + k]! += score[i]! * 0.5; score[i]! *= 0.3; }
      if (liked.some((r) => r.test(sectionAt(this.sections, i).title))) score[i]! *= 1.35;
      if (i < start) score[i]! *= 0.3; // cover page and table of contents
      if (b.k === "t" && /how much|how many|money|revenue|sales|profit|debt|cash|grow|margin|\bpay/i.test(question)) score[i]! *= 1.3;
      if (b.text.length < 60 || (b.k === "li" && b.text.length < 90)) score[i]! *= 0.6;
    }
    const order = [...score.keys()].filter((i) => score[i]! > 0 && !(avoid && i >= avoid.from && i <= avoid.to)).sort((a, b) => score[b]! - score[a]!), top = score[order[0]!] ?? 0, taken = new Set<number>(); let used = 0;
    const take = (i: number) => { const b = this.blocks[i]; if (!b || taken.has(i) || (avoid && i >= avoid.from && i <= avoid.to)) return; const size = Math.min(b.text.length, 6000); if (used + size > budget) return; taken.add(i); used += size; };
    for (const i of order) {
      if (used > budget * 0.95 || score[i]! < top * 0.18) break;
      take(i);
      // Bring the words that make it readable: the heading above, and the sentence that introduces a table.
      for (let k = i - 1; k >= Math.max(0, i - 3); k--) { if (this.blocks[k]!.k === "h") { take(k); break; } if (this.blocks[i]!.k === "t" || this.blocks[i]!.k === "li") take(k); }
      if (/:$/.test(this.blocks[i]!.text)) take(i + 1);
    }
    const parts: Part[] = [];
    for (const i of [...taken].sort((a, b) => a - b)) { const last = parts.at(-1), section = sectionAt(this.sections, i); if (last && last.to === i - 1 && last.section === section) last.to = i; else parts.push({ from: i, to: i, section }); }
    return parts;
  }
}
