import type { Author, Column, Paper } from "./types.ts";

const initials = (g: string) => g.replace(/\./g, ". ").split(/\s+/).filter(Boolean).map((w) => w.split("-").map((x) => (x ? `${x[0]!.toUpperCase()}.` : "")).join("-")).join(" ");
// Databases often give given names as bare initials, such as "JM".
const spaced = (g: string) => (/^\p{Lu}{2,3}$/u.test(g) ? g.split("").map((c) => `${c}.`).join(" ") : g);
const end = (s: string) => (/[.!?]$/.test(s) ? s : `${s}.`);
const pages = (p?: string) => p?.replace(/\s*[-–]\s*/, "–");
const link = (p: Paper) => (p.doi ? `https://doi.org/${p.doi}` : p.own && !p.own.matched ? "" : p.url);

/** One citation, with *asterisks* around the parts that are set in italics. An asterisk that belongs to a title is written \\*. */
export function cite(paper: Paper, style: "apa" | "mla"): string {
  const p = { ...paper, title: paper.title.replace(/\*/g, "\\*"), venue: paper.venue.replace(/\*/g, "\\*") }, a = p.authors.map((x): Author => ({ family: x.family, given: spaced(x.given) })), title = p.title.replace(/\.$/, ""), venue = p.venue, url = link(p);
  if (style === "apa") {
    const one = (x: Author) => (x.given ? `${x.family}, ${initials(x.given)}` : x.family), l = a.map(one);
    const who = l.length > 20 ? `${l.slice(0, 19).join(", ")}, . . . ${l.at(-1)}` : l.length > 1 ? `${l.slice(0, -1).join(", ")}, & ${l.at(-1)}` : l[0] ?? "";
    const where = venue ? ` *${venue}${p.volume ? `, ${p.volume}*` : "*"}${p.issue ? `${p.volume ? "" : ", "}(${p.issue})` : ""}${p.pages ? `, ${pages(p.pages)}` : ""}.` : "";
    const name = p.preprint ? `${title} [Preprint].` : end(title);
    return `${who ? end(who) : name} (${p.year ?? "n.d."}).${who ? ` ${name}` : ""}${where}${url ? ` ${url}` : ""}`;
  }
  const first = a[0] ? (a[0].given ? `${a[0].family}, ${a[0].given}` : a[0].family) : "", who = a.length > 2 ? `${first}, et al.` : a.length === 2 ? `${first}, and ${`${a[1]!.given} ${a[1]!.family}`.trim()}.` : first && end(first);
  const parts = [venue && `*${venue}*`, p.volume && `vol. ${p.volume}`, p.issue && `no. ${p.issue}`, p.year && String(p.year), p.pages && `${/[-–]/.test(p.pages) ? "pp." : "p."} ${pages(p.pages)}`, url].filter(Boolean);
  return `${who ? `${who} ` : ""}“${end(title)}” ${parts.join(", ")}.`;
}

