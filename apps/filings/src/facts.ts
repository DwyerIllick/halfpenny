// A short table of yearly figures from the structured data companies must attach to their reports (XBRL, "eXtensible Business
// Reporting Language", a system of labels that lets a computer read each number).
export interface Figure { value: number; accession: string; form: string }
export interface FigureRow { key: string; name: string; about: string; perShare?: boolean; values: (Figure | null)[] }
export interface Figures { currency: string; ends: string[]; rows: FigureRow[] }
interface Fact { start?: string; end: string; val: number; accn: string; form: string; filed: string }

const TAX = "RevenueFromContractWithCustomerIncludingAssessedTax";
const ROWS: { key: string; name: string; about: string; tags: string[]; instant?: boolean; perShare?: boolean }[] = [
  { key: "revenue", name: "Revenue", about: "Money earned from customers, before any costs", tags: ["RevenuesNetOfInterestExpense", "Revenues", "RevenueFromContractWithCustomerExcludingAssessedTax", "SalesRevenueNet", TAX, "SalesRevenueGoodsNet", "Revenue", "RevenueFromContractsWithCustomers"] },
  { key: "operating", name: "Operating income", about: "Profit from the business itself, before interest and tax", tags: ["OperatingIncomeLoss", "ProfitLossFromOperatingActivities"] },
  { key: "net", name: "Net income", about: "Profit left after every cost, including tax", tags: ["NetIncomeLoss", "ProfitLossAttributableToOwnersOfParent", "ProfitLoss"] },
  { key: "eps", name: "Earnings per share", about: "Net income divided by the number of shares, counting shares that could still be issued", tags: ["EarningsPerShareDiluted", "DilutedEarningsLossPerShare"], perShare: true },
  { key: "cashflow", name: "Cash from operations", about: "Cash the business actually brought in during the year", tags: ["NetCashProvidedByUsedInOperatingActivities", "CashFlowsFromUsedInOperatingActivities"] },
  { key: "assets", name: "Total assets", about: "Everything the company owns", tags: ["Assets"], instant: true },
  { key: "equity", name: "Shareholders’ equity", about: "What is left for the owners after all debts are taken from the assets", tags: ["StockholdersEquity", "EquityAttributableToOwnersOfParent", "Equity"], instant: true },
];
const ANNUAL = /^(10-K|10-KT|20-F|40-F)(\/A)?$/, days = (f: Fact) => (Date.parse(f.end) - Date.parse(f.start ?? f.end)) / 86_400_000;

export function keyFigures(raw: any, years = 6): Figures | null {
  const families = [raw?.facts?.["us-gaap"], raw?.facts?.["ifrs-full"]].filter(Boolean); if (!families.length) return null;
  const get = (tag: string): Record<string, Fact[]> => families.map((f) => f[tag]?.units).find(Boolean) ?? {};
  // The currency of the most recent yearly revenue, profit or assets.
  let currency = "", latest = "";
  for (const r of ROWS) for (const t of r.perShare ? [] : r.tags) for (const [u, l] of Object.entries(get(t))) for (const f of l) if (/^[A-Z]{3}$/.test(u) && ANNUAL.test(f.form) && f.end > latest) { latest = f.end; currency = u; }
  if (!currency) return null;
  const read = (tag: string, instant: boolean, unit: string) => {
    const out = new Map<string, Fact>();
    for (const f of get(tag)[unit] ?? []) {
      if (!ANNUAL.test(f.form) || !Number.isFinite(f.val) || (!instant && (days(f) < 345 || days(f) > 385))) continue;
      const had = out.get(f.end); if (!had || f.filed > had.filed) out.set(f.end, f); // the latest filing holds any correction
    }
    return out;
  };
  const table = ROWS.map((r) => {
    const unit = r.perShare ? `${currency}/shares` : currency, merged = new Map<string, Fact>();
    for (const t of r.tags) for (const [end, f] of read(t, !!r.instant, unit)) { const had = merged.get(end); if (!had) merged.set(end, f); }
    return { r, merged };
  });
  // Year ends come from yearly profit and cash flow, which every company reports.
  const flow = table.filter((x) => !x.r.instant && !x.r.perShare), ends = [...new Set(flow.flatMap((x) => [...x.merged.keys()]))].filter((e) => flow.filter((x) => x.merged.has(e)).length >= 2).sort().slice(-years);
  if (ends.length < 2) return null;
  const rows = table.map(({ r, merged }): FigureRow => {
    let use = merged;
    if (r.perShare) { // Older per-share figures aren't adjusted for later stock splits, so only those from the newest report are comparable.
      const newest = [...merged.values()].sort((a, b) => b.filed.localeCompare(a.filed))[0]; use = new Map([...merged].filter(([, f]) => f.accn === newest?.accn));
    }
    return { key: r.key, name: r.name, about: r.about, ...(r.perShare ? { perShare: true } : {}), values: ends.map((e) => { const f = use.get(e); return f && /^\d{10}-\d{2}-\d{6}$/.test(f.accn) ? { value: f.val, accession: f.accn, form: f.form } : null; }) };
  }).filter((r) => r.values.filter(Boolean).length >= 2);
  return rows.length >= 3 ? { currency, ends, rows } : null;
}
export function figuresText(f: Figures): string {
  const n = (v: number, per?: boolean) => (per ? v.toFixed(2) : Math.abs(v) >= 1e9 ? `${(v / 1e9).toFixed(2)} billion` : `${(v / 1e6).toFixed(1)} million`);
  return [`Currency: ${f.currency}. Years ended: ${f.ends.join(", ")}`, ...f.rows.map((r) => `${r.name}: ${r.values.map((v) => (v ? n(v.value, r.perShare) : "not given")).join(", ")}`)].join("\n");
}
