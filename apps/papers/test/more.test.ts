// The parts that look further than the first table, and the faults found while they were built.
import { inflateRawSync } from "node:zlib";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { RunEvent, RunOptions } from "@suite/engine";
import { ceiling, guard, labels } from "../src/answers.ts";
import { bibtex, cite, ris } from "../src/cite.ts";
import { splitOf } from "../src/evidence.ts";
import { excerpt, jatsSections, PAID } from "../src/fulltext.ts";
import { combine, repeats, titleKey } from "../src/merge.ts";
import { DiskCache, Fetcher, Queue } from "../src/net.ts";
import { checkCell, fits, research, rewrite, type Deps } from "../src/pipeline.ts";
import { COLUMNS } from "../src/prompts.ts";
import { strayNumbers } from "../src/quotes.ts";
import { report } from "../src/report.ts";
import { chatTools } from "../src/tools.ts";
import { fromCrossref, fromEuropePmc, fromOpenAlex, Library } from "../src/sources.ts";
import type { Answer, Candidate, Found, Paper, Pool, Thread } from "../src/types.ts";
import { addFound, emptyPool, lookForNew, noteOf, readVerdict, relatedTo, searchWidely } from "../src/wider.ts";

const found = (x: Partial<Found> = {}): Found => ({ title: "Creatine and memory in healthy adults", authors: [{ family: "Rawson", given: "Eric S" }], year: 2011, venue: "Amino Acids", labels: ["article"], abstract: "Creatine memory adults. ".repeat(15), url: "https://doi.org/10.1/a", sources: ["OpenAlex"], cited: 3, preprint: false, retracted: false, ...x });
const cell = (value: string, x = {}) => ({ value, quotes: [], ...x });
const paper = (id: string, x: Partial<Paper> = {}): Paper => ({ ...found({ doi: `10.1/${id.toLowerCase()}`, title: `Creatine and memory, study ${id} of this set` }), id, read: "abstract", state: "done", cells: {}, ...x });
const judged = (id: string, stance: string, type = "Randomized trial", x: Partial<Paper> = {}) => paper(id, { cells: { stance: cell(stance), type: cell(type) }, ...x });
const thread = (papers: Paper[] = []): Thread => ({ id: "t", title: "Does creatine improve memory?", when: 0, busy: true, items: [{ type: "question", text: "Does creatine improve memory?" }], claim: "Creatine improves memory in adults.", papers, columns: [...COLUMNS], progress: "", search: { records: 0, unique: 0, sources: [], down: [] }, last: papers.length } as unknown as Thread);
const deps = (say: (o: RunOptions) => string, library: Record<string, unknown> = {}): Deps & { runs: RunOptions[] } => {
  const runs: RunOptions[] = [], pools = new Map<Thread, Pool>(), texts = new Map<string, any>();
  return { runs, async *run(o: RunOptions): AsyncGenerator<RunEvent> { runs.push(o); const text = say(o); if (text === "LIMIT") { yield { type: "error", kind: "limit", message: "Limit." } as RunEvent; return; } yield { type: "text", text } as RunEvent; yield { type: "done", text, sessionId: null, durationMs: 1 } as RunEvent; },
    library: { search: async () => [], check: async () => ({ found: [], ok: true }), references: async () => [], works: async () => [], citing: async () => ({ total: 0, papers: [] }), recent: async () => [], articleXml: async () => null, arxivPdf: async () => null, ...library },
    pool: { get: (t: Thread) => { if (!pools.has(t)) pools.set(t, emptyPool()); return pools.get(t)!; }, set: (t: Thread, p: Pool) => { pools.set(t, p); t.pool = noteOf(p, 1); } },
    texts: { get: (_t: Thread, p: Paper) => texts.get(p.id) ?? null, set: (_t: Thread, p: Paper, s: any) => { texts.set(p.id, s); } }, usage() {}, changed() {}, signal: new AbortController().signal, effort: "low", resetsAt: () => null } as unknown as Deps & { runs: RunOptions[] };
};
const verdicts = (o: RunOptions) => [...o.prompt.matchAll(/id="(C\d+)"/g)].map((m) => JSON.stringify({ id: m[1], verdict: Number(m[1]!.slice(1)) % 2 ? "keep" : "out", rule: "i1", why: "Tests it" })).join("\n");

