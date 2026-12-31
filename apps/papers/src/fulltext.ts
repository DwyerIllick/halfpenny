import { parseDocument } from "htmlparser2";
import type { Section } from "./types.ts";

type Node = { type: string; name?: string; data?: string; attribs?: Record<string, string>; children?: Node[] };
const SKIP = new Set(["table-wrap", "fig", "fig-group", "disp-formula", "ref-list", "supplementary-material", "table-wrap-foot", "graphic", "media", "tex-math", "object-id"]);
const BLOCK = new Set(["p", "title", "list-item", "disp-quote", "sec"]);
const BACK = /^(supplement|acknowledg|abbreviation|author.{0,3} contribution|contributor|institutional review|informed consent|data (?:availability|sharing)|availability of|conflicts? of|competing|declaration|funding|financial|footnote|associated data|ethic|disclosure|publisher|references|about the author)/i;
/** Who paid and who might gain. Kept apart from the rest of the back matter, because readers ask for it. */
const MONEY = /fund|financ|competing|conflicts? of|declaration|disclos|acknowledg|\bcoi\b|support/i;
export const PAID = "Funding and interests";
const tidy = (s: string) => s.replace(/[[(]\s*(?:[,;–-]\s*)*[\])]/g, "").replace(/\s+([.,;:)])/g, "$1").replace(/\s+/g, " ").trim();

/** Reads an article in JATS, the XML format journals use, into sections. References, tables and figures are left out. */
export function jatsSections(xml: string): Section[] {
  const root = parseDocument(xml, { xmlMode: true, decodeEntities: true }) as unknown as Node;
  const find = (n: Node, name: string): Node | undefined => { for (const c of n.children ?? []) { if (c.name === name) return c; const f = find(c, name); if (f) return f; } return undefined; };
  const text = (n: Node): string => {
    if (n.type === "text" || n.type === "cdata") return n.data ?? (n.children ?? []).map(text).join("");
    if (!n.children || SKIP.has(n.name ?? "") || (n.name === "xref" && n.attribs?.["ref-type"] === "bibr")) return "";
    const t = n.children.map(text).join(""); return BLOCK.has(n.name ?? "") ? ` ${t} ` : t;
  };
  const titleOf = (n: Node) => { const x = n.children?.find((c) => c.name === "title"); return x ? tidy(text(x)) : ""; };
  const out: Section[] = [], body = find(root, "body"), stray: string[] = [];
  for (const c of body?.children ?? []) {
    if (c.name !== "sec") { stray.push(text(c)); continue; }
    const title = c.children?.find((x) => x.name === "title"), t = tidy((c.children ?? []).filter((x) => x !== title).map(text).join(" "));
    const name = title ? tidy(text(title)).replace(/^[\d.]+\s*/, "") : ""; if (t && !BACK.test(name)) out.push({ title: name, text: t });
  }
  const money: string[] = [], keep = (n: Node) => { for (const c of n.children ?? []) {
    if (c.name === "body" || c.name === "ref-list") { if (c.name === "body") for (const x of c.children ?? []) if (x.name === "sec" && MONEY.test(titleOf(x)) && BACK.test(titleOf(x))) money.push(tidy(text(x))); continue; }
    const kind = `${c.attribs?.["fn-type"] ?? ""} ${c.attribs?.["notes-type"] ?? ""} ${c.attribs?.["sec-type"] ?? ""} ${titleOf(c)}`;
    if (c.name === "funding-statement" || c.name === "ack" || (["fn", "notes", "sec"].includes(c.name ?? "") && MONEY.test(kind))) money.push(tidy(text(c))); else keep(c);
  } };
  keep(root); const paid = [...new Set(money)].filter((x, i, l) => x && !l.some((y, k) => k !== i && y.includes(x) && (y !== x || k < i))).join(" ");
  if (paid) out.push({ title: PAID, text: paid.slice(0, 4000) });
  const loose = tidy(stray.join(" ")); if (loose) out.unshift({ title: "", text: loose });
  return out;
}

