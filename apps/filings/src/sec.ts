// Downloads from SEC's official addresses. SEC's fair access policy allows at most 10 requests a second and asks programs to
// identify themselves. This stays at about 4 a second, keeps files on disk, and stops asking for a while if SEC objects.
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import path from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";

const PRODUCT = "HalfpennyFilings/0.1", GAP = 250, MAX = 80_000_000;
export class SecError extends Error { readonly code: "contact" | "refused" | "busy" | "missing" | "offline"; constructor(code: SecError["code"], message: string) { super(message); this.code = code; } }

/** An address SEC can reach the user at. Checked strictly, because it goes into a request header. */
export function goodContact(s: unknown): string | null {
  const t = String(s ?? "").trim(); return t.length <= 120 && /^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/.test(t) ? t : null;
}
/** data.sec.gov accepts the product name alone. www.sec.gov, which holds the reports, also requires a contact. The contact goes nowhere else. */
export function userAgent(url: string, contact: string | null): string {
  if (new URL(url).hostname !== "www.sec.gov") return PRODUCT;
  if (!contact) throw new SecError("contact", "SEC needs a contact email before it will send reports. You can add one in Settings.");
  return `${PRODUCT} ${contact}`;
}

/** Compressed copies on disk. The least recently used go first when the limit is passed. */
export class DiskCache {
  private readonly dir: string;
  private readonly limit: number;
  constructor(dir: string, limit = 400_000_000) { this.dir = dir; this.limit = limit; mkdirSync(dir, { recursive: true }); }
  private file(url: string) { return path.join(this.dir, `${createHash("sha256").update(url).digest("hex").slice(0, 40)}.gz`); }
  read(url: string, maxAge = Infinity): string | null {
    try {
      const f = this.file(url), b = gunzipSync(readFileSync(f)), cut = b.indexOf(10), head = JSON.parse(b.subarray(0, cut).toString()) as { url: string; at: number };
      if (head.url !== url || Date.now() - head.at > maxAge) return null;
      utimesSync(f, new Date(), new Date()); return b.subarray(cut + 1).toString("utf8");
    } catch { return null; }
  }
  write(url: string, body: string) {
    const f = this.file(url), tmp = `${f}.${process.pid}.tmp`;
    try { writeFileSync(tmp, gzipSync(`${JSON.stringify({ url, at: Date.now() })}\n${body}`, { level: 4 }), { mode: 0o600 }); renameSync(tmp, f); this.trim(); } catch (e) { rmSync(tmp, { force: true }); console.error("Couldn't save a download:", (e as Error).message); }
  }
  private list() { return readdirSync(this.dir).filter((n) => n.endsWith(".gz")).flatMap((n) => { const f = path.join(this.dir, n); try { const s = statSync(f); return [{ f, size: s.size, used: s.mtimeMs }]; } catch { return []; } }); }
  size() { return this.list().reduce((n, x) => n + x.size, 0); }
  trim() { const l = this.list().sort((a, b) => a.used - b.used); let n = l.reduce((a, x) => a + x.size, 0); for (const x of l) { if (n <= this.limit) break; rmSync(x.f, { force: true }); n -= x.size; } }
  clear() { for (const x of this.list()) rmSync(x.f, { force: true }); }
}

export class Sec {
  private readonly cache: DiskCache;
  private readonly contact: () => string | null;
  private readonly fetcher: typeof fetch;
  private line: Promise<unknown> = Promise.resolve();
  private last = 0;
  private pausedUntil = 0;
  private readonly waiting = new Map<string, Promise<string>>();
  constructor(cache: DiskCache, contact: () => string | null, fetcher: typeof fetch = (...x) => fetch(...x)) { this.cache = cache; this.contact = contact; this.fetcher = fetcher; }

