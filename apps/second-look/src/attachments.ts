import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { extractText, getDocumentProxy } from "unpdf";
import type { Attachment } from "./types.ts";

export const MAX_BYTES = 20 * 1024 * 1024, MAX_CHARS = 200_000;
const PICTURE = /\.(png|jpe?g|gif|webp|heic|heif|bmp|tiff?|svgz)$/i;

/** Gets the words out of a text file or a PDF. Throws an explanation the reader can act on. */
export async function readFileText(name: string, bytes: Uint8Array): Promise<{ text: string; pages?: number }> {
  if (!bytes.length) throw new Error(`${name} is empty.`);
  if (bytes.length > MAX_BYTES) throw new Error(`${name} is larger than 20 MB, which is too large to attach.`);
  if (PICTURE.test(name)) throw new Error("Pictures can't be attached. Text files and PDFs can.");
  if (Buffer.from(bytes.subarray(0, 1024)).includes("%PDF-")) {
    let pages: string[];
    try { pages = (await extractText(await getDocumentProxy(new Uint8Array(bytes)), { mergePages: false })).text; }
    catch (e) { throw new Error(/password/i.test(String(e)) ? `${name} is protected by a password, so it can't be read.` : `${name} couldn't be read. The PDF may be damaged.`); }
    if (pages.join("").trim().length < 20) throw new Error(`${name} has no text to read. It is probably a scan, which is a picture of each page.`);
    return { text: pages.map((p, i) => `[Page ${i + 1}]\n${p.trim()}`).join("\n\n"), pages: pages.length };
  }
  const utf16 = bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le" : bytes[0] === 0xfe && bytes[1] === 0xff ? "utf-16be" : null;
  let text: string;
  try { text = new TextDecoder(utf16 ?? "utf-8", { fatal: true }).decode(bytes); }
  catch { text = "\0"; }
  if (text.includes("\0")) throw new Error(`${name} isn't a text file or a PDF, so it can't be attached.`);
  if (!text.trim()) throw new Error(`${name} is empty.`);
  return { text };
}

const ID = /^[0-9a-f-]{36}$/;
/** The text of attached files, one file each, in the app's private folder. */
export class FileShelf {
  private readonly dir: string;
  private readonly known = new Map<string, Attachment>();
  constructor(dir: string) { this.dir = dir; }
  private at(id: string) { return path.join(this.dir, `${id}.txt`); }
  async add(name: string, bytes: Uint8Array): Promise<Attachment> {
    const { text, pages } = await readFileText(name, bytes), kept = text.slice(0, MAX_CHARS);
    const a: Attachment = { id: crypto.randomUUID(), name, chars: kept.length, cut: kept.length < text.length, ...(pages ? { pages } : {}) };
    mkdirSync(this.dir, { recursive: true }); writeFileSync(this.at(a.id), kept, { mode: 0o600 }); this.known.set(a.id, a);
    return a;
  }
  /** Files attached since the app opened, by id. */
  take(ids: unknown): Attachment[] { return (Array.isArray(ids) ? ids : []).slice(0, 5).flatMap((id) => this.known.get(String(id)) ?? []); }
  load = (id: string): string | null => { if (!ID.test(id)) return null; try { return readFileSync(this.at(id), "utf8"); } catch { return null; } };
  /** Deletes files that no conversation uses. `keepNew` spares those waiting in the question box. */
  sweep(used: Set<string>, keepNew = true) {
    let names: string[]; try { names = readdirSync(this.dir); } catch { return; }
    for (const n of names) { const id = n.replace(/\.txt$/, ""); if (!used.has(id) && !(keepNew && this.known.has(id))) rmSync(path.join(this.dir, n), { force: true }); }
  }
}