const HEADING = /^\s*(?:(?:\d+|[IVX]+)\.?\d*\.?\s+)?(abstract|introduction|background|related work|(?:materials? and |data and )?methods?|methodology|(?:data|study design|experimental (?:setup|design)|experiments?|participants)|results(?: and discussion)?|findings|evaluation|discussion|limitations?|threats to validity|conclusions?(?: and [a-z ]+)?|references|bibliography|acknowledge?ments?|funding(?: (?:statement|sources?|information))?|(?:conflicts?|declarations?) of (?:competing )?interests?|competing interests?|disclosures?|appendix)\s*:?\s*$/i;
/** Splits text taken from a PDF at lines that look like headings, and stops at the reference list. */
export function pdfSections(text: string): Section[] {
  const out: Section[] = []; let now: Section = { title: "", text: "" }, seen = 0;
  const push = () => { if (BACK.test(now.title) && !MONEY.test(now.title)) return; const t = now.text.replace(/(\p{L})[-\u00ad]\n(\p{Ll})/gu, "$1$2").replace(/\s+/g, " ").trim(); if (t) out.push(BACK.test(now.title) ? { title: PAID, text: t.slice(0, 2000) } : { title: now.title, text: t }); };
  for (const line of text.replace(/\r/g, "").split("\n")) {
    const h = line.length < 60 && line.match(HEADING); seen += line.length + 1;
    if (h && /^(references|bibliography)$/i.test(h[1]!) && seen > text.length * 0.3) break;
    if (h) { push(); now = { title: h[1]![0]!.toUpperCase() + h[1]!.slice(1).toLowerCase(), text: "" }; } else now.text += `${line}\n`;
  }
  push(); return out;
}

export class PdfError extends Error {}
/** Reads a PDF's text on this computer. Nothing is sent anywhere. */
export async function pdfText(data: Uint8Array, maxPages = 200): Promise<string> {
  const { getDocumentProxy } = await import("unpdf");
  const pdf = await getDocumentProxy(new Uint8Array(data)).catch((e: Error) => { throw new PdfError(/password/i.test(`${e.name} ${e.message}`) ? "That PDF is locked with a password, so its text can't be read." : "That file couldn't be read as a PDF."); });
  try {
    let out = "";
    for (let n = 1; n <= Math.min(pdf.numPages, maxPages); n++) {
      const page = await pdf.getPage(n), c = await page.getTextContent();
      for (const i of c.items as { str?: string; hasEOL?: boolean }[]) if (typeof i.str === "string") out += i.str + (i.hasEOL ? "\n" : "");
      out += "\n"; page.cleanup();
    }
    return out;
  } finally { await pdf.loadingTask?.destroy(); }
}

const cut = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, s.lastIndexOf(" ", n))} …`);
const sentencesNear = (s: string, re: RegExp, n: number) => { const i = s.search(re); if (i < 0) return ""; const start = Math.max(0, s.lastIndexOf(". ", i) + 1); return cut(s.slice(start).trim(), n); };
/** The parts of a long paper that answer the table's questions, so each run stays small. */
export function excerpt(sections: Section[], budget = 9000): string {
  const total = sections.reduce((n, s) => n + s.text.length, 0), show = (t: string, x: string) => (x ? `[${t || "Text"}]\n${x}` : "");
  if (total <= budget) return sections.map((s) => show(s.title, s.text)).join("\n\n");
  const is = (re: RegExp) => sections.filter((s) => re.test(s.title)), used = new Set<Section>(), parts: string[] = [];
  const take = (list: Section[], n: number) => { const l = list.filter((s) => !used.has(s)); for (const s of l) { used.add(s); parts.push(show(s.title, cut(s.text, Math.floor(n / l.length)))); } };
  take(is(/method|participant|material|design|experiment|setup|^data/i), budget * 0.33);
  take(is(/result|finding|evaluation/i), budget * 0.4);
  if (parts.length < 2) take(sections.filter((s) => s.text.length > 400), budget * 0.6);
  for (const s of sections) { const x = sentencesNear(s.text, /\blimitations?\b|threats to validity/i, 1400); if (x) { parts.push(show(`${s.title || "Text"}, on limits`, x)); break; } }
  take(is(/conclu/i), budget * 0.12);
  return cut(parts.filter(Boolean).join("\n\n"), budget + 1200);
}
/** The passages of a paper that share the most words with a question. */
export function passagesFor(sections: Section[], words: string[], n = 2, size = 700, least = 2): string[] {
  const pieces = sections.flatMap((s) => { const out: string[] = []; for (let i = 0; i < s.text.length; i += size) out.push(s.text.slice(i ? s.text.lastIndexOf(" ", i) + 1 : 0, i + size)); return out; });
  return pieces.map((t, i) => { const l = t.toLowerCase(); return { t, i, k: words.filter((w) => l.includes(w)).length }; }).filter((x) => x.k >= Math.min(least, words.length)).sort((a, b) => b.k - a.k || a.i - b.i).slice(0, n).map((x) => x.t);
}