  /** `maxAge` is how old a saved copy may be. An older copy is still used when SEC can't be reached. */
  get(url: string, maxAge = Infinity): Promise<string> {
    if (!/^https:\/\/(www|data)\.sec\.gov\//.test(url)) return Promise.reject(new Error("Only SEC addresses are allowed."));
    const saved = this.cache.read(url, maxAge); if (saved !== null) return Promise.resolve(saved);
    const going = this.waiting.get(url); if (going) return going;
    const p = this.download(url).then((body) => { this.cache.write(url, body); return body; }, (e) => { const old = this.cache.read(url); if (old !== null) return old; throw e; }).finally(() => this.waiting.delete(url));
    this.waiting.set(url, p); return p;
  }
  private async turn() {
    const mine = this.line.then(async () => { const wait = this.last + GAP - Date.now(); if (wait > 0) await new Promise((r) => setTimeout(r, wait)); this.last = Date.now(); });
    this.line = mine; await mine;
  }
  private async download(url: string, contact = this.contact()): Promise<string> {
    const agent = userAgent(url, contact); await this.turn();
    if (Date.now() < this.pausedUntil) throw new SecError("busy", "SEC asked this app to slow down. Wait a few minutes, then try again.");
    let res: Response;
    try { res = await this.fetcher(url, { headers: { "User-Agent": agent, "Accept-Encoding": "gzip, deflate" }, redirect: "error", signal: AbortSignal.timeout(60_000) }); }
    catch (e) { throw new SecError("offline", (e as Error).name === "TimeoutError" ? "SEC took too long to answer. Try again." : "SEC couldn’t be reached. Check your internet connection and try again."); }
    if (res.status === 404) throw new SecError("missing", "SEC doesn’t have this file.");
    if (res.status === 403 || res.status === 429) {
      const slow = res.status === 429 || (await res.text().catch(() => "")).includes("Rate Threshold"); if (slow) this.pausedUntil = Date.now() + 120_000;
      throw slow && contact ? new SecError("busy", "SEC asked this app to slow down. Wait a few minutes, then try again.") : new SecError("refused", "SEC refused the request. Check that the contact email in Settings is right, then try again.");
    }
    if (!res.ok) throw new SecError("offline", `SEC had a problem (error ${res.status}). Try again in a little while.`);
    if (Number(res.headers.get("content-length")) > MAX) throw new Error("This file is too large to open.");
    const body = await res.text(); if (body.length > MAX) throw new Error("This file is too large to open."); return body;
  }
  /** Tries an address before it is saved, so a problem shows up in Settings and not on a blank page. */
  async tryContact(contact: string) { this.pausedUntil = 0; this.cache.write(TICKERS, await this.download(TICKERS, contact)); }
}
export const TICKERS = "https://www.sec.gov/files/company_tickers.json";
const folder = (cik: number, accession: string) => `https://www.sec.gov/Archives/edgar/data/${cik}/${accession.replace(/-/g, "")}`;
export const listUrl = (cik: number) => `https://data.sec.gov/submissions/CIK${String(cik).padStart(10, "0")}.json`;
export const factsUrl = (cik: number) => `https://data.sec.gov/api/xbrl/companyfacts/CIK${String(cik).padStart(10, "0")}.json`;
/** Reports from before about 2001 have no separate main file, only the full submission. */
export const docUrl = (cik: number, accession: string, doc: string) => (doc ? `${folder(cik, accession)}/${doc}` : `https://www.sec.gov/Archives/edgar/data/${cik}/${accession}.txt`);
export const indexUrl = (cik: number, accession: string) => `${folder(cik, accession)}/${accession}-index.htm`;

export interface Attachment { doc: string; type: string; name: string }
const EXHIBIT: [RegExp, string][] = [[/^EX-99/, "Attachment, often a press release"], [/^EX-13/, "Annual report to shareholders"], [/^EX-10/, "Contract"], [/^EX-21/, "List of subsidiaries"], [/^EX-(2|3)\b/, "Merger terms or bylaws"], [/^EX-4/, "Terms of the company’s securities"], [/^EX-(31|32)/, "Officers’ certification"], [/^EX-23/, "Auditor’s consent"], [/^EX-19/, "Insider trading policy"], [/^EX-97/, "Pay recovery policy"]];
/** The documents in a filing that can be read, from SEC's index page. */
export function attachments(page: string, main: string): Attachment[] {
  const out: Attachment[] = [], strip = (s: string) => s.replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
  const table = page.match(/<table[^>]*summary="Document Format Files"[^>]*>([\s\S]*?)<\/table>/i)?.[1] ?? "";
  for (const row of table.split(/<tr[\s>]/i).slice(1)) {
    const cells = [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((m) => m[1]!), href = cells[2]?.match(/href="([^"]+)"/)?.[1]; if (!href || cells.length < 4) continue;
    const doc = href.split("/").pop()!, type = strip(cells[3]!); if (!/^[\w.\-]+\.(html?|txt)$/i.test(doc) || doc === main || !/^EX-/.test(type) || /^EX-10[1-9]|^EX-104/.test(type) && /xbrl/i.test(cells[1]!)) continue;
    const said = strip(cells[1]!), known = EXHIBIT.find(([r]) => r.test(type))?.[1] ?? "Attachment"; out.push({ doc, type, name: said && said.toUpperCase() !== type && !/^(EX|EXHIBIT)[\s-]*[\d.]+$/i.test(said) ? said.slice(0, 90) : known });
  }
  return out;
}
export interface Company { cik: number; symbol: string; name: string }
const tidyName = (s: string) => (s === s.toUpperCase() ? s.toLowerCase().replace(/(^|[\s\-/&(.])([a-z])/g, (_, a: string, b: string) => a + b.toUpperCase()).replace(/\b(Llc|Lp|Plc|Usa|Nv|Sa|Ag|Ii|Iii|Iv|Adr)\b/g, (x) => x.toUpperCase()) : s).replace(/\s*\/[A-Z]{2,3}\/?$/i, "");
export function companies(json: string): Company[] {
  return Object.values(JSON.parse(json) as Record<string, { cik_str: number; ticker: string; title: string }>).filter((c) => Number.isInteger(c?.cik_str) && c.ticker && c.title).map((c) => ({ cik: c.cik_str, symbol: String(c.ticker), name: tidyName(String(c.title)) }));
}
/** Exact symbols first, then names that start with the words typed, then names that contain them. */
export function findCompanies(all: Company[], query: string, max = 25): Company[] {
  const q = query.trim().toLowerCase().replace(/\s+/g, " "); if (!q) return [];
  const score = (c: Company, i: number) => { const s = c.symbol.toLowerCase(), n = c.name.toLowerCase(); const r = s === q ? 0 : n.startsWith(q) ? 1 : new RegExp(`\\b${q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`).test(n) ? 2 : s.startsWith(q) ? 3 : n.includes(q) ? 4 : -1; return r < 0 ? null : { c, r: r * 1e6 + i }; };
  const seen = new Set<number>(); return all.map(score).filter((x) => x !== null).sort((a, b) => a.r - b.r).filter(({ c }) => !seen.has(c.cik) && seen.add(c.cik)).slice(0, max).map((x) => x.c);
}
export { tidyName };