describe("one study is counted once", () => {
  it("joins a preprint to its article through the database's own link, even when the title changed", () => {
    const pre = paper("P1", { doi: "10.1101/x", title: "Early look at creatine and recall in people", preprint: true }), art = paper("P2", { doi: "10.1/x", title: "Creatine supplementation raises recall: a trial", versions: ["10.1101/x"] });
    expect(repeats([pre, art, paper("P3")]).map(([a, b]) => [a.id, b.id])).toEqual([["P1", "P2"]]);
    const c = combine(pre, art); expect(c).toMatchObject({ doi: "10.1/x", preprint: false }); expect(c.versions).toContain("10.1101/x");
  });
  it("never gives an article the full text of its preprint, and prefers the newer edition", () => {
    const art = found({ doi: "10.1/x", abstract: "A".repeat(300) }), pre = found({ doi: "10.1101/x", preprint: true, pmcid: "PMC5", openFull: true, abstract: "B".repeat(400) });
    for (const c of [combine(art, pre), combine(pre, art)]) { expect(c.abstract[0]).toBe("A"); expect(c.pmcid).toBeUndefined(); expect(c.openFull).toBeFalsy(); }
  });
  it("sees through British and American spelling, and keeps look-alikes apart", () => {
    const a = paper("P1", { title: "Minimum Wage Employment Effects and Labour Market Concentration" }), b = paper("P2", { title: "Minimum Wage Employment Effects and Labor Market Concentration", preprint: true }); expect(repeats([a, b])).toHaveLength(1);
    expect(titleKey("Organisation and behaviour in four hours")).toBe(titleKey("Organization and behavior in four hours")); expect(titleKey("Four tours of this island")).toBe("fourtoursofthisisland");
  });
  it("marks a paper in an authors' archive as not reviewed, unless a journal published it", () => {
    const at = (display_name: string, type: string, doi?: string) => fromOpenAlex({ results: [{ id: "https://openalex.org/W1", title: "T", type: "article", doi, primary_location: { source: { display_name, type } } }] })[0]!.preprint;
    expect(at("Munich Personal RePEc Archive (Ludwig Maximilian University of Munich)", "repository")).toBe(true); expect(at("ILR Review", "journal")).toBe(false); expect(at("PubMed", "repository")).toBe(false); expect(at("RePEc", "repository", "https://doi.org/10.1093/x")).toBe(false);
  });
  it("tells the chat which studies in the table cite one another", async () => {
    const t = thread([paper("P1", { work: "W500" }), paper("P2"), paper("P3")]), d = deps(() => "", { references: async () => [{ work: "W500", refs: [], similar: [] }], citing: async () => ({ total: 9, papers: [] }) }), tool = chatTools(t, { d, question: "q", show: async () => ({}), hide() {}, keep() {}, watch() {}, async export() {}, column: () => ({ id: "c1", title: "x", done() {} }) } as never, [], true).find((x) => x.name === "follow_citations")!, ask = () => tool.run({ id: "P1", direction: "cites_it" }, new AbortController().signal);
    expect(await ask()).not.toContain("in the table, "); t.overlap = { P2: ["P1"], P3: ["P2"] }; expect(await ask()).toMatch(/Of the studies in the table, P2 \(.*\) cites it/);
  });
  it("notices retractions and formal warnings however they are recorded", () => {
    expect(fromOpenAlex({ results: [{ id: "https://openalex.org/W1", title: "RETRACTED: Creatine", type: "article" }] })[0]!.retracted).toBe(true);
    expect(fromEuropePmc({ resultList: { result: [{ id: "1", source: "MED", title: "Retracted Article: Creatine" }] } })[0]!.retracted).toBe(true);
    const c = fromCrossref({ message: { items: [{ DOI: "10.1/X", title: ["A"], "updated-by": [{ type: "expression_of_concern" }] }] } })[0]!; expect([c.retracted, c.concern]).toEqual([false, true]);
  });
});

