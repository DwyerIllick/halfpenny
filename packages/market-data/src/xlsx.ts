// Reads one sheet of an Excel workbook as rows of plain values. Just enough for published tables, with no outside code.
import { inflateRawSync } from "node:zlib";
import { DataError } from "./util.ts";

const MOST = 60_000_000;
/** The files inside a zip archive, unpacked when asked for. */
export function unzip(b: Buffer): (name: string) => string | null {
  let end = b.length - 22; while (end >= 0 && end > b.length - 66_000 && b.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0 || b.readUInt32LE(end) !== 0x06054b50) throw new DataError("The file isn't a workbook.");
  const files = new Map<string, { at: number; size: number; method: number }>();
  for (let i = 0, p = b.readUInt32LE(end + 16), n = b.readUInt16LE(end + 10); i < n && p + 46 <= b.length && b.readUInt32LE(p) === 0x02014b50; i++) {
    const len = b.readUInt16LE(p + 28); files.set(b.toString("utf8", p + 46, p + 46 + len), { at: b.readUInt32LE(p + 42), size: b.readUInt32LE(p + 20), method: b.readUInt16LE(p + 10) });
    p += 46 + len + b.readUInt16LE(p + 30) + b.readUInt16LE(p + 32);
  }
  return (name) => {
    const f = files.get(name); if (!f) return null;
    const from = f.at + 30 + b.readUInt16LE(f.at + 26) + b.readUInt16LE(f.at + 28), raw = b.subarray(from, from + f.size);
    return (f.method === 0 ? raw : inflateRawSync(raw, { maxOutputLength: MOST })).toString("utf8");
  };
}
const plain = (s: string) => s.replace(/<[^>]*>/g, "").replace(/&(lt|gt|quot|apos|amp|#(\d+));/g, (_, n: string, d?: string) => (d ? String.fromCodePoint(Number(d)) : { lt: "<", gt: ">", quot: '"', apos: "'", amp: "&" }[n] ?? ""));
const column = (s: string) => { let n = 0; for (const c of s) n = n * 26 + c.charCodeAt(0) - 64; return n - 1; };

export function sheet(file: Buffer, name: string): string[][] {
  const open = unzip(file), book = open("xl/workbook.xml") ?? "", links = open("xl/_rels/workbook.xml.rels") ?? "";
  const tag = [...book.matchAll(/<sheet\b[^>]*>/g)].map((m) => m[0]).find((t) => plain(/\bname="([^"]*)"/.exec(t)?.[1] ?? "") === name), id = tag && /\br:id="([^"]+)"/.exec(tag)?.[1];
  const link = [...links.matchAll(/<Relationship\b[^>]*>/g)].map((m) => m[0]).find((t) => /\bId="([^"]+)"/.exec(t)?.[1] === id), to = link && /\bTarget="([^"]+)"/.exec(link)?.[1];
  const xml = id && to ? open(to.startsWith("/") ? to.slice(1) : `xl/${to}`) : null; if (!xml) throw new DataError(`The workbook has no sheet called ${name}.`);
  const words = [...(open("xl/sharedStrings.xml") ?? "").matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => plain([...m[1]!.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join("")));
  return [...xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)].map((r) => {
    const out: string[] = [];
    for (const [, col, more, inside = ""] of r[1]!.matchAll(/<c r="([A-Z]+)\d+"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) { const v = /<v>([\s\S]*?)<\/v>/.exec(inside)?.[1], own = /<is>([\s\S]*?)<\/is>/.exec(inside)?.[1]; const x = own !== undefined ? plain(own) : v === undefined ? "" : /\bt="s"/.test(more!) ? words[Number(v)] ?? "" : plain(v); if (x) out[column(col!)] = x; }
    return Array.from(out, (x) => x ?? "");
  });
}