const TEX: Record<string, string> = { "\\": "\\textbackslash{}", "{": "\\{", "}": "\\}", "&": "\\&", "%": "\\%", $: "\\$", "#": "\\#", _: "\\_", "~": "\\textasciitilde{}", "^": "\\textasciicircum{}" };
const tex = (s: string) => s.replace(/\s+/g, " ").replace(/[\\{}&%$#_~^]/g, (c) => TEX[c]!);
export function bibtex(papers: Paper[]): string {
  const used = new Set<string>();
  return papers.map((p) => {
    const word = p.title.toLowerCase().split(/[^\p{L}\p{N}]+/u).find((w) => w.length > 3) ?? "paper";
    const base = `${p.authors[0]?.family ?? "anon"}${p.year ?? ""}${word}`.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]/g, "") || "paper"; let key = base;
    for (let i = 0; used.has(key); i++) key = base + (i < 26 ? String.fromCharCode(98 + i) : i); used.add(key);
    const type = p.preprint || !p.venue ? "misc" : p.labels.some((l) => /proceedings/.test(l)) ? "inproceedings" : "article";
    const f: [string, string | undefined, boolean?][] = [["title", p.title], ["author", p.authors.map((a) => (a.given ? tex(`${a.family}, ${spaced(a.given)}`) : `{${tex(a.family)}}`).replace(/\band\b/g, (w) => (a.given ? `{${w}}` : w))).join(" and ")], ["year", p.year ? String(p.year) : undefined], [type === "inproceedings" ? "booktitle" : type === "misc" ? "howpublished" : "journal", p.venue], ["volume", p.volume], ["number", p.issue], ["pages", p.pages?.replace(/\s*[-–]\s*/, "--")], ["doi", p.doi, true], ["url", link(p), true], ["note", [p.retracted && "Retracted", p.concern && "Its journal published an expression of concern", p.preprint && "Not peer reviewed"].filter(Boolean).join(". ")]];
    return `@${type}{${key},\n${f.filter(([, v]) => v).map(([k, v, raw]) => `  ${k} = {${raw ? v!.replace(/[{}\\\s]/g, "") : k === "title" ? `{${tex(v!)}}` : k === "author" ? v : tex(v!)}}`).join(",\n")}\n}`;
  }).join("\n\n") + "\n";
}

/** RIS, the plain format that Zotero, EndNote and Mendeley all open. Each line is a two-letter tag and a value. */
export function ris(papers: Paper[]): string {
  const flat = (s: string) => s.replace(/\s+/g, " ").trim();
  return papers.map((p) => {
    const [from, to] = (p.pages ?? "").split(/\s*[-–]\s*/, 2), type = p.preprint ? "UNPB" : p.labels.some((l) => /proceedings/.test(l)) ? "CPAPER" : p.venue ? "JOUR" : "GEN";
    const lines: [string, string | undefined | false][] = [["TY", type], ...p.authors.map((a): [string, string] => ["AU", a.given ? `${a.family}, ${spaced(a.given)}` : a.family]), ["TI", p.title], ["T2", p.venue], ["PY", p.year ? String(p.year) : ""], ["VL", p.volume], ["IS", p.issue], ["SP", from], ["EP", to], ["DO", p.doi], ["UR", link(p)], ["AB", p.abstract], ["N1", p.retracted && "Retracted"], ["N1", p.concern && "Its journal published an expression of concern"], ["N1", p.preprint && "Not peer reviewed"]];
    return `${lines.filter(([, v]) => v).map(([k, v]) => `${k}  - ${flat(v as string)}`).join("\r\n")}\r\nER  - \r\n`;
  }).join("\r\n");
}

/** Quotes a cell and stops spreadsheets from running it: text that starts like a formula gets a leading apostrophe. */
export function csvCell(v: unknown): string {
  let s = String(v ?? "").replace(/\r\n?/g, "\n");
  if (/^[\s\u0000-\u001f\ufeff]*[=+\-@\t\r＝＋－＠]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}
export function csv(papers: Paper[], columns: Column[]): string {
  const who = (p: Paper) => p.authors.map((a) => `${a.given} ${a.family}`.trim()).join("; "), row = (c: unknown[]) => c.map(csvCell).join(",");
  const lines = papers.map((p) => row([p.title, who(p), p.year ?? "", p.venue, p.doi ?? "", link(p), [p.retracted && "Retracted", p.concern && "Formal warning from its journal", p.preprint && "Not yet peer reviewed"].filter(Boolean).join(". "), p.read === "full" ? "Full text" : p.read === "abstract" ? "Abstract only" : "Not read", ...columns.flatMap((c) => { const x = p.cells[c.id]; return x ? [x.value, x.label ? `Labelled by ${x.label}` : x.quotes.map((q) => `“${q.text}”`).join(" ")] : ["Not found", ""]; })]));
  return `\ufeff${row(["Title", "Authors", "Year", "Published in", "DOI", "Link", "Status", "What was read", ...columns.flatMap((c) => [c.title, `${c.title}: passage from the paper`])])}\r\n${lines.join("\r\n")}\r\n`;
}
