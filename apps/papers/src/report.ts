// A written report as a Word file: the answer, how the studies split, the table, the passages and the references.
import { crc32, deflateRawSync } from "node:zlib";
import { cite } from "./cite.ts";
import { list, SIDES, splitOf } from "./evidence.ts";
import type { Answer, Column, Paper, Thread, Wide } from "./types.ts";

// ---------- a Word file is a zip of XML ----------
/** A minimal zip. */
export function zip(files: [string, string][]): Buffer {
  const parts: Buffer[] = [], index: Buffer[] = []; let at = 0;
  for (const [name, text] of files) {
    const raw = Buffer.from(text, "utf8"), body = deflateRawSync(raw), n = Buffer.from(name), head = Buffer.alloc(30), entry = Buffer.alloc(46);
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(0x800, 6); head.writeUInt16LE(8, 8); head.writeUInt16LE(0x21, 12); head.writeUInt32LE(crc32(raw), 14); head.writeUInt32LE(body.length, 18); head.writeUInt32LE(raw.length, 22); head.writeUInt16LE(n.length, 26);
    entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(20, 4); head.copy(entry, 6, 4, 30); entry.writeUInt32LE(at, 42);
    parts.push(head, n, body); index.push(entry, n); at += 30 + n.length + body.length;
  }
  const dir = Buffer.concat(index), end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, dir, end]);
}
/** Text for XML, without the characters XML can't hold. */
const esc = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const run = (s: string, style = "") => (s ? `<w:r>${style ? `<w:rPr>${style}</w:rPr>` : ""}<w:t xml:space="preserve">${esc(s)}</w:t></w:r>` : "");
/** **bold** and *italics*. `\*` is a plain asterisk. */
export function runs(s: string, base = ""): string {
  return s.replace(/\\\*/g, "\u0001").split(/(\*\*[^*]+\*\*|\*[^*]+\*)/).map((x) => { const b = /^\*\*(.+)\*\*$/.exec(x), i = /^\*(.+)\*$/.exec(x), back = (y: string) => y.replaceAll("\u0001", "*"); return b ? run(back(b[1]!), `<w:b/>${base}`) : i ? run(back(i[1]!), `<w:i/>${base}`) : run(back(x), base); }).join("");
}
const para = (inner: string, style = "", more = "") => `<w:p>${style || more ? `<w:pPr>${style ? `<w:pStyle w:val="${style}"/>` : ""}${more}</w:pPr>` : ""}${inner}</w:p>`;
const SMALL = '<w:sz w:val="17"/>';
function grid(rows: string[][], widths: number[]): string {
  const cell = (s: string, i: number, head: boolean) => `<w:tc><w:tcPr><w:tcW w:w="${widths[i]}" w:type="dxa"/>${head ? '<w:shd w:val="clear" w:color="auto" w:fill="EDE6E0"/>' : ""}</w:tcPr>${para(head ? run(s, `<w:b/>${SMALL}`) : runs(s, SMALL), "", '<w:spacing w:before="40" w:after="40"/>')}</w:tc>`;
  return `<w:tbl><w:tblPr><w:tblW w:w="${widths.reduce((a, b) => a + b, 0)}" w:type="dxa"/><w:tblBorders>${["top", "left", "bottom", "right", "insideH", "insideV"].map((x) => `<w:${x} w:val="single" w:sz="4" w:space="0" w:color="BFB2A8"/>`).join("")}</w:tblBorders><w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid>${widths.map((w) => `<w:gridCol w:w="${w}"/>`).join("")}</w:tblGrid>${rows.map((r, k) => `<w:tr><w:trPr><w:cantSplit/>${k ? "" : "<w:tblHeader/>"}</w:trPr>${r.map((s, i) => cell(s, i, !k)).join("")}</w:tr>`).join("")}</w:tbl>${para("")}`;
}
/** Claude's markdown as paragraphs. Headings are kept below the report's own. */
export function prose(md: string): string {
  return md.replace(/\r/g, "").split(/\n+/).filter((l) => l.trim() && !/^\s*([-*_])(\s*\1){2,}\s*$/.test(l)).map((l) => {
    const h = l.match(/^#{1,4}\s+(.*)/), item = l.match(/^\s*(?:[-+*]|(\d+[.)]))\s+(.*)/);
    return h ? para(run(h[1]!.replace(/\*/g, "")), "Heading2") : item ? para(runs(`${item[1] ?? "•"}\t${item[2]!}`), "", '<w:tabs><w:tab w:val="left" w:pos="360"/></w:tabs><w:ind w:left="360" w:hanging="360"/>') : para(runs(l.replace(/^>\s?/, "")));
  }).join("");
}

// ---------- what the report says ----------
const LEVEL = { strong: "strong", moderate: "moderate", limited: "limited", "very limited": "very limited" }, NAME = { supports: "Supports", mixed: "Mixed", opposes: "Opposes" };
/** "(Rawson & Venezia, 2011)", the way APA cites inside a text. */
export function inText(papers: Paper[]): Record<string, string> {
  const base = (p: Paper) => { const a = p.authors.map((x) => x.family), t = p.title.split(" ").slice(0, 5).join(" "); return `${a.length > 2 ? `${a[0]} et al.` : a.length ? a.join(" & ") : `“${t}”`}, ${p.year ?? "n.d."}`; }, groups = new Map<string, Paper[]>(), out: Record<string, string> = {};
  for (const p of byName(papers)) groups.set(base(p), [...(groups.get(base(p)) ?? []), p]);
  for (const [name, l] of groups) l.forEach((p, i) => { out[p.id] = l.length > 1 ? `${name}${p.year ? "" : "-"}${String.fromCharCode(97 + (i % 26))}` : name; });
  return out;
}
const byName = (l: Paper[]) => [...l].sort((a, b) => (a.authors[0]?.family ?? a.title).localeCompare(b.authors[0]?.family ?? b.title) || (a.year ?? 0) - (b.year ?? 0) || a.title.localeCompare(b.title));
const cited = (text: string, names: Record<string, string>) => text.replace(/(?:\s*\[P\d+\])+/g, (m) => { const l = [...m.matchAll(/P\d+/g)].flatMap((x) => names[x[0]] ?? []); return l.length ? ` (${l.join("; ").replace(/\*/g, "\\*")})` : ""; });
const words = (s: string) => s.replace(/\*/g, "\\*");

export function report(t: Thread, papers: Paper[], wide: Wide | undefined, counts: { keep: number; maybe: number; out: number }, now = new Date()): Buffer {
  const texts = t.items.filter((i): i is Answer => i.type === "answer" && i.phase !== "reply" && !!i.text), main = texts.find((i) => i.phase === "deep") ?? texts[0], mentioned = new Set(main?.text.match(/P\d+(?=\])/g) ?? []);
  const all = [...papers, ...t.papers.filter((p) => mentioned.has(p.id) && !papers.includes(p))], names = inText(all), split = splitOf(papers, names, t.overlap), date = now.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" }), s = t.search, question = t.items.find((i) => i.type === "question")?.text ?? t.title;
  const column = (id: string) => t.columns.find((c) => c.id === id), value = (p: Paper, id: string) => { const x = p.cells[id]; return x ? words(id === "stance" ? x.value[0]!.toUpperCase() + x.value.slice(1) : x.value) : p.state === "done" ? "Not found" : "Not read"; }, body: string[] = [];
  body.push(para(run(question), "Title"), para(run(`Written on ${date} with Halfpenny Papers, using Claude. Check the passages against the papers before you rely on them.`, "<w:i/>")));
  if (t.strength) body.push(para(run("In short"), "Heading1"), para(runs(`${words(t.strength.summary)} The evidence is ${LEVEL[t.strength.level]}.`)));
  if (main) body.push(para(run("What the studies say"), "Heading1"), prose(cited(main.text, names)));
  if (split.tested) {
    body.push(para(run("How the studies split"), "Heading1"), para(run(`The statement the studies were judged against: “${t.claim.replace(/\.$/, "")}.” ${split.lead}`)));
    body.push(grid([["Kind of study", ...SIDES.map((x) => NAME[x])], ...split.rows.map((r) => [r.name, ...SIDES.map((x) => r[x].map((id) => words(names[id] ?? "")).filter(Boolean).join("; ") || "None")])], [2400, 2300, 2300, 2300]));
    for (const n of split.notes) body.push(para(run(n)));
  }
  body.push(para(run("The studies"), "Heading1"), grid([["Study", "Type", "Who or what", "Main result", "Position"], ...papers.map((p) => [`${words(names[p.id]!)}${p.retracted ? " **Retracted**" : ""}`, value(p, "type"), value(p, "who"), value(p, "result"), value(p, "stance")])], [1800, 1500, 1900, 2900, 1200]));
  body.push(para(run("The passages behind the table"), "Heading1"), para(run("Each entry above rests on words copied from the paper. A program checked that they are there. Whether they mean what the entry says is for you to judge.")));
  for (const p of papers) {
    const rows = t.columns.filter((c: Column) => c.id !== "type" && p.cells[c.id]?.quotes.length); if (!rows.length) continue;
    body.push(para(run(names[p.id]!), "Heading2"), para(run(`${p.title}. ${p.read === "full" ? (p.copy ? "The full text was read in the authors' copy on arXiv." : "The full text was read.") : "Only the abstract was read."}${p.preprint ? " Not peer reviewed." : ""}${p.concern ? " Its journal published a formal warning about it." : ""}`)));
    for (const c of rows) body.push(para(`${run(`${column(c.id)!.title}: `, "<w:b/>")}${run(p.cells[c.id]!.quotes.map((q) => `“${q.text}”`).join(" "))}`, "", '<w:ind w:left="360"/>'));
  }
  body.push(para(run("How these studies were found"), "Heading1"));
  if (t.saved) body.push(para(run("These studies were chosen from the reader's own saved list. No databases were searched for this question.")));
  if (s.records) body.push(para(run(`${list(s.sources)} returned ${s.records} records, ${s.unique} after removing duplicates and records without an abstract. ${s.down.length ? `${list(s.down)} didn't answer. ` : ""}The table holds the ones that fit the question best. It is not a complete review.`)));
  if (wide) {
    body.push(para(run(`A wider search on ${new Date(wide.when).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" })} returned ${wide.records} records, ${wide.unique} after removing duplicates. Its searches were ${list(wide.queries.map((q) => `“${q}”`))}, and the citations of the studies here were followed. ${wide.known} were in the table already, ${wide.short} had no abstract, and ${wide.beyond} were beyond the number chosen and weren't judged. Among the papers judged and not in the table, ${counts.keep} passed the rules, ${counts.maybe} might, and ${counts.out} were left out. Claude judged titles and abstracts by these rules:`)));
    for (const x of wide.include) body.push(para(runs(`•\tInclude: ${words(x)}`), "", '<w:ind w:left="360" w:hanging="360"/>')); for (const x of wide.exclude) body.push(para(runs(`•\tLeave out: ${words(x)}`), "", '<w:ind w:left="360" w:hanging="360"/>'));
  }
  body.push(para(run(s.unchecked ? "The databases that record retractions, meaning papers that were withdrawn, couldn't be asked. Check that yourself." : "Crossref, Europe PMC and OpenAlex were asked whether any of these papers has been retracted, which means withdrawn.")));
  body.push(para(run("References"), "Heading1"), ...byName(all).map((p) => { const mark = names[p.id]!.match(/\d{4}([a-z])$/)?.[1]; return para(runs(mark ? cite(p, "apa").replace(`(${p.year})`, `(${p.year}${mark})`) : cite(p, "apa")), "", '<w:ind w:left="480" w:hanging="480"/>'); }));
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"', XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>', style = (id: string, name: string, size: number, before: number, level?: number) => `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="${before}" w:after="80"/>${level == null ? "" : `<w:outlineLvl w:val="${level}"/>`}</w:pPr><w:rPr><w:b/><w:sz w:val="${size}"/></w:rPr></w:style>`;
  return zip([
    ["[Content_Types].xml", `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`],
    ["_rels/.rels", `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`],
    ["word/_rels/document.xml.rels", `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
    ["word/styles.xml", `${XML}<w:styles ${W}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri" w:eastAsia="Calibri"/><w:sz w:val="22"/><w:lang w:val="en-US"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="264" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>${style("Title", "Title", 40, 0)}${style("Heading1", "heading 1", 28, 320, 0)}${style("Heading2", "heading 2", 23, 200, 1)}</w:styles>`],
    ["word/document.xml", `${XML}<w:document ${W}><w:body>${body.join("")}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1300" w:right="1440" w:bottom="1300" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`],
  ]);
}
