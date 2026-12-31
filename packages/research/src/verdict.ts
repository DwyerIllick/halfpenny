import type { MoveFacts } from "./packet.ts";

export type Verdict = "strong" | "likely" | "weak" | "none";
export interface Cause { title: string; detail?: string; publishedAt: string; source: string; direction: "up" | "down"; problem?: string }
export interface Findings { verdict: Verdict; summary: string; causes: Cause[]; checked: string[] }

/** Splits the readable answer from the machine-readable block at its end. */
export function splitAnswer(text: string): { body: string; findings: Findings | null } {
  const m = text.match(/```json\s*([\s\S]*?)```\s*$/);
  if (!m) return { body: text.trim(), findings: null };
  const body = text.slice(0, m.index).trim();
  try {
    const d = JSON.parse(m[1]!) as Partial<Findings>;
    if (!["strong", "likely", "weak", "none"].includes(d.verdict as string)) return { body, findings: null };
    const causes = (Array.isArray(d.causes) ? d.causes : []).filter((c) => c && typeof c.title === "string" && typeof c.publishedAt === "string" && typeof c.source === "string");
    return { body, findings: { verdict: d.verdict!, summary: String(d.summary ?? ""), causes, checked: (Array.isArray(d.checked) ? d.checked : []).map(String) } };
  } catch { return { body, findings: null }; }
}

/** While streaming, hides the JSON block as soon as it starts. */
export const visibleText = (text: string) => text.replace(/\n*```(j(s(on?)?)?)?(\n[\s\S]*)?$/, "");

/**
 * Checks Claude's causes against facts code can verify: timing, direction, and whether the source was really seen.
 * Can only lower the verdict, never raise it.
 */
export function check(f: Findings, m: MoveFacts, seen: Set<string>): Findings {
  const dir = m.change >= 0 ? "up" : "down";
  const known = new Set([...seen].map(norm));
  const causes = f.causes.map((c): Cause => {
    const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(c.publishedAt);
    const t = Date.parse(c.publishedAt) / 1000;
    let problem: string | undefined;
    if (!Number.isFinite(t)) problem = "No usable date";
    else if (t > m.end.t) problem = "Became public after the move ended";
    else if (c.direction !== dir) problem = "Points the opposite way from the move";
    else if (!known.has(norm(c.source))) problem = "Source wasn't among the pages found";
    else if (dateOnly && m.end.t - m.start.t < 86400) problem = "Only the day is known, so exact timing is uncertain";
    return problem ? { ...c, problem } : c;
  });
  const solid = causes.filter((c) => !c.problem).length;
  const usable = causes.filter((c) => !c.problem || c.problem.startsWith("Only the day")).length;
  const order: Verdict[] = ["none", "weak", "likely", "strong"];
  const cap: Verdict = solid ? "strong" : usable ? "likely" : causes.length ? "weak" : "none";
  return { ...f, causes, verdict: order[Math.min(order.indexOf(f.verdict), order.indexOf(cap))]! };
}
const norm = (u: string) => { try { const x = new URL(u); return x.hostname.replace(/^www\./, "") + x.pathname.replace(/\/$/, ""); } catch { return u; } };
