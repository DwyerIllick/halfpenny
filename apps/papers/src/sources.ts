import { XMLParser } from "fast-xml-parser";
import { type Fetcher, Queue } from "./net.ts";
import type { Author, Found } from "./types.ts";

// ---------- small helpers ----------
const list = <T,>(x: T | T[] | undefined | null): T[] => (x == null ? [] : Array.isArray(x) ? x : [x]);
const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
/** An abstract without the word "Abstract" in front of it. */
const summary = (s: unknown) => plain(s).replace(/^abstract[:.]?\s+/i, "");
/** Text without tags or entities. Databases sometimes escape twice. */
export function plain(s: unknown): string {
  const entities = (x: string) => x.replace(/&(?:#(\d+)|#x([\da-f]+)|([a-z]+));/gi, (m, d, h, n) => { try { return d ? String.fromCodePoint(+d) : h ? String.fromCodePoint(parseInt(h, 16)) : ENTITIES[n.toLowerCase()] ?? m; } catch { return ""; } });
  const tags = (x: string) => x.replace(/([.:?!]?)\s*<\/(?:h\d|title|jats:title)>(?=\s*(?:[^<\s]|<[a-z]))/gi, (_m, end: string) => (end ? `${end} ` : ": ")).replace(/<\/?(?:p|h\d|title|jats:p|jats:title|sec|jats:sec|br|li|div)(?:\s[^<>]*)?\/?>/gi, " ").replace(/<\/?[a-z][\w:-]*(?:\s[^<>]*)?\/?>/gi, "");
  return tags(entities(tags(String(s ?? "")))).replace(/\s+/g, " ").trim();
}
export const cleanDoi = (s: unknown) => { const m = String(s ?? "").trim().toLowerCase().match(/10\.\d{4,9}\/\S+/); return m ? m[0].replace(/[.,;]+$/, "") : undefined; };
export const cleanArxiv = (s: unknown) => String(s ?? "").match(/(?:arxiv\.org\/(?:abs|pdf)\/|arxiv[.:]\s*|^)(\d{4}\.\d{4,5}|[a-z-]+(?:\.[A-Z]{2})?\/\d{7})/i)?.[1]?.toLowerCase();
/** Some publishers send names in capitals: "ALLEGRETTO" becomes "Allegretto". */
export const calm = (a: Author): Author => { const f = (x: string) => (x.length > 3 && x === x.toUpperCase() && /\p{L}{4}/u.test(x) ? x.toLowerCase().replace(/(^|[\s'’-])(\p{L})/gu, (_m, b: string, c: string) => b + c.toUpperCase()) : x); return a.given ? { family: f(a.family), given: f(a.given) } : a; };
/** "Juan de la Cruz" becomes { family: "de la Cruz", given: "Juan" }. */
export function splitName(full: string): Author {
  const s = plain(full); if (s.includes(",")) { const [f, ...g] = s.split(","); return { family: f!.trim(), given: g.join(",").trim() }; }
  const w = s.split(" "); if (w.length < 2) return { family: s, given: "" };
  const tail = /^(jr|sr|ii|iii|iv)\.?$/i.test(w.at(-1)!) ? 2 : 1; let i = Math.max(1, w.length - tail);
  while (i > 1 && /^(de|del|della|da|di|du|la|le|van|von|der|den|dos|ten|ter|bin|ibn|al|el)$/i.test(w[i - 1]!)) i--;
  return { family: w.slice(i).join(" "), given: w.slice(0, i).join(" ") };
}
const doiUrl = (d: string) => `https://doi.org/${encodeURI(d).replace(/[()#?]/g, (c) => ({ "(": "%28", ")": "%29", "#": "%23", "?": "%3F" })[c]!)}`;
/** Archives where authors put papers themselves. Without a DOI of a journal, a paper there may never have been reviewed. */
const ARCHIVE = /\b(RePEc|SSRN|NBER|IZA|CEPR|EconStor|arXiv|bioRxiv|medRxiv|PsyArXiv|SocArXiv|Research Square)\b|\b(working|discussion) papers?\b/i;
const isPreprintDoi = (d = "") => /^10\.(1101|21203|2139|48550|20944|31234|31219|31235|36227|26434|32942|64898)\//.test(d);
const RETRACTED = /^\s*\W?(?:retracted|withdrawn)\b(?: article| paper)?\s*[:\].)-]/i;
export const workId = (s: unknown) => String(s ?? "").match(/\bW\d+$/)?.[0];
export const searchWords = (q: string) => words(q);
const words = (q: string) => q.normalize("NFKC").match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu)?.slice(0, 8) ?? [];

// ---------- reading what each database sends back ----------
export function fromOpenAlex(d: any): Found[] {
  return list<any>(d?.results).map((r) => {
    const doi = cleanDoi(r.doi), loc = r.primary_location ?? {}, places = [loc, r.best_oa_location, ...list<any>(r.locations)].filter(Boolean);
    const index = Object.entries((r.abstract_inverted_index ?? {}) as Record<string, number[]>), w: string[] = [];
    for (const [k, at] of index) for (const i of list(at)) if (i < 5000) w[i] = k;
    const arxiv = places.map((p) => cleanArxiv(String(p.landing_page_url ?? "").match(/arxiv\.org\/\S+/)?.[0])).find(Boolean) ?? cleanArxiv(doi?.match(/arxiv\.\S+/)?.[0]);
    const b = r.biblio ?? {}, pub = loc.source?.type === "journal" || loc.source?.type === "conference";
    return {
      ...(doi ? { doi } : {}), ...(arxiv ? { arxiv } : {}), ...(workId(r.id) ? { work: workId(r.id) } : {}),
      title: plain(r.title), authors: list<any>(r.authorships).slice(0, 60).map((a) => splitName(a.raw_author_name || a.author?.display_name || "")).map(calm).filter((a) => a.family), year: r.publication_year ?? null,
      venue: plain(loc.source?.display_name), ...(b.volume ? { volume: String(b.volume) } : {}), ...(b.issue ? { issue: String(b.issue) } : {}), ...(b.first_page ? { pages: b.last_page && b.last_page !== b.first_page ? `${b.first_page}-${b.last_page}` : String(b.first_page) } : {}),
      labels: [String(r.type ?? "").toLowerCase()].filter(Boolean), abstract: plain(w.join(" ")).replace(/^abstract[:.]?\s+/i, ""),
      url: doi ? doiUrl(doi) : loc.landing_page_url?.startsWith("http") ? loc.landing_page_url : r.id, sources: ["OpenAlex"], cited: r.cited_by_count ?? null,
      preprint: r.type === "preprint" || (r.type === "report" && !pub) || (!pub && (isPreprintDoi(doi) || (!doi && ARCHIVE.test(plain(loc.source?.display_name))))), retracted: r.is_retracted === true || RETRACTED.test(plain(r.title)), ...(r.best_oa_location?.license ? { license: r.best_oa_location.license } : {}),
    };
  });
}
export function fromEuropePmc(d: any): Found[] {
  return list<any>(d?.resultList?.result).map((r) => {
    const doi = cleanDoi(r.doi), labels = list<string>(r.pubTypeList?.pubType).map((x) => x.toLowerCase()), j = r.journalInfo ?? {};
    const id = r.pmcid ? `PMC/${r.pmcid}` : `${r.source}/${r.id}`, open = r.isOpenAccess === "Y" && !!r.pmcid;
    return {
      ...(doi ? { doi } : {}), ...(r.pmid ? { pmid: String(r.pmid) } : {}), ...(r.pmcid ? { pmcid: String(r.pmcid) } : {}),
      title: plain(r.title).replace(/\.$/, ""), year: Number(r.pubYear) || null, venue: plain(j.journal?.title ?? r.bookOrReportDetails?.publisher).replace(/ \(.*\)$/, ""),
      authors: list<any>(r.authorList?.author).slice(0, 60).map((a) => (a.lastName ? { family: plain(a.lastName), given: plain(a.firstName ?? a.initials) } : { family: plain(a.collectiveName ?? a.fullName), given: "" })).map(calm).filter((a) => a.family),
      ...(j.volume ? { volume: String(j.volume) } : {}), ...(j.issue ? { issue: String(j.issue) } : {}), ...(r.pageInfo ? { pages: String(r.pageInfo) } : {}),
      labels, abstract: summary(r.abstractText), url: doi ? doiUrl(doi) : `https://europepmc.org/article/${id}`, sources: ["Europe PMC"], cited: r.citedByCount ?? null,
      preprint: r.source === "PPR" || labels.includes("preprint"), retracted: labels.includes("retracted publication") || list<any>(r.commentCorrectionList?.commentCorrection).some((c) => /^retraction in$/i.test(c.type)) || RETRACTED.test(plain(r.title)), ...(list<any>(r.commentCorrectionList?.commentCorrection).some((c) => /^expression of concern in$/i.test(c.type)) ? { concern: true } : {}),
      ...(r.license ? { license: r.license } : {}), ...(open ? { openFull: true } : {}),
    };
  });
}
const xml = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "", parseTagValue: false, parseAttributeValue: false, removeNSPrefix: true });
export function fromArxiv(text: string): Found[] {
  return list<any>(xml.parse(text)?.feed?.entry).flatMap((e) => {
    const arxiv = cleanArxiv(e.id); if (!arxiv) return []; // arXiv reports errors as entries too
    const doi = cleanDoi(e.doi?.["#text"] ?? e.doi), journal = plain(e.journal_ref?.["#text"] ?? e.journal_ref);
    return [{ ...(doi ? { doi } : {}), arxiv, title: plain(e.title), authors: list<any>(e.author).slice(0, 60).map((a) => splitName(a.name)), year: Number(String(e.published).slice(0, 4)) || null, venue: journal || "arXiv", labels: [doi || journal ? "article" : "preprint"], abstract: plain(e.summary), url: `https://arxiv.org/abs/${arxiv}`, sources: ["arXiv"], cited: null, preprint: !doi && !journal, retracted: /withdrawn|retracted/i.test(plain(e.comment?.["#text"] ?? e.comment)) || /^this (?:paper|article|submission|manuscript) (?:has been|was|is) withdrawn/i.test(plain(e.summary)) }];
  });
}
export function fromCrossref(d: any): Found[] {
  return list<any>(d?.message?.items ?? (d?.message?.DOI ? d.message : [])).map((r) => {
    const doi = cleanDoi(r.DOI), pre = r.type === "posted-content", versions = ["is-preprint-of", "has-preprint", "is-version-of", "has-version"].flatMap((k) => list<any>(r.relation?.[k])).flatMap((x) => (x["id-type"] === "doi" ? cleanDoi(x.id) ?? [] : [])).filter((x) => x !== doi), arxiv = cleanArxiv(doi?.match(/arxiv\.\S+/)?.[0]);
    return {
      ...(doi ? { doi } : {}), ...(arxiv ? { arxiv } : {}), title: plain(list(r.title)[0]), authors: list<any>(r.author).slice(0, 60).map((a) => ({ family: plain(a.family ?? a.name), given: plain(a.given) })).map(calm).filter((a) => a.family),
      year: r.published?.["date-parts"]?.[0]?.[0] ?? null, venue: plain(list(r["container-title"])[0] ?? list<any>(r.institution)[0]?.name ?? ""), ...(r.volume ? { volume: String(r.volume) } : {}), ...(r.issue ? { issue: String(r.issue) } : {}), ...(r.page || r["article-number"] ? { pages: String(r.page ?? r["article-number"]) } : {}),
      labels: [String(r.subtype ?? r.type ?? "").toLowerCase()].filter(Boolean), abstract: summary(r.abstract).replace(/^(abstract|summary)[:.]?\s+/i, ""), url: doi ? doiUrl(doi) : r.URL, sources: ["Crossref"], cited: r["is-referenced-by-count"] ?? null,
      preprint: pre, retracted: list<any>(r["updated-by"]).some((u) => /^(retraction|removal|withdrawal)$/i.test(u.type)) || RETRACTED.test(plain(list(r.title)[0])), ...(list<any>(r["updated-by"]).some((u) => /^expression.of.concern$/i.test(u.type)) ? { concern: true } : {}), ...(versions.length ? { versions: [...new Set(versions)].slice(0, 6) } : {}),
    };
  });
}

// ---------- asking them ----------
export type Field = "health" | "economics" | "computing" | "other";
export interface Hits { source: string; papers: Found[]; failed?: string }
const DAY = 86_400_000, HOUR = 3_600_000, OA = "https://api.openalex.org/works", EPMC = "https://www.ebi.ac.uk/europepmc/webservices/rest", SELECT = "id,doi,title,publication_year,type,is_retracted,cited_by_count,authorships,primary_location,best_oa_location,biblio";

/** The databases. Each has its own waiting line, set to stay inside that service's published limits. */
export class Library {
  readonly queues = { openalex: new Queue(150, true), epmc: new Queue(150, true), arxiv: new Queue(3100), crossref: new Queue(1100), ncbi: new Queue(400) };
  private readonly net: Fetcher;
  private readonly key: () => string | undefined;
  constructor(net: Fetcher, key: () => string | undefined = () => undefined) { this.net = net; this.key = key; }
  /** `maxAgeMs` is for questions about what is new, where yesterday's saved answer won't do. */
  private oa(query: Record<string, string>, signal?: AbortSignal, maxAgeMs?: number) {
    const k = this.key();
    return this.net.json(`${OA}?${new URLSearchParams(query)}`, { queue: this.queues.openalex, signal, ...(maxAgeMs === undefined ? {} : { maxAgeMs }), ...(k ? { headers: { Authorization: `Bearer ${k}` } } : {}) });
  }
  async openAlex(q: string, n: number, signal?: AbortSignal) { return fromOpenAlex(await this.oa({ search: words(q).join(" "), filter: "has_abstract:true,type:article|review|preprint|report", per_page: String(n), select: `${SELECT},abstract_inverted_index` }, signal)); }
  async europePmc(q: string, n: number, sort: "relevance" | "cited", signal?: AbortSignal) {
    const query = `${words(q).map((w) => `TITLE_ABS:"${w}"`).join(" AND ")} AND HAS_ABSTRACT:Y`;
    return fromEuropePmc(await this.net.json(`${EPMC}/search?${new URLSearchParams({ query, format: "json", resultType: "core", pageSize: String(n), ...(sort === "cited" ? { sort: "CITED desc" } : {}) })}`, { queue: this.queues.epmc, signal }));
  }
  async arxiv(q: string, n: number, signal?: AbortSignal) { return fromArxiv(await this.net.text(`https://export.arxiv.org/api/query?${new URLSearchParams({ search_query: words(q).map((w) => `all:${w}`).join(" AND "), max_results: String(n), sortBy: "relevance" })}`, { queue: this.queues.arxiv, signal })); }
  async crossref(q: string, n: number, signal?: AbortSignal) { return fromCrossref(await this.net.json(`https://api.crossref.org/works?${new URLSearchParams({ "query.bibliographic": words(q).join(" "), filter: "has-abstract:1,type:journal-article,type:proceedings-article,type:posted-content", rows: String(n) })}`, { queue: this.queues.crossref, signal, timeoutMs: 9000 })); }

  /** Runs every search. One database being down or slow never stops the others: after `patience` it goes on with what has arrived. */
  async search(queries: string[], field: Field, signal: AbortSignal | undefined, each?: (h: Hits) => void, patience = 7000, wide = false): Promise<Hits[]> {
    const jobs: [string, Promise<Found[]>][] = [], life = field === "health" || field === "other";
    for (const [i, q] of queries.filter((q) => words(q).length).slice(0, wide ? 5 : 3).entries()) {
      jobs.push(["OpenAlex", this.openAlex(q, wide ? 100 : 25, signal)]);
      if (life || i === 0) jobs.push(["Europe PMC", this.europePmc(q, wide ? 60 : 15, "relevance", signal)], ["Europe PMC", this.europePmc(q, wide ? 40 : 15, "cited", signal)]);
      if (field !== "health" && i < (field === "computing" ? 2 : 1)) jobs.push(["arXiv", this.arxiv(q, wide ? 50 : 20, signal)]);
      if (i === 0) jobs.push(["Crossref", this.crossref(q, wide ? 50 : 15, signal)]);
    }
    const late = new Promise<null>((r) => { setTimeout(() => r(null), patience).unref?.(); });
    const out = await Promise.all(jobs.map(async ([source, job]): Promise<Hits> => {
      const answer = job.then((papers): Hits => ({ source, papers }), (e: Error): Hits => ({ source, papers: [], failed: e.message || "No answer" }));
      const h = (await Promise.race([answer, late])) ?? { source, papers: [], failed: "Too slow" }; each?.(h); return h;
    }));
    signal?.throwIfAborted();
    return out;
  }

  // ---------- following citations ----------
  // OpenAlex counts these as lists, which cost a tenth of a search.
  /** Which works these papers cite. */
  async references(papers: Found[], signal?: AbortSignal): Promise<{ doi?: string; work: string; refs: string[]; similar: string[] }[]> {
    const works = papers.flatMap((p) => p.work ?? []), dois = papers.flatMap((p) => (!p.work && p.doi && !/[,|]/.test(p.doi) ? [p.doi] : []));
    const some = await Promise.all([works.length ? `openalex:${works.slice(0, 50).join("|")}` : "", dois.length ? `doi:${dois.slice(0, 50).join("|")}` : ""].filter(Boolean).map((filter) => this.oa({ filter, per_page: "50", select: "id,doi,referenced_works,related_works" }, signal)));
    return some.flatMap((d) => list<any>(d?.results)).flatMap((r) => { const work = workId(r.id), doi = cleanDoi(r.doi); return work ? [{ work, ...(doi ? { doi } : {}), refs: list(r.referenced_works).flatMap((x) => workId(x) ?? []), similar: list(r.related_works).flatMap((x) => workId(x) ?? []) }] : []; });
  }
  /** Looks works up by their OpenAlex numbers. */
  async works(ids: string[], signal?: AbortSignal): Promise<Found[]> {
    const groups = Array.from({ length: Math.ceil(ids.length / 100) }, (_, i) => ids.slice(i * 100, i * 100 + 100));
    return (await Promise.all(groups.map((g) => this.oa({ filter: `openalex:${g.join("|")}`, per_page: "100", select: `${SELECT},abstract_inverted_index` }, signal).then(fromOpenAlex)))).flat();
  }
  /** Papers that cite any of these works, with the works each one cites. */
  async citing(works: string[], sort: "newest" | "cited", signal?: AbortSignal, since?: string): Promise<{ total: number; papers: { paper: Found; refs: string[] }[] }> {
    const d = await this.oa({ filter: `cites:${works.slice(0, 50).join("|")},has_abstract:true,type:article|review|preprint|report${since ? `,from_publication_date:${since}` : ""}`, per_page: "100", sort: sort === "newest" ? "publication_date:desc" : "cited_by_count:desc", select: `${SELECT},abstract_inverted_index,referenced_works` }, signal, since ? HOUR : undefined);
    const refs = list<any>(d?.results).map((r) => list(r.referenced_works).flatMap((x) => workId(x) ?? []));
    return { total: d?.meta?.count ?? refs.length, papers: fromOpenAlex(d).map((paper, i) => ({ paper, refs: refs[i] ?? [] })) };
  }
  /** Papers published since a day that match these words. */
  async recent(q: string, since: string, signal?: AbortSignal): Promise<Found[]> { return fromOpenAlex(await this.oa({ search: words(q).join(" "), filter: `has_abstract:true,type:article|review|preprint|report,from_publication_date:${since}`, per_page: "50", select: `${SELECT},abstract_inverted_index` }, signal, HOUR)); }

  /** Looks the chosen papers up again by DOI, to learn about retractions, fill in page numbers and find open full text. */
  async check(papers: Found[], signal?: AbortSignal, maxAgeMs?: number): Promise<{ found: Found[]; ok: boolean }> {
    const dois = [...new Set(papers.flatMap((p) => (p.doi && !/[,|]/.test(p.doi) ? [p.doi] : [])))], pmids = [...new Set(papers.flatMap((p) => (!p.doi && p.pmid ? [p.pmid] : [])))];
    if (!dois.length && !pmids.length) return { found: [], ok: true };
    const found: Found[] = []; let ok = true;
    for (let i = 0; i === 0 || i < dois.length; i += 40) {
      const some = dois.slice(i, i + 40), asks = [...some.map((d) => `DOI:"${d.replace(/"/g, "")}"`), ...(i ? [] : pmids.slice(0, 40).map((x) => `(EXT_ID:${x} AND SRC:MED)`))];
      const [a, b, c] = await Promise.allSettled([
        some.length ? this.oa({ filter: `doi:${some.join("|")}`, per_page: "50", select: SELECT }, signal, maxAgeMs).then(fromOpenAlex) : [],
        some.length ? this.net.json(`https://api.crossref.org/works?${new URLSearchParams({ filter: some.map((d) => `doi:${d}`).join(","), rows: "50" })}`, { queue: this.queues.crossref, signal, ...(maxAgeMs === undefined ? {} : { maxAgeMs }) }).then(fromCrossref) : [],
        this.net.json(`${EPMC}/search?${new URLSearchParams({ query: asks.join(" OR "), format: "json", resultType: "core", pageSize: "90" })}`, { queue: this.queues.epmc, signal, ...(maxAgeMs === undefined ? {} : { maxAgeMs }) }).then(fromEuropePmc),
      ]);
      signal?.throwIfAborted();
      for (const x of [a, b, c]) if (x.status === "fulfilled") found.push(...x.value);
      ok &&= some.length ? a.status === "fulfilled" || b.status === "fulfilled" : c.status === "fulfilled";
    }
    return { found, ok };
  }
  async byDoi(doi: string, signal?: AbortSignal): Promise<Found | null> { return fromCrossref(await this.net.json(`https://api.crossref.org/works/${encodeURIComponent(doi)}`, { queue: this.queues.crossref, signal }))[0] ?? null; }

  async byArxiv(id: string, signal?: AbortSignal): Promise<Found | null> { return fromArxiv(await this.net.text(`https://export.arxiv.org/api/query?${new URLSearchParams({ id_list: id })}`, { queue: this.queues.arxiv, signal }))[0] ?? null; }

  /** The open-access article as XML, or null. Only papers in Europe PMC's open-access collection are asked for. When
      Europe PMC doesn't answer, the same article is asked for at PubMed Central, whose copy is in the same format. */
  async articleXml(p: Found, signal?: AbortSignal): Promise<string | null> {
    if (!p.openFull || !/^PMC\d+$/.test(p.pmcid ?? "")) return null;
    const own = `${EPMC}/${p.pmcid}/fullTextXML`, other = `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?${new URLSearchParams({ db: "pmc", id: p.pmcid!.slice(3), rettype: "xml", tool: "HalfpennyPapers" })}`;
    try { const x = await this.net.text(own, { queue: this.queues.epmc, signal, timeoutMs: 9000, maxAgeMs: 60 * DAY }); if (/<body[\s>]/.test(x)) return x; this.net.drop(own); } catch { signal?.throwIfAborted(); }
    const x = await this.net.text(other, { queue: this.queues.ncbi, signal, timeoutMs: 12_000, maxAgeMs: 60 * DAY });
    if (!/<body[\s>]/.test(x)) { this.net.drop(other); throw new Error("Neither place sent the article."); }
    return x;
  }
  /** The arXiv PDF, only when its authors chose a Creative Commons or public domain license. arXiv's usual license isn't one. */
  async arxivPdf(p: Found, signal?: AbortSignal): Promise<{ pdf: Buffer; license: string } | null> {
    if (!p.arxiv) return null;
    const rec = await this.net.text(`https://oaipmh.arxiv.org/oai?${new URLSearchParams({ verb: "GetRecord", identifier: `oai:arXiv.org:${p.arxiv}`, metadataPrefix: "arXiv" })}`, { queue: this.queues.arxiv, signal, maxAgeMs: 60 * DAY });
    const license = rec.match(/<license>\s*(https?:\/\/creativecommons\.org\/[^<\s]+)\s*<\/license>/)?.[1]; if (!license) return null;
    return { license, pdf: await this.net.bytes(`https://arxiv.org/pdf/${p.arxiv}`, { queue: this.queues.arxiv, signal, timeoutMs: 25_000, maxBytes: 25e6, maxAgeMs: 60 * DAY }) };
  }
}
/** Tries a key against OpenAlex's own free check before it is saved. */
export async function checkOpenAlexKey(key: string, agent: string, f: typeof fetch = fetch) {
  const r = await f("https://api.openalex.org/rate-limit", { headers: { Authorization: `Bearer ${key}`, "User-Agent": agent }, signal: AbortSignal.timeout(12_000) }).catch(() => { throw new Error("OpenAlex couldn't be reached, so the key wasn't saved. Try again in a moment."); });
  await r.body?.cancel();
  if (r.status === 401) throw new Error("OpenAlex didn't accept that key. Copy it again from your OpenAlex settings page.");
  if (r.status === 403) throw new Error("That key isn't switched on yet. Click the link OpenAlex sent you by email, then try again.");
  if (!r.ok) throw new Error("OpenAlex couldn't check the key just now, so it wasn't saved. Try again in a moment.");
}
