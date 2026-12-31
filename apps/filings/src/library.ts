// Companies, their lists of reports, and the reports themselves, kept in memory while they are in use.
import { clean } from "./clean.ts";
import { figuresText, keyFigures, type Figures } from "./facts.ts";
import { about, describeFiling, readList, yearEarlier, type Filing } from "./forms.ts";
import { compareSpan, load, type Compared, type Loaded } from "./packet.ts";
import { attachments, companies, docUrl, factsUrl, findCompanies, indexUrl, listUrl, SecError, TICKERS, tidyName, type Attachment, type Company, type Sec } from "./sec.ts";

const MINUTE = 60_000, DAY = 24 * 60 * MINUTE;
export interface Listing { cik: number; name: string; symbol: string; industry: string; filings: Filing[]; older: { name: string; to: string }[]; at: number }
const plainForm = (f: Filing) => f.form.replace(/\/A$/, "");
export const UNREADABLE = /\.(pdf|xml|xsd|zip|jpg|gif|paper)$/i;

export class Library {
  private readonly sec: Sec;
  private known: { at: number; list: Company[] } | null = null;
  private readonly listings = new Map<number, Listing>();
  private readonly open = new Map<string, Promise<Loaded>>();
  constructor(sec: Sec) { this.sec = sec; }
  clear() { this.known = null; this.listings.clear(); this.open.clear(); }
  forgetNames() { this.known = null; }

  // ---------- companies ----------
  async companies(): Promise<Company[]> { if (!this.known || Date.now() - this.known.at > DAY) this.known = { at: Date.now(), list: companies(await this.sec.get(TICKERS, 7 * DAY)) }; return this.known.list; }
  async search(text: string): Promise<Company[]> {
    const number = text.match(/^(?:cik\s*)?(\d{4,10})$/i); // a company's SEC number works without the name list
    if (number && Number(number[1]) > 0) { const l = await this.listing(Number(number[1])); return [{ cik: l.cik, symbol: l.symbol, name: l.name }]; }
    return findCompanies(await this.companies(), text);
  }
  /** What is already known about a company, without asking SEC. */
  had(cik: number): Listing | undefined { return this.listings.get(cik); }
  hadNamed(text: string): string | undefined { const t = text.trim().toUpperCase(), n = /^(CIK\s*)?\d{4,10}$/.test(t) ? Number(t.replace(/\D/g, "")) : 0; return (n && this.listings.get(n)?.name) || this.known?.list.find((c) => (n ? c.cik === n : c.symbol.toUpperCase() === t))?.name; }
  async listing(cik: number): Promise<Listing> {
    const had = this.listings.get(cik); if (had && Date.now() - had.at < 15 * MINUTE) return had;
    const r = JSON.parse(await this.sec.get(listUrl(cik), 15 * MINUTE));
    const l: Listing = { cik, name: tidyName(String(r.name ?? `Company ${cik}`)), symbol: String(r.tickers?.[0] ?? ""), industry: String(r.sicDescription ?? ""), filings: readList(cik, r.filings?.recent), older: (r.filings?.files ?? []).filter((f: any) => /^CIK\d{10}-submissions-\d{3}\.json$/.test(f?.name)).map((f: any) => ({ name: f.name, to: String(f.filingTo ?? "") })), at: Date.now() };
    if (had) { // older reports that were loaded already stay in the list
      const have = new Set(l.filings.map((f) => f.accession)), left = new Set(had.older.map((o) => o.name));
      l.filings.push(...had.filings.filter((f) => !have.has(f.accession))); l.older = l.older.filter((o) => left.has(o.name));
    }
    this.listings.delete(cik); this.listings.set(cik, l); if (this.listings.size > 30) this.listings.delete(this.listings.keys().next().value!);
    return l;
  }
  /** SEC splits long histories into several files. This reads the next one. */
  async readOlder(l: Listing): Promise<void> {
    const next = l.older[0]; if (!next) return;
    const more = readList(l.cik, JSON.parse(await this.sec.get(`https://data.sec.gov/submissions/${next.name}`, 30 * DAY)));
    if (l.older[0] !== next) return; l.older.shift(); const have = new Set(l.filings.map((f) => f.accession)); l.filings.push(...more.filter((f) => !have.has(f.accession)));
  }
  async filing(cik: number, accession: string): Promise<Filing | null> {
    const l = await this.listing(cik);
    for (let k = 0; k < 20; k++) { const f = l.filings.find((x) => x.accession === accession); if (f) return f; if (!l.older.length) break; await this.readOlder(l); }
    return null;
  }
  async earlierOf(f: Filing): Promise<Filing | null> {
    const l = await this.listing(f.cik), stop = new Date(Date.parse(f.filed) - 560 * DAY).toISOString().slice(0, 10);
    for (let n = 0; n < 20; n++) { const e = yearEarlier(f, l.filings); if (e) return e; if (!l.older.length || l.older[0]!.to < stop) return null; await this.readOlder(l); }
    return null;
  }