describe("text and quotes belong to the paper", () => {
  it("refuses a full text that begins like another paper", () => {
    expect(fits("Creatine and working memory in older adults", "Journal of X. Creatine and working memory in older adults. A. Author")).toBe(true);
    expect(fits("Creatine and working memory in older adults", "Soil chemistry of northern peat bogs, a survey")).toBe(false);
    expect(fits("Où en est la mémoire?", "OÙ EN EST LA MÉMOIRE ? Revue")).toBe(true);
  });
  it("reads numbers the way they are written", () => {
    expect(strayNumbers("p = .05", ["with p = 0.05"])).toEqual([]); expect(strayNumbers("250 people", ["1,250 people took part"])).toEqual([250]);
    expect(checkCell(COLUMNS.find((c) => c.id === "who")!, { v: "30 adults", q: ["thirty adults took part"], n: 30, unit: "people" }, [{ from: "abstract", sections: [{ title: "", text: "In all, thirty adults took part." }] }])).toMatchObject({ n: 30, unit: "people" });
  });
  it("keeps who paid, once, and leaves the other notes at the end out", () => {
    const s = jatsSections(`<article><front><article-meta><funding-group><funding-statement>Paid by the Milk Board.</funding-statement></funding-group></article-meta></front><body><sec><title>Methods</title><p>We tested.</p></sec><sec><title>Data availability</title><p>On request.</p></sec></body><back><ack><p>We thank Ana.</p></ack><fn-group><fn fn-type="COI-statement"><p>Dr. Li sells creatine.</p></fn><fn><p>See online.</p></fn></fn-group><notes><title>Funding</title><p>Paid by the Milk Board.</p></notes><ref-list><ref>Fund X</ref></ref-list></back></article>`);
    expect(s.map((x) => x.title)).toEqual(["Methods", PAID]); const t = s[1]!.text; expect(t).toContain("Dr. Li sells creatine."); expect(t).toContain("Ana"); expect(t.match(/Milk Board/g)).toHaveLength(1); expect(t).not.toMatch(/See online|On request|Fund X/);
    expect(excerpt([{ title: "Methods", text: "a ".repeat(9000) }, s[1]!])).not.toContain("Milk Board");
  });
  it("asks PubMed Central when Europe PMC doesn't answer, sends nothing personal, and doesn't keep a bad answer", async () => {
    const urls: string[] = []; let good = false; const lib = new Library(new Fetcher(new DiskCache(mkdtempSync(path.join(tmpdir(), "p-")), 1e7), (async (u: string) => { urls.push(String(u)); return String(u).includes("ebi.ac.uk") ? new Response("down", { status: 500 }) : new Response(good ? "<article><body><p>Hi</p></body></article>" : "<error/>"); }) as unknown as typeof fetch), () => undefined);
    const p = found({ pmcid: "PMC12", openFull: true }); await expect(lib.articleXml(p)).rejects.toThrow(); good = true; expect(await lib.articleXml(p)).toContain("<body>");
    expect(urls.filter((u) => u.includes("eutils"))).toHaveLength(2); expect(urls.join()).not.toMatch(/email|mailto/);
  });
  it("keeps the headings inside an abstract apart from its text", () => {
    const a = (abstractText: string) => fromEuropePmc({ resultList: { result: [{ id: "1", source: "MED", title: "T <i>x</i>", abstractText }] } })[0]!;
    expect(a("<h4>Abstract</h4><h4>Objective</h4>To test.<h4>RESULTS:</h4>It rose.<h4>End</h4>").abstract).toBe("Objective: To test. RESULTS: It rose. End"); expect(a("").title).toBe("T x"); expect(a("Rose by 5<sub>x</sub>%.").abstract).toBe("Rose by 5x%.");
  });
  it("asks again after an answer that wasn't JSON", async () => {
    let n = 0; const f = new Fetcher(new DiskCache(mkdtempSync(path.join(tmpdir(), "p-")), 1e7), (async () => new Response(n++ ? '{"a":1}' : "<html>")) as unknown as typeof fetch), q = new Queue(0);
    await expect(f.json("https://x.test/", { queue: q })).rejects.toThrow("couldn't be read"); expect(await f.json("https://x.test/", { queue: q })).toEqual({ a: 1 });
  });
});

