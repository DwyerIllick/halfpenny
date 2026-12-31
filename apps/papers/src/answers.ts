import { titleKey } from "./merge.ts";
import type { Paper, Strength } from "./types.ts";

// Some papers are signed by an organization with a very long name.
const brief = (s: string) => (s.length > 26 ? `${s.slice(0, s.lastIndexOf(" ", 24) > 0 ? s.lastIndexOf(" ", 24) : 24).replace(/[,;]$/, "").replace(/ (on|of|for|and|the)$/, "")}…` : s);
/** The label shown for a paper: "Rawson 2011", or a short title when the database lists no authors. */
export const shortName = (p: Pick<Paper, "authors" | "title" | "year">) => `${p.authors[0] ? brief(p.authors[0].family) : `“${p.title.split(" ").slice(0, 4).join(" ")}…”`}${p.year ? ` ${p.year}` : ""}`;
/** One label for each paper. Two papers by the same first author in the same year become "Smith 2020a" and "Smith 2020b". */
export function labels(papers: Paper[]): Record<string, string> {
  const groups = new Map<string, Paper[]>(), out: Record<string, string> = {};
  for (const p of papers) { const n = shortName(p); groups.set(n, [...(groups.get(n) ?? []), p]); }
  for (const [name, l] of groups) l.forEach((p, i) => { out[p.id] = l.length > 1 ? `${name}${p.year ? "" : " "}${i < 26 ? String.fromCharCode(97 + i) : `-${i + 1}`}` : name; });
  return out;
}
export const cites = (text: string) => [...new Set([...text.matchAll(/\[(P\d+)\]/g)].map((m) => m[1]!))];

/**
 * Makes sure an answer can only point to papers in the table. Claude refers to papers as [P3]. Unknown numbers, links,
 * and addresses are removed, and so is any sentence that names a study by author when no paper in the table has that author.
 * `asked` is what the reader wrote: a study they named may be mentioned, if only to say that it isn't in the table.
 */
export function guard(raw: string, papers: Paper[], writing = false, asked = ""): { text: string; removed: number } {
  let text = raw.replace(/\n?```(?:json)?\s*\{[\s\S]*$/, ""), removed = 0;
  if (writing) text = text.replace(/\[[^\]\n]{0,40}$/, "").replace(/\n?`{1,3}[a-z]*\s*$/, "");
  const known = new Set(papers.map((p) => p.id)), families = new Set(papers.flatMap((p) => p.authors.map((a) => titleKey(a.family))));
  const theirs = papers.map((p) => `${p.title} ${p.abstract}`).join(" ").toLowerCase(), seen = `${theirs} ${asked.toLowerCase()}`;
  text = text.replace(/[[(]\s*(P\d+(?:\s*(?:[,;&]|and)\s*P\d+)*)\s*[\])]/g, (_m, l: string) => l.match(/P\d+/g)!.map((x) => `[${x}]`).join(""));
  text = text.replace(/\[(P\d+)\s*[,;:]\s*([^\][\n]{1,120})\]/g, "[$1] ($2)"); // [P3, not peer reviewed]
  // A number written without brackets would mean nothing to the reader. "P2" can also be a word in the papers themselves.
  text = text.replace(/(?<![\w[/-])P\d+(?![\w\]/-])/g, (id) => (known.has(id) && !new RegExp(`\\b${id}\\b`, "i").test(theirs) ? `[${id}]` : id));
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
/**
 * Claude rates the evidence, and the count of studies sets a ceiling on that rating: nothing that tests the statement can't
 * be more than very limited, and one or two single studies can't be more than limited.
 */
export function ceiling(s: Strength, papers: Paper[]): Strength {
  const testing = papers.filter((p) => !p.retracted && !p.hidden && ["supports", "opposes", "mixed"].includes(p.cells.stance?.value ?? "")), pooled = testing.some((p) => /^(Meta-analysis|Systematic review)$/.test(p.cells.type?.value ?? ""));
  const most = !testing.length ? 3 : testing.length < 3 && !pooled ? 2 : 0, order: Strength["level"][] = ["strong", "moderate", "limited", "very limited"];
  return { ...s, level: order[Math.max(most, order.indexOf(s.level))]! };
}
export function strengthOf(raw: string, papers: Paper[]): Strength | undefined {
  const t = trailer(raw); if (!["strong", "moderate", "limited", "very limited"].includes(t?.strength)) return undefined;
  return { level: t.strength, summary: guard(String(t.summary ?? "").slice(0, 400), papers).text.replace(/\s*\[P\d+\]/g, "") };
}