  // ---------- reports ----------
  /** The company's name, or a plain stand-in when SEC can't be asked. */
  async name(f: Filing): Promise<string> { return (await this.listing(f.cik).catch(() => null))?.name ?? `Company ${f.cik}`; }
  /** An attachment's layout says nothing about the report's own sections, so those are looked for only in the report itself. */
  document(f: Filing, company: string, doc = f.doc): Promise<Loaded> {
    const key = `${f.accession}/${doc}`, had = this.open.get(key); if (had) { this.open.delete(key); this.open.set(key, had); return had; }
    if (UNREADABLE.test(doc)) return Promise.reject(new Error("This report was filed as a file type the reader can’t show. Use the link to open it on SEC’s site."));
    const p = this.sec.get(docUrl(f.cik, f.accession, doc)).then((raw) => { const { blocks } = clean(raw); if (!blocks.length) throw new Error("This document has no text the reader can show. Use the link to open it on SEC’s site."); return load(f, company, blocks, doc === f.doc ? plainForm(f) : "", doc); });
    this.open.set(key, p); p.catch(() => { if (this.open.get(key) === p) this.open.delete(key); }); while (this.open.size > 8) this.open.delete(this.open.keys().next().value!); return p;
  }
  async attachments(f: Filing): Promise<Attachment[]> { return attachments(await this.sec.get(indexUrl(f.cik, f.accession)), f.doc); }
  async figures(cik: number): Promise<Figures | null> {
    try { return keyFigures(JSON.parse(await this.sec.get(factsUrl(cik), DAY))); } catch (e) { if (e instanceof SecError && e.code === "missing") return null; throw e; }
  }
  /** Yearly figures up to the period of a report, as text for Claude. Empty when there are none. */
  figuresFor(f: Filing): Promise<string> {
    return this.figures(f.cik).then((x) => { if (!x) return ""; const keep = x.ends.map((e, i) => [e, i] as const).filter(([e]) => e <= f.period).map(([, i]) => i); return keep.length ? figuresText({ ...x, ends: keep.map((i) => x.ends[i]!), rows: x.rows.map((r) => ({ ...r, values: keep.map((i) => r.values[i]!) })) }) : ""; }, () => "");
  }
  async compareWith(d: Loaded, target: { section: string } | { from: number; to: number }, earlier?: Filing): Promise<{ old: Loaded; x: Compared }> {
    if (d.doc !== d.filing.doc) throw new Error("Only the report itself can be compared, not its attachments.");
    const before = earlier ?? (await this.earlierOf(d.filing));
    if (!before) throw new Error(about(d.filing.form)?.group === "news" ? "News reports each cover a different event, so there is no report from last year to compare with. Try an annual or quarterly report." : "There is no report from a year earlier to compare this one with.");
    const old = await this.document(before, d.company), section = "section" in target ? d.sections.find((s) => s.key === target.section) : null;
    if ("section" in target && !section) throw new Error("That section wasn’t found.");
    return { old, x: compareSpan(d, old, section ? { section } : { passage: { from: (target as { from: number }).from, to: (target as { to: number }).to + 1 } }) };
  }
}
export { describeFiling };