describe("names and citations", () => {
  const smiths = [paper("P1", { authors: [{ family: "Smith", given: "A" }], year: 2020 }), paper("P2", { title: "Recall and creatine in runners", authors: [{ family: "Smith", given: "B" }], year: 2020 }), paper("P3")];
  it("tells two papers by the same name and year apart", () => { expect(Object.values(labels(smiths))).toEqual(["Smith 2020a", "Smith 2020b", "Rawson 2011"]); });
  it("allows a study the reader named, and turns bare numbers into citations", () => {
    expect(guard("Jones (2004) isn't in the table.", smiths, false, "What about Jones (2004)?").text).toBe("Jones (2004) isn't in the table.");
    expect(guard("As P2 shows, and P99 doesn't.", smiths).text).toBe("As [P2] shows, and P99 doesn't.");
    expect(guard("The P2 wave grew [P1].", [paper("P1", { title: "The P2 wave in adults" }), smiths[1]!]).text).toBe("The P2 wave grew [P1].");
  });
  it("writes organizations, asterisks and other scripts safely in every format", () => {
    const p = paper("P1", { title: "A* search & {braces} in 50% of 日本 cases", authors: [{ family: "Food and Drug Administration", given: "" }, { family: "O’Brien", given: "Zoë" }], volume: "3", pages: "10-19" });
    expect(bibtex([p])).toMatch(/author = \{\{Food and Drug Administration\} and O’Brien, Zoë\}/); expect(cite(p, "apa").replaceAll("\\*", "")).not.toMatch(/A\*/);
    const r = ris([p]); expect(r).toMatch(/^TY {2}- JOUR\r?\n/); expect(r).toContain("AU  - Food and Drug Administration"); expect(r).toContain("SP  - 10"); expect(r).toContain("EP  - 19"); expect(r).toMatch(/ER {2}- \r?\n/); for (const l of r.split(/\r?\n/)) if (l) expect(l).toMatch(/^[A-Z][A-Z0-9] {2}- /);
  });
});

describe("how the studies split", () => {
  it("counts by kind, leaves out hidden and retracted ones, and warns of double counting", () => {
    const l = [judged("P1", "supports", "Meta-analysis"), judged("P2", "supports"), judged("P3", "opposes"), judged("P4", "opposes", "Randomized trial", { retracted: true }), judged("P5", "mixed", "Randomized trial", { hidden: true }), judged("P6", "unclear"), paper("P7")], s = splitOf(l, labels(l), { P1: ["P2"] });
    expect(s.counts).toEqual({ supports: 2, mixed: 0, opposes: 1 }); expect([s.tested, s.unclear, s.retracted, s.unread]).toEqual([3, 1, 1, 1]); expect(s.rows.map((r) => r.id)).toEqual(["pooled", "trials"]); expect(s.lead).toBe("2 support it and 1 opposes it.");
    expect(s.notes.join(" ")).toMatch(/counted twice/); expect(s.notes.join(" ")).toMatch(/so few studies/);
    expect(splitOf(l, labels(l), { P1: ["P4", "P5"] }).notes.join(" ")).not.toMatch(/counted twice/); expect(splitOf([], {}).lead).toBe("");
  });
  it("doesn't let Claude call thin evidence strong", () => {
    const s = { level: "strong" as const, summary: "" }; expect(ceiling(s, []).level).toBe("very limited"); expect(ceiling(s, [judged("P1", "unclear")]).level).toBe("very limited"); expect(ceiling(s, [judged("P1", "supports")]).level).toBe("limited");
    expect(ceiling(s, [judged("P1", "supports", "Meta-analysis")]).level).toBe("strong"); expect(ceiling({ ...s, level: "very limited" }, [1, 2, 3].map((n) => judged(`P${n}`, "supports"))).level).toBe("very limited");
  });
});

