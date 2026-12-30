import { titleKey } from "./merge.ts";
import type { Paper, Strength } from "./types.ts";

/** The label shown for a paper: "Rawson 2011", or a short title when the database lists no authors. */
export const shortName = (p: Pick<Paper, "authors" | "title" | "year">) => `${p.authors[0]?.family ?? `“${p.title.split(" ").slice(0, 4).join(" ")}…”`}${p.year ? ` ${p.year}` : ""}`;
export const cites = (text: string) => [...new Set([...text.matchAll(/\[(P\d+)\]/g)].map((m) => m[1]!))];

/**
 * Makes sure an answer can only point to papers in the table. Claude refers to papers as [P3]. Unknown numbers, links,
 * and addresses are removed, and so is any sentence that names a study by author when no paper in the table has that author.
 */
export function guard(raw: string, papers: Paper[], writing = false): { text: string; removed: number } {
  let text = raw.replace(/\n?```(?:json)?\s*\{[\s\S]*$/, ""), removed = 0;
  if (writing) text = text.replace(/\[[^\]\n]{0,40}$/, "").replace(/\n?`{1,3}[a-z]*\s*$/, "");
  const known = new Set(papers.map((p) => p.id)), families = new Set(papers.flatMap((p) => p.authors.map((a) => titleKey(a.family))));
  const seen = papers.map((p) => `${p.title} ${p.abstract}`).join(" ").toLowerCase();
  text = text.replace(/[[(]\s*(P\d+(?:\s*(?:[,;&]|and)\s*P\d+)*)\s*[\])]/g, (_m, l: string) => l.match(/P\d+/g)!.map((x) => `[${x}]`).join(""));
  text = text.replace(/\[(P\d+)\s*[,;:]\s*([^\][\n]{1,120})\]/g, "[$1] ($2)"); // [P3, not peer reviewed]
  text = text.replace(/\[(P\d+)\]/g, (m, id) => { if (known.has(id)) return m; removed++; return ""; });
  text = text.replace(/!?\[([^\]]+)\]\((?:[^()\s]|\([^()]*\))*\)/g, (_m, label: string) => (/^P\d+$/.test(label) ? `[${label}]` : label));
  text = text.replace(/<?\b(?:https?:\/\/|www\.|doi:\s*|arxiv:\s*)\S+>?/gi, () => { removed++; return ""; }).replace(/\b10\.\d{4,9}\/\S+/g, () => { removed++; return ""; });
  const unknown = (s: string) => {
    const named = [...s.matchAll(/(\p{Lu}[\p{L}'’-]+)(?:,? et al\b|,? and (?:colleagues|others|co-?workers)\b)/gu), ...s.matchAll(/(\p{Lu}[\p{L}'’-]+)(?: (?:and|&) \p{Lu}[\p{L}'’-]+)?,? \(?(?:19|20)\d\d[a-z]?\)/gu)].map((m) => m[1]!);
    return named.some((n) => !families.has(titleKey(n)) && ![...families].some((f) => f.endsWith(titleKey(n))) && !seen.includes(n.toLowerCase()));
  };
  text = text.split("\n").map((line) => {
    if (!/(?:19|20)\d\d|et al|colleagues|others|workers/.test(line)) return line;
    const lead = line.match(/^\s*(?:[-*+]|\d+[.)]|#{1,4})\s+/)?.[0] ?? "", parts = line.slice(lead.length).split(/(?<=(?<!\bet al|\bvs|\be\.g|\bi\.e)[.!?](?:\[P\d+\])*)\s+(?=[\p{Lu}*])/u);
    const kept = parts.filter((s) => { const bad = unknown(s); if (bad) removed++; return !bad; });
    return kept.length ? lead + kept.join(" ") : "";
  }).join("\n");
  return { text: text.replace(/ +([.,;:])/g, "$1").replace(/[ \t]{2,}/g, " ").trim(), removed };
}

/** Reads the last JSON object in an answer. */
export function trailer(raw: string): any {
  const i = raw.lastIndexOf("```json"), s = i >= 0 ? raw.slice(i + 7) : raw.slice(raw.lastIndexOf("\n{"));
  try { return JSON.parse(s.slice(s.indexOf("{"), s.lastIndexOf("}") + 1)); } catch { return null; }
}
export function strengthOf(raw: string, papers: Paper[]): Strength | undefined {
  const t = trailer(raw); if (!["strong", "moderate", "limited", "very limited"].includes(t?.strength)) return undefined;
  return { level: t.strength, summary: guard(String(t.summary ?? "").slice(0, 400), papers).text.replace(/\s*\[P\d+\]/g, "") };
}
