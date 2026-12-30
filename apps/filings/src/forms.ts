// What each kind of report is, in plain words, and how reports relate to each other.
export interface Filing {
  cik: number; accession: string; doc: string; form: string;
  /** Dates as YYYY-MM-DD. `period` is the end of the time covered, or the day of the event for an 8-K. */
  filed: string; period: string;
  items: string[];
}
export type Group = "annual" | "quarterly" | "news" | "proxy" | "offering";
interface FormInfo { name: string; group: Group; about: string }
const ANNUAL = "A company’s yearly report. It covers the business, its risks, management’s own account of the year, and financial statements checked by an outside auditor.";
const FORMS: Record<string, FormInfo> = {
  "10-K": { name: "Annual report", group: "annual", about: ANNUAL },
  "10-K405": { name: "Annual report", group: "annual", about: ANNUAL }, "10-KSB": { name: "Annual report, small company", group: "annual", about: ANNUAL }, "10-KSB40": { name: "Annual report, small company", group: "annual", about: ANNUAL },
  "10-KT": { name: "Annual report, changed year end", group: "annual", about: `${ANNUAL} This one covers a shorter period because the company changed when its financial year ends.` },
  "20-F": { name: "Annual report, foreign company", group: "annual", about: "The yearly report of a company based outside the United States. It covers much the same ground as a US annual report, sometimes under international accounting rules." },
  "40-F": { name: "Annual report, Canadian company", group: "annual", about: "The yearly report of a larger Canadian company. The main document is often a cover, with the report itself in the attached exhibits." },
  "10-Q": { name: "Quarterly report", group: "quarterly", about: "An update after each of the first three quarters. It is shorter than the annual report, and its figures are not audited." },
  "10-QSB": { name: "Quarterly report, small company", group: "quarterly", about: "An update after each of the first three quarters, in the shorter form small companies once used." },
  "10-QT": { name: "Quarterly report, changed year end", group: "quarterly", about: "An update covering a shorter period because the company changed when its financial year ends." },
  "8-K": { name: "News report", group: "news", about: "Filed within days of an important event, such as results, a deal or a change of leadership. The details are often in an attached press release." },
  "6-K": { name: "News report, foreign company", group: "news", about: "What a company based outside the United States publishes between its yearly reports, such as results and announcements." },
  "DEF 14A": { name: "Proxy statement", group: "proxy", about: "Sent to shareholders before a vote. It describes the directors up for election, what executives are paid, and any proposals." },
  "DEFM14A": { name: "Proxy statement, merger", group: "proxy", about: "Sent to shareholders before they vote on a merger. It explains the terms, the reasons and the background of the deal." },
  "DEFA14A": { name: "Proxy statement, extra material", group: "proxy", about: "Additional material sent to shareholders before a vote." },
  "PRE 14A": { name: "Proxy statement, early version", group: "proxy", about: "A preliminary version of the document sent to shareholders before a vote." },
  "ARS": { name: "Annual report to shareholders", group: "annual", about: "The presentation copy of the annual report that is sent to shareholders." },
  "S-1": { name: "Offering registration", group: "offering", about: "Describes a company and its shares before they are sold to the public, usually for a first sale of stock." },
  "F-1": { name: "Offering registration, foreign company", group: "offering", about: "Describes a foreign company and its shares before they are sold to the public in the United States." },
  "S-4": { name: "Merger registration", group: "offering", about: "Describes shares issued as part of a merger or exchange, along with the terms of the deal." },
};
const base = (form: string) => form.replace(/\/A$/, "");
export function about(form: string): (FormInfo & { amended: boolean }) | null {
  const f = FORMS[base(form)]; if (!f) return null;
  const amended = form.endsWith("/A"); return { ...f, name: amended ? `${f.name}, amended` : f.name, about: amended ? `${f.about} This is an amendment, which corrects or adds to one filed earlier.` : f.about, amended };
}
const ITEMS: Record<string, string> = {
  "1.01": "a major agreement", "1.02": "a major agreement ended", "1.03": "bankruptcy", "1.04": "mine safety", "1.05": "a cybersecurity incident", "2.01": "an acquisition or sale completed", "2.02": "financial results", "2.03": "new debt", "2.04": "debt due early", "2.05": "restructuring costs", "2.06": "a large write-down",
  "3.01": "a stock listing problem", "3.02": "shares sold privately", "3.03": "changes to shareholder rights", "4.01": "a new auditor", "4.02": "past statements no longer reliable", "5.01": "a change of control", "5.02": "directors or officers", "5.03": "bylaws or year end", "5.04": "employee plan trading halt", "5.05": "code of ethics", "5.06": "shell company status", "5.07": "shareholder vote results", "5.08": "director nominations", "7.01": "information shared publicly", "8.01": "other events",
};
/** "Financial results; directors or officers" for an 8-K. Exhibits (9.01) are on nearly every one, so they are left out. */
export function eventText(items: string[]): string {
  const t = items.map((i) => ITEMS[i]).filter(Boolean).join("; "); return t ? t[0]!.toUpperCase() + t.slice(1) : "";
}
const day = (s: string) => Date.parse(`${s}T00:00:00Z`) / 86_400_000;
export const longDate = (s: string) => (s ? new Date(`${s}T00:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "long", day: "numeric", year: "numeric" }) : "");
export function describeFiling(f: Filing): string {
  const a = about(f.form), name = a?.name ?? f.form;
  if (a?.group === "annual") return `${name} (${f.form}) for the year ended ${longDate(f.period)}`;
  if (a?.group === "quarterly") return `${name} (${f.form}) for the quarter ended ${longDate(f.period)}`;
  return `${name} (${f.form}) filed ${longDate(f.filed)}`;
}

export interface Row { cik: number; accession: string; doc: string; form: string; filed: string; period: string; items: string[] }
/** Turns SEC's column-by-column filing list into rows, keeping only the kinds of report this app explains. */
export function readList(cik: number, r: any): Filing[] {
  const out: Filing[] = [], n = Array.isArray(r?.accessionNumber) ? r.accessionNumber.length : 0;
  for (let i = 0; i < n; i++) {
    const form = String(r.form[i]); if (!about(form) || !/^\d{10}-\d{2}-\d{6}$/.test(r.accessionNumber[i])) continue;
    out.push({ cik, accession: r.accessionNumber[i], doc: String(r.primaryDocument?.[i] ?? "").replace(/^xsl[^/]*\//, ""), form, filed: String(r.filingDate[i] ?? ""), period: String(r.reportDate?.[i] || r.filingDate[i] || ""), items: String(r.items?.[i] ?? "").split(",").map((x) => x.trim()).filter(Boolean) });
  }
  return out;
}
const YEARLY = new Set(["10-K", "10-K405", "10-KSB", "10-KSB40", "20-F", "40-F"]);
/** The report covering the same period a year earlier. Null when there is nothing fair to compare with. */
export function yearEarlier(f: Filing, all: Filing[]): Filing | null {
  const form = base(f.form), group = about(form)?.group; if (!group || group === "news" || group === "offering") return null;
  const same = (x: Filing) => { const b = base(x.form); return !x.form.endsWith("/A") && x.accession !== f.accession && (b === form || (YEARLY.has(form) && YEARLY.has(b)) || (group === "quarterly" && about(b)?.group === "quarterly")); };
  const at = (x: Filing) => day(group === "proxy" ? x.filed : x.period), gap = (x: Filing) => at(f) - at(x);
  const [lo, hi] = group === "proxy" ? [270, 480] : [330, 400];
  return all.filter((x) => same(x) && gap(x) >= lo && gap(x) <= hi).sort((x, y) => Math.abs(gap(x) - 364) - Math.abs(gap(y) - 364) || y.filed.localeCompare(x.filed))[0] ?? null;
}