describe("the wide search", () => {
  const many = (n: number, from = 1) => Array.from({ length: n }, (_, i) => found({ doi: `10.9/${i + from}`, work: `W${i + from}`, title: `Creatine memory adults, separate trial number ${i + from}` })), rules = { include: ["Adults"], exclude: ["Animals"] };
  it("counts honestly, judges each paper once, and starts over only when the rules change", async () => {
    const t = thread([paper("P1", { doi: "10.9/1", title: many(1)[0]!.title })]), d = deps(verdicts, { search: async () => [{ source: "OpenAlex", papers: [...many(70), found({ title: "No abstract here but about creatine memory", doi: "10.9/x", abstract: "" })] }, { source: "arXiv", papers: [], failed: "x" }] });
    const p = await searchWidely(t, rules, ["creatine memory"], 60, d, () => {}); expect(p.wide).toMatchObject({ records: 71, unique: 71, known: 1, short: 1, beyond: 9, down: ["arXiv"] }); expect(p.items).toHaveLength(60); expect(t.papers).toHaveLength(1);
    const n = noteOf(p, 1); expect(n.keep + n.maybe + n.out + n.unjudged).toBe(n.total); expect(n.unjudged).toBe(0); const runs = d.runs.length; expect(runs).toBe(4);
    p.items[0]!.verdict = "maybe"; p.items[0]!.byReader = true; await searchWidely(t, rules, ["creatine memory"], 60, d, () => {}); expect(d.runs).toHaveLength(runs); expect(p.items).toHaveLength(60);
    await searchWidely(t, { ...rules, exclude: [] }, ["creatine memory"], 60, d, () => {}); expect(d.runs.length).toBe(runs + 4); expect(p.items[0]).toMatchObject({ verdict: "maybe", byReader: true });
  });
  it("accepts only clear verdicts about papers it was given", () => {
    const c = [{ ...found(), id: "C1", from: [] }] as Candidate[], ok = (s: string) => readVerdict(s, c, rules);
    expect(ok('{"id":"C1","verdict":"OUT","rule":"x1","why":"Mice"},')).toMatchObject({ verdict: "out", rule: "x1" }); expect(ok('{"id":"C1","verdict":"out","rule":"x9"}')!.rule).toBeUndefined(); expect(ok('{"id":"C1","verdict":"keep","rule":"i1"}')!.rule).toBeUndefined();
    for (const bad of ['{"id":"C2","verdict":"keep"}', '{"id":"C1","verdict":"great"}', "Sure! Here you go", "null", ""]) expect(ok(bad), bad).toBeNull();
  });
  it("keeps what was judged when some batches fail, and says so when the plan's limit is reached", async () => {
    let n = 0; const search = async () => [{ source: "OpenAlex", papers: many(40) }], t = thread(), d = deps((o) => (n++ === 1 ? "nonsense" : verdicts(o)), { search });
    const p = await searchWidely(t, rules, ["q"], 60, d, () => {}); expect(noteOf(p, 1).unjudged).toBe(15);
    await expect(searchWidely(thread(), rules, ["q"], 60, deps(() => "LIMIT", { search }), () => {})).rejects.toThrow("limit");
    await expect(searchWidely(thread(), rules, ["q"], 60, deps(verdicts), () => {})).rejects.toThrow("None of the databases answered");
  });
  it("follows citations both ways and says when a paper isn't known", async () => {
    const t = thread([paper("P1", { work: "W500" })]), d = deps(verdicts, { references: async () => [{ work: "W500", doi: "10.1/p1", refs: ["W1", "W2"], similar: ["W3"] }], works: async (ids: string[]) => ids.map((w) => many(1, Number(w.slice(1)))[0]), citing: async () => ({ total: 9, papers: many(2, 20).map((x) => ({ paper: x, refs: ["W500"] })) }) });
    expect(await relatedTo(t, t.papers[0]!, "cited", d)).toMatchObject({ total: 2, ids: ["C1", "C2"] }); expect((await relatedTo(t, t.papers[0]!, "cites", d)).total).toBe(9); await relatedTo(t, t.papers[0]!, "similar", d);
    expect(d.pool.get(t).items.map((c) => c.from[0]!.how)).toEqual(["cited", "cited", "cites", "cites", "similar"]); expect(d.runs).toHaveLength(0);
    await expect(relatedTo(t, t.papers[0]!, "cited", deps(verdicts))).rejects.toThrow("no entry");
  });
  it("moves chosen papers into the table once, within its limits", async () => {
    const t = thread([paper("P1")]), row = (o: RunOptions) => [...o.prompt.matchAll(/id="(P\d+)"/g)].map((m) => JSON.stringify({ id: m[1], relevant: false, result: { v: "Better", q: ["Creatine memory adults"] } })).join("\n"), d = deps(row); d.pool.set(t, { last: 25, items: many(25).map((f, i) => ({ ...f, id: `C${i + 1}`, from: [], verdict: "keep" as const })) });
    expect(await addFound(t, ["C1", "C1", "C2"], d, () => {})).toEqual(["P2", "P3"]); expect(t.papers).toHaveLength(3); expect(t.papers[1]).toMatchObject({ picked: true, state: "done" }); expect(t.papers[1]).not.toHaveProperty("verdict");
    await expect(addFound(t, ["C1"], d, () => {})).rejects.toThrow("no longer"); await expect(addFound(t, Array.from({ length: 21 }, (_, i) => `C${i + 3}`), d, () => {})).rejects.toThrow("at most 20");
  });
});

