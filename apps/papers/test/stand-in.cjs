// Stands in for the databases in more.mjs: made-up papers, no internet. PAPERS_DOWN lists services that fail, such as "openalex,crossref".
const down = (process.env.PAPERS_DOWN ?? "").split(",").filter(Boolean), log = (globalThis.asked = []);
const abstract = (n) => `We ran a randomized trial. In total ${20 + n} healthy adults took creatine for 6 weeks. Memory scores ${n % 2 ? "rose by" : "did not rise by"} 12% compared with placebo. Thinking speed was measured too, in paper number ${n}. ${"The groups were alike at the start. ".repeat(4)}`;
const FAMILY = ["Rawson", "Avgerinos", "O’Brien", "García", "Li", "van der Berg", "Food and Drug Administration", "Smith", "Smith", "Smith"];
const work = (n) => ({ id: `https://openalex.org/W${n}`, doi: `https://doi.org/10.5555/made.${n}`, title: `${n % 17 === 0 ? "RETRACTED: " : ""}Creatine & memory in <i>healthy</i> adults, trial number ${n}`, publication_year: n > 900 ? new Date().getFullYear() : 2000 + (n % 25), type: n % 7 === 0 ? "preprint" : "article", is_retracted: n % 17 === 0, cited_by_count: n * 3, authorships: [{ author: { display_name: `Eric ${FAMILY[n % 10]}` }, ...(n % 10 === 6 ? { raw_author_name: "Food and Drug Administration, " } : {}) }, { author: { display_name: "Anna Example" } }], primary_location: { source: { display_name: "Journal of Made-up Results", type: "journal" }, landing_page_url: `https://example.org/${n}` }, biblio: { volume: "4", issue: "2", first_page: "10", last_page: "19" }, abstract_inverted_index: Object.fromEntries(abstract(n).split(" ").reduce((m, w, i) => m.set(w, [...(m.get(w) ?? []), i]), new Map())), referenced_works: [n + 1, n + 2, n + 30, n + 31].map((x) => `https://openalex.org/W${x}`), related_works: [n + 40, n + 41].map((x) => `https://openalex.org/W${x}`) });
const range = (from, n) => Array.from({ length: n }, (_, i) => work(from + i)), json = (x, headers = {}) => new Response(JSON.stringify(x), { status: 200, headers });
globalThis.fetch = async (url, o = {}) => {
  const u = new URL(url), q = u.searchParams; log.push({ url: String(url), agent: o.headers?.["User-Agent"] }); await new Promise((r) => setTimeout(r, 30)); o.signal?.throwIfAborted();
  const host = u.hostname; if (down.some((d) => host.includes(d)) || down.includes("all")) throw new TypeError("fetch failed");
  if (host === "api.openalex.org") {
    if (down.includes("spent") && q.get("search")) return new Response("{}", { status: 429, headers: { "retry-after": "50000", "x-ratelimit-remaining": "0" } });
    const f = q.get("filter") ?? "", ids = /openalex:([W\d|]+)/.exec(f)?.[1], doi = /doi:([^,]+)/.exec(f)?.[1], cites = /cites:([W\d|]+)/.exec(f)?.[1], nums = (s) => [...s.matchAll(/(\d+)(?:\||$)/g)].map((m) => work(Number(m[1])));
    const results = ids ? nums(ids) : doi ? nums(doi) : cites ? cites.split("|").slice(0, 3).flatMap((w) => [1, 2, 3].map((k) => ({ ...work(Number(w.slice(1)) + 200 * k), referenced_works: [`https://openalex.org/${w}`] }))) : f.includes("from_publication_date") ? range(process.env.PAPERS_NEW ? 901 : 100, 3) : range(1, Math.min(Number(q.get("per_page")), 90));
    return json({ meta: { count: results.length }, results });
  }
  if (host === "api.crossref.org") return json({ message: { items: [] } });
  if (host === "www.ebi.ac.uk") return json({ resultList: { result: [] } });
  return new Response('<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"></feed>', { status: 200 });
};
