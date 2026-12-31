// The interface can be rewritten by Customize, and saved files can be damaged, so what comes from either is checked here.
import { about, describeFiling, type Filing } from "./forms.ts";
import type { Company } from "./sec.ts";
import type { Doc, Mark, Settings, Thread } from "./types.ts";

export const goodCik = (c: unknown): number => { const n = Number(c); if (!Number.isInteger(n) || n < 1 || n > 9_999_999_999) throw new Error("Unknown company."); return n; };
const date = (s: unknown) => (/^\d{4}-\d\d-\d\d$/.test(String(s)) ? String(s) : "");
export const goodDoc = (s: unknown): string => { const t = String(s ?? ""); if (t && !/^[\w-][\w.\-]{0,150}$/.test(t)) throw new Error("Unknown document."); return t; };
export function goodFiling(f: any): Filing {
  if (!f || !/^\d{10}-\d{2}-\d{6}$/.test(f.accession) || !about(String(f.form))) throw new Error("Unknown report.");
  return { cik: goodCik(f.cik), accession: f.accession, doc: goodDoc(f.doc), form: String(f.form), filed: date(f.filed), period: date(f.period) || date(f.filed), items: (Array.isArray(f.items) ? f.items : []).map(String).filter((x: string) => /^\d\.\d\d$/.test(x)).slice(0, 12) };
}
export const goodCompany = (c: any): Company => ({ cik: goodCik(c?.cik), symbol: String(c?.symbol ?? "").slice(0, 12), name: String(c?.name ?? "").slice(0, 120) });
const each = <T>(x: unknown, f: (v: any) => T): T[] => (Array.isArray(x) ? x : []).flatMap((v) => { try { return [f(v)]; } catch { return []; } });
export const goodSaved = (x: unknown): Company[] => each(x, goodCompany).slice(0, 60);
export const goodRecent = (x: unknown): Settings["recent"] => each(x, (f) => ({ ...goodFiling(f), company: String(f.company ?? "").slice(0, 200) })).slice(0, 12);

const whole = (n: unknown): number | undefined => (Number.isInteger(n) && (n as number) >= 0 ? (n as number) : undefined);
function goodAbout(a: any): Thread["about"] {
  if (!a || !["passage", "report", "changes"].includes(a.kind)) return undefined;
  const filing = goodFiling(a.filing), from = whole(a.from), to = whole(a.to); if (a.kind !== "report" && (from === undefined || to === undefined || to < from)) return undefined;
  let earlier: Filing | undefined; try { if (a.earlier) earlier = goodFiling(a.earlier); } catch { /* it can be looked up again */ }
  const doc = goodDoc(a.doc);
  return { kind: a.kind, filing, ...(doc ? { doc } : {}), company: String(a.company ?? ""), title: String(a.title || describeFiling(filing)), ...(from === undefined ? {} : { from }), ...(to === undefined ? {} : { to }), ...(typeof a.text === "string" ? { text: a.text } : {}), ...(typeof a.where === "string" ? { where: a.where } : {}), ...(earlier ? { earlier } : {}) };
}
/** Puts a saved conversation in order, so that a damaged one can still be opened and read. */
export function mend(t: Thread): void {
  t.title = String(t.title ?? "A question"); t.items = t.items.filter((i) => (i?.type === "question" || i?.type === "answer") && typeof i.text === "string");
  for (const i of t.items) if (i.type === "answer") {
    if (!Array.isArray(i.activity)) i.activity = []; if (i.cites && !Array.isArray(i.cites)) delete i.cites; if (i.read && !Array.isArray(i.read)) delete i.read;
    if (i.marks) i.marks = each(i.marks, (m): Mark => { const from = whole(m.from), to = whole(m.to); if (!/^[a-z]$/.test(m.side) || from === undefined || to === undefined || to < from) throw new Error("Unknown passage."); return { side: m.side, from, to, why: String(m.why ?? ""), ...(typeof m.text === "string" ? { text: m.text } : {}) }; });
  }
  if (t.about) { try { t.about = goodAbout(t.about); } catch { t.about = undefined; } if (!t.about) delete t.about; }
  if (t.docs) { const docs: Record<string, Doc> = {}; for (const [k, d] of Object.entries(t.docs)) if (/^[a-z]$/.test(k)) try { const filing = goodFiling(d.filing); docs[k] = { filing, doc: goodDoc(d.doc) || filing.doc, company: String(d.company ?? ""), title: String(d.title ?? describeFiling(filing)) }; } catch { /* one that can't be opened again */ } t.docs = docs; }
}
