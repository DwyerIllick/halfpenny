import type { Found } from "./types.ts";

/** The letters of a title, so copies with other spacing, punctuation or British spelling are recognized. Only for comparing. */
export const titleKey = (s: string) => s.normalize("NFKD").toLowerCase().replace(/^retracted( article)?:\s*/, "").replace(/([a-z]{3})our(?=s?\b|al|ed\b|ing\b|able|ite)/g, "$1or").replace(/is(?=e[ds]?\b|ing\b|ations?\b)/g, "iz").replace(/[^\p{L}\p{N}]/gu, "");
const TRUST = ["Europe PMC", "arXiv", "Crossref", "OpenAlex"]; // whose copy of an abstract is closest to the original
const trust = (p: Found) => TRUST.indexOf(p.sources[0]!);
const samePeople = (a: Found, b: Found) => { const f = new Set(a.authors.map((x) => titleKey(x.family))); return !a.authors.length || !b.authors.length || b.authors.some((x) => f.has(titleKey(x.family))); };

/** Combines two records of the same paper. A published version wins over a preprint, and a retraction is never lost. */
export function combine(a: Found, b: Found): Found {
  const two = !!a.doi && !!b.doi && a.doi !== b.doi;
  // Two editions of one work, such as an updated review: the newer one. Two records of one edition: the closer copy.
  const [main, other] = a.preprint !== b.preprint ? (a.preprint ? [b, a] : [a, b]) : two && a.year && b.year && a.year !== b.year ? (a.year > b.year ? [a, b] : [b, a]) : trust(a) <= trust(b) ? [a, b] : [b, a];
  // An abstract, a full text, volume and pages belong to one version, so they are only borrowed from a record of the same version.
  const same = !two, abstracts = [main, ...(same || main.abstract.length <= 150 ? [other] : [])].filter((p) => p.abstract.length > 150), openFull = same ? a.openFull || b.openFull : main.openFull;
  const borrow = <K extends "volume" | "issue" | "pages">(k: K) => { const v = main[k] ?? (same ? other[k] : undefined); return v ? { [k]: v } : {}; };
  const pick = <K extends "doi" | "arxiv" | "pmid" | "pmcid" | "work">(k: K) => { const v = main[k] ?? (same || k === "arxiv" || k === "work" || !main.doi && k === "doi" ? other[k] : undefined); return v ? { [k]: v } : {}; };
  const license = (same ? (a.openFull ? a : b.openFull ? b : main.license ? main : other) : main).license, versions = [...new Set([...(a.versions ?? []), ...(b.versions ?? []), ...(two ? [other.doi!] : [])])].filter((x) => x !== (main.doi ?? other.doi)).slice(0, 8);
  return {
    ...pick("doi"), ...pick("arxiv"), ...pick("pmid"), ...pick("pmcid"), ...pick("work"), ...borrow("volume"), ...borrow("issue"), ...borrow("pages"),
    title: main.title || other.title, authors: main.authors.length ? main.authors : other.authors, year: main.year ?? other.year, venue: main.venue || other.venue, url: main.url || other.url,
    labels: [...new Set([...a.labels, ...b.labels])], abstract: (abstracts.sort((x, y) => trust(x) - trust(y))[0] ?? main).abstract || other.abstract, sources: [...new Set([...a.sources, ...b.sources])].sort((x, y) => TRUST.indexOf(x) - TRUST.indexOf(y)),
    cited: a.cited == null && b.cited == null ? null : Math.max(a.cited ?? 0, b.cited ?? 0), preprint: a.preprint && b.preprint, retracted: a.retracted || b.retracted, ...(license ? { license } : {}), ...(openFull ? { openFull } : {}), ...(versions.length ? { versions } : {}), ...(a.concern || b.concern ? { concern: true } : {}),
  };
}
export const same = (a: Found, b: Found) => (!!a.doi && a.doi === b.doi) || (!!a.work && a.work === b.work) || (!!a.doi && !!b.versions?.includes(a.doi)) || (!!b.doi && !!a.versions?.includes(b.doi)) || (!!a.arxiv && a.arxiv === b.arxiv) || (!!a.pmid && a.pmid === b.pmid) || (titleKey(a.title).length > 24 && titleKey(a.title) === titleKey(b.title) && samePeople(a, b));