describe("watching a question", () => {
  it("notes what exists the first time, then reports only what is new, and a retraction once", async () => {
    const old = found({ doi: "10.9/1", title: "Creatine improves memory adults, known trial" }), fresh = found({ doi: "10.9/2", title: "Creatine improves memory adults, brand new trial" }), off = found({ doi: "10.9/3", title: "Soil in northern bogs", abstract: "Peat and water. ".repeat(20) }); let now = [old], bad = false;
    const t = thread([paper("P1")]); t.watch = { since: Date.now(), last: 0, seen: [] }; const d = deps(() => "", { recent: async () => now, check: async () => ({ found: bad ? [found({ doi: "10.1/p1", title: t.papers[0]!.title, retracted: true })] : [], ok: true }) });
    expect(await lookForNew(t, d)).toEqual({ fresh: 0, retracted: [] }); now = [old, fresh, off]; bad = true;
    expect(await lookForNew(t, d)).toEqual({ fresh: 1, retracted: ["P1"] }); expect(d.pool.get(t).items.map((c) => c.doi)).toEqual(["10.9/2"]); expect(await lookForNew(t, d)).toEqual({ fresh: 0, retracted: [] }); expect(d.runs).toHaveLength(0);
  });
});

describe("answers", () => {
  const writing = (phase: Answer["phase"], text = ""): Answer => ({ type: "answer", phase, text, status: text ? "done" : "working", activity: [] }) as unknown as Answer;
  it("keeps the old answer when writing it again fails", async () => {
    const t = thread([judged("P1", "supports")]), a = writing("deep", "Old [P1]."); t.items.push(a); await rewrite(t, deps(() => "LIMIT")).catch(() => {}); expect((t.items.at(-1) as Answer).text).toBe("Old [P1].");
    await rewrite(t, deps(() => 'New [P1].\n```json\n{"strength":"strong","summary":"Yes."}\n```')); expect((t.items.filter((i) => i.type === "answer").at(-1) as Answer).text).toBe("New [P1]."); expect(t.strength?.level).toBe("limited");
  });
  it("leaves nothing half-read behind when it is stopped", async () => {
    const t = thread(), stop = new AbortController(), q = writing("quick"), d = deps((o) => { if (o.system.includes('"queries"')) return '{"claim":"C.","field":"health","queries":["creatine"]}'; stop.abort(); return "x"; }, { search: async () => [{ source: "OpenAlex", papers: [found({ doi: "10.9/1" })] }] }); (d as { signal: AbortSignal }).signal = stop.signal; t.items.push(q);
    await research(t, "Does creatine improve memory?", q, writing("deep"), d).catch(() => {}); expect(t.papers.some((p) => p.state === "reading")).toBe(false);
  });
});

describe("the written report", () => {
  it("is a sound Word file, whatever the text holds", () => {
    const t = thread([judged("P1", "supports", "Meta-analysis", { title: "A* <b> & \u0007 \ud800 𝛼 日本", authors: [{ family: "Li & Sons", given: "" }] }), judged("P2", "opposes")]); t.strength = { level: "limited", summary: "A 5* <result>" };
    t.items.push({ type: "answer", phase: "deep", status: "done", activity: [], text: "## Found\n\nIt **rose** 5 * 3 [P1][P2].\n\n* one [P1]\n1. two\n\n---\n" } as unknown as Answer);
    const b = report(t, t.papers, undefined, { keep: 0, maybe: 0, out: 0 }), files: Record<string, string> = {}; for (let i = 0; b.readUInt32LE(i) === 0x04034b50; ) { const n = b.readUInt16LE(i + 26), size = b.readUInt32LE(i + 18), name = b.toString("utf8", i + 30, i + 30 + n); files[name] = inflateRawSync(b.subarray(i + 30 + n, i + 30 + n + size)).toString("utf8"); i += 30 + n + size; }
    const x = files["word/document.xml"]!; expect(Object.keys(files)).toContain("[Content_Types].xml"); expect(x).toContain("Li &amp; Sons"); expect(x).toContain("日本"); expect(x).not.toMatch(/[\u0000-\u0008]|\[P\d+\]|\*\*|&(?!amp;|lt;|gt;|quot;)/);
    const open: string[] = []; for (const m of x.matchAll(/<(\/?)([\w:]+)[^>]*?(\/?)>/g)) if (m[1]) expect(open.pop()).toBe(m[2]); else if (!m[3]) open.push(m[2]!); expect(open).toEqual([]);
  });
});