const STOP = new Set("a an and are as at be been by can cause causes do does effect effects for from has have how i in into is it its lead make more most much of on or people than that the their there these this to using was what when where whether which who why will with work works would you your".split(" "));
/** The words of a question that matter, shortened a little so "supplement" also matches "supplementation". */
export const terms = (q: string) => [...new Set((q.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => w.length > 1 && !STOP.has(w)).map((w) => (w.length > 7 ? w.slice(0, w.length - 2).slice(0, 8) : w.length > 4 ? w.replace(/(ies|es|s|ing|ed)$/, "") : w)))];
/** Two records that are the same paper, in one list. Returns the pairs as [kept, repeated]. */
export function repeats<T extends Found>(papers: T[]): [T, T][] { const out: [T, T][] = [], gone = new Set<T>(); papers.forEach((a, i) => { if (!gone.has(a)) for (const b of papers.slice(i + 1)) if (!gone.has(b) && same(a, b)) { gone.add(b); out.push([a, b]); } }); return out; }
const NOT_STUDIES = /^(retraction|correction|erratum|corrigendum|expression of concern|comment(ary)? on|reply|response to|author response|withdrawn)\b/i;
const NOT_LABELS = ["letter", "editorial", "comment", "news", "erratum", "published erratum", "retraction of publication", "paratext", "correction", "biography", "peer-review"];

export interface Merging { /** Extra points, such as for papers connected to the studies at hand. */ boost?(p: Found): number; /** Is told how many different papers had no abstract. */ short?(n: number): void }
/** Merges duplicates across every list of results and puts the most useful papers first. */
export function mergeAndRank(lists: Found[][], question: string, o: Merging = {}): Found[] {
  const bare = new Map<string, Found>();
  const all: { p: Found; score: number }[] = [], byKey = new Map<string, (typeof all)[number]>();
  const keys = (p: Found) => [p.doi && `d${p.doi}`, p.arxiv && `a${p.arxiv}`, p.pmid && `p${p.pmid}`, p.work && `w${p.work}`, ...(p.versions ?? []).map((v) => `d${v}`), titleKey(p.title).length > 24 && `t${titleKey(p.title)}`].filter((k): k is string => !!k);
  for (const l of lists) l.forEach((p, i) => {
    if (!p.title || NOT_STUDIES.test(p.title) || p.labels.some((x) => NOT_LABELS.includes(x))) return;
    if (p.abstract.length < 200) { bare.set(titleKey(p.title), p); return; }
    const hit = keys(p).map((k) => byKey.get(k)).find((h) => h && same(h.p, p)), points = 1 / (12 + i);
    const e = hit ?? { p, score: 0 }; if (hit) hit.p = combine(hit.p, p); else all.push(e);
    e.score += points; for (const k of keys(e.p)) if (!byKey.has(k)) byKey.set(k, e);
  });
  o.short?.([...bare.keys()].filter((k) => !byKey.has(`t${k}`)).length);
  const want = terms(question), now = new Date().getFullYear();
  for (const e of all) {
    const { p } = e, title = p.title.toLowerCase(), text = `${title} ${p.abstract.toLowerCase()}`;
    const share = want.length ? want.filter((w) => text.includes(w)).length / want.length : 1, inTitle = want.length ? want.filter((w) => title.includes(w)).length / want.length : 0;
    const strong = p.labels.some((l) => /meta-analysis|systematic review/.test(l)) || /meta-analy|systematic review/.test(title) ? 0.35 : p.labels.some((l) => /randomi[sz]ed controlled/.test(l)) || /randomi[sz]ed|experiment/.test(text) ? 0.22 : p.labels.some((l) => l === "review" || l === "review-article") ? -0.2 : 0;
    const age = Math.max(1, now - (p.year ?? now - 10) + 1), cited = Math.min(1, Math.log10(1 + (p.cited ?? 0) / age) / 1.7);
    e.score = Math.sqrt(e.score) * 1.6 + share * 1.1 + inTitle * 0.7 + strong + cited * 0.5 + (p.openFull ? 0.08 : 0) + (o.boost?.(p) ?? 0);
  }
  return all.sort((a, b) => b.score - a.score).map((e) => e.p);
}
