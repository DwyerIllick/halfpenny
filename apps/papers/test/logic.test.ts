import { mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { RunEvent, RunOptions } from "@suite/engine";
import { guard, strengthOf } from "../src/answers.ts";
import { bibtex, cite, csv, csvCell } from "../src/cite.ts";
import { excerpt, jatsSections, pdfSections } from "../src/fulltext.ts";
import { mergeAndRank } from "../src/merge.ts";
import { DiskCache, Fetcher, Queue } from "../src/net.ts";
import { deepen, fill, readPlan, reply, research, type Deps } from "../src/pipeline.ts";
import { COLUMNS } from "../src/prompts.ts";
import { findQuote, strayNumbers } from "../src/quotes.ts";
import { fromCrossref, fromEuropePmc, calm, fromOpenAlex, Library, plain, splitName } from "../src/sources.ts";
import type { Answer, Found, Paper, Pool, Thread } from "../src/types.ts";
import { chatTools } from "../src/tools.ts";
import { emptyPool, noteOf } from "../src/wider.ts";

const found = (x: Partial<Found>): Found => ({ title: "Creatine and memory in healthy adults", authors: [{ family: "Rawson", given: "Eric S" }], year: 2011, venue: "Amino Acids", labels: ["article"], abstract: "x".repeat(300), url: "https://doi.org/10.1/a", sources: ["OpenAlex"], cited: 3, preprint: false, retracted: false, ...x });
const paper = (id: string, x: Partial<Paper> = {}): Paper => ({ ...found({}), id, read: "none", state: "waiting", cells: {}, ...x });
const pools = () => { const all = new Map<Thread, Pool>(); return { get: (t: Thread) => { if (!all.has(t)) all.set(t, emptyPool()); return all.get(t)!; }, set: (t: Thread, p: Pool) => { all.set(t, p); t.pool = noteOf(p, (t.pool?.rev ?? 0) + 1); } }; };
const src = (text: string) => [{ from: "abstract" as const, sections: [{ title: "", text }] }];

describe("quotes", () => {
  const text = "In a double-blind trial, twenty-two healthy adults took 5 g/day. Scores rose by −0.35 points (95% CI 0.12–0.58; p < 0.05). The exami\u00adnation lasted 12.5 weeks.";
  it("finds passages despite different punctuation, spacing and dashes, and returns the paper's own wording", () => {
    const q = findQuote("“twenty two healthy   adults took 5 g/day”", src(text))!;
    expect(q.text).toBe("twenty-two healthy adults took 5 g/day."); expect(q.before).toContain("double-blind"); expect(q.after).toContain("Scores rose");
    expect(findQuote("The examination lasted 12.5 weeks", src(text))).not.toBeNull();
  });
  it("rejects anything changed, cut mid-number or missing", () => {
    for (const bad of ["Scores rose by 0.35 points", "Scores rose by -0.36 points", "95% CI 0.12-0.5", "p > 0.05). The examination", "lasted 125 weeks", "The examination lasted 12", "healthy adults ... Scores rose", "enty-two healthy adults", "adults"]) expect(findQuote(bad, src(text)), bad).toBeNull();
    expect(findQuote("Scores rose by -0.35 points", src(text))).not.toBeNull();
  });
  it("catches numbers the passage doesn't have", () => {
    expect(strayNumbers("22 adults for 6 weeks", ["twenty-two adults for six weeks"])).toEqual([]);
    expect(strayNumbers("1,250 people, 40% better", ["1250 people improved by 14%"])).toEqual([40]);
  });
});

describe("answers can only cite papers in the table", () => {
  const papers = [paper("P1"), paper("P3", { authors: [{ family: "de la Cruz", given: "J" }] })];
  it("removes unknown numbers, links and addresses", () => {
    const g = guard("Memory improved [P1, P9]. See [this](https://evil.example/x) and doi:10.1000/xyz too (P3).", papers);
    expect(g.text).toBe("Memory improved [P1]. See this and too [P3]."); expect(g.removed).toBe(2);
  });
  it("understands a note inside the brackets", () => { expect(guard("It rose [P1, not peer reviewed].", papers).text).toBe("It rose [P1] (not peer reviewed)."); });
  it("removes sentences naming studies that aren't there, and keeps the rest", () => {
    expect(guard("It helped [P1]. Smith et al. (2019) found a large effect. Rawson et al. agreed.", papers).text).toBe("It helped [P1]. Rawson et al. agreed.");
    expect(guard("- Jones (2004) disagreed.\n- In 2004 it was common.", papers).text).toBe("- In 2004 it was common.");
    expect(guard("Cruz and colleagues saw this.", papers).text).toContain("Cruz");
  });
  it("hides a half-written number while streaming, and reads the rating", () => {
    expect(guard("It helped [P", papers, true).text).toBe("It helped");
    const raw = 'Done [P1].\n\n```json\n{"strength":"limited","summary":"It may help a little."}\n```';
    expect(guard(raw, papers).text).toBe("Done [P1]."); expect(strengthOf(raw, papers)).toEqual({ level: "limited", summary: "It may help a little." });
    expect(strengthOf('```json\n{"strength":"certain"}\n```', papers)).toBeUndefined();
  });
});

describe("databases", () => {
  it("reads names, entities and retractions", () => {
    expect(splitName("Juan de la Cruz")).toEqual({ family: "de la Cruz", given: "Juan" }); expect(splitName("Ludwig van Beethoven Jr.")).toEqual({ family: "van Beethoven Jr.", given: "Ludwig" });
    expect(calm({ family: "O'BRIEN-SMITH", given: "ANNA" })).toEqual({ family: "O'Brien-Smith", given: "Anna" }); expect(calm({ family: "UNICEF", given: "" }).family).toBe("UNICEF"); expect(calm({ family: "Li", given: "XY" })).toEqual({ family: "Li", given: "XY" });
    expect(plain("&lt;i&gt;Mice&lt;/i&gt; p &lt; 0.05 &amp; more<sub>2</sub>")).toBe("Mice p < 0.05 & more2");
    expect(fromCrossref({ message: { items: [{ DOI: "10.1/X", title: ["A"], "updated-by": [{ type: "retraction" }] }] } })[0]!.retracted).toBe(true);
    expect(fromCrossref({ message: { items: [{ DOI: "10.1/X", title: ["A"], "updated-by": [{ type: "correction" }] }] } })[0]!.retracted).toBe(false);
    expect(fromEuropePmc({ resultList: { result: [{ id: "1", source: "PPR", title: "T", pubTypeList: { pubType: ["Preprint"] } }] } })[0]!.preprint).toBe(true);
    const o = fromOpenAlex({ results: [{ id: "https://openalex.org/W1", title: "T", type: "article", is_retracted: true, abstract_inverted_index: { Memory: [0], improved: [1], "slightly.": [2] } }] })[0]!;
    expect([o.abstract, o.retracted]).toEqual(["Memory improved slightly.", true]);
  });
  it("merges copies, prefers the published version and never loses a retraction", () => {
    const r = mergeAndRank([[found({ doi: "10.1101/1", preprint: true, retracted: true, volume: "9" })], [found({ doi: "10.1/a", sources: ["Europe PMC"], openFull: true, pmcid: "PMC1" })], [found({ title: "Correction: Creatine and memory" })], [found({ title: "Bridges", abstract: "short" })]], "Does creatine improve memory?");
    expect(r).toHaveLength(1); expect(r[0]).toMatchObject({ doi: "10.1/a", preprint: false, retracted: true, openFull: true, sources: ["Europe PMC", "OpenAlex"] }); expect(r[0]!.volume).toBeUndefined();
  });
  it("keeps different papers with the same title apart when the authors differ", () => { expect(mergeAndRank([[found({ doi: "10.1/a" })], [found({ doi: "10.1/b", authors: [{ family: "Other", given: "" }] })]], "creatine")).toHaveLength(2); });
  it("sends no contact details, keeps the key out of addresses, and survives a source that is down", async () => {
    const sent: [string, any][] = [], f = (async (u: string, o: any) => { sent.push([u, o.headers]); if (u.includes("openalex")) return new Response(JSON.stringify({ results: [] })); throw new Error("offline"); }) as unknown as typeof fetch;
    const hits = await new Library(new Fetcher(new DiskCache(mkdtempSync(path.join(tmpdir(), "pp-")), 1e6), f), () => "SECRET").search(["creatine memory"], "health", undefined);
    expect(hits.filter((h) => !h.failed).map((h) => h.source)).toEqual(["OpenAlex"]);
    for (const [u, h] of sent) { expect(u).not.toMatch(/mailto|email|SECRET/); expect(h["User-Agent"]).toBe("HalfpennyPapers/0.1"); expect(!!h.Authorization).toBe(u.includes("openalex")); }
  });
  it("spaces requests out and limits the cache's size", async () => {
    const q = new Queue(40), at: number[] = []; await Promise.all([1, 2, 3].map(() => q.add(async () => { at.push(Date.now()); }))); expect(at[2]! - at[0]!).toBeGreaterThanOrEqual(76);
    const dir = mkdtempSync(path.join(tmpdir(), "pp-")), c = new DiskCache(dir, 250); for (let i = 0; i < 20; i++) c.set(`k${i}`, "x".repeat(100)); expect(readdirSync(dir).length).toBeLessThanOrEqual(2);
  });
});

describe("full text", () => {
  it("reads an article's sections without references, tables or back matter", () => {
    const s = jatsSections(`<article><body><sec><title>1. Methods</title><p>We tested 22 adults<xref ref-type="bibr">[4]</xref> twice.</p><sec><title>Dose</title><p>5 g &amp; water</p></sec><table-wrap><p>99</p></table-wrap></sec><sec><title>Funding</title><p>Money</p></sec></body><back><ref-list><p>Smith</p></ref-list></back></article>`);
    expect(s).toEqual([{ title: "Methods", text: "We tested 22 adults twice. Dose 5 g & water" }, { title: "Funding and interests", text: "Funding Money" }]);
  });
  it("splits a PDF's text, joins broken words and drops the references", () => {
    const s = pdfSections(`A Title\nAbstract\nWe exam-\nined memory.\n2 Methods\nTwenty people.\nReferences\n[1] Smith`);
    expect(s.map((x) => x.title)).toEqual(["", "Abstract", "Methods"]); expect(s[1]!.text).toBe("We examined memory.");
  });
  it("keeps excerpts of long papers small", () => { const big = "word ".repeat(8000); expect(excerpt([{ title: "Methods", text: big }, { title: "Results", text: big }, { title: "Discussion", text: `${big} One limitation is size. ${big}` }]).length).toBeLessThan(10_300); });
});

describe("export", () => {
  it("stops spreadsheet formulas and escapes quotes", () => {
    for (const bad of ["=1+1", "+1", "-A1", "@SUM(A1)", "\t=1", " =1", "＝1"]) expect(csvCell(bad)).toBe(`"'${bad}"`);
    expect(csvCell('a "b"')).toBe('"a ""b"""'); expect(csvCell(-0.5)).toBe('"-0.5"');
    expect(csv([paper("P1", { title: "=HYPERLINK(1)" })], COLUMNS)).toContain(`"'=HYPERLINK(1)"`);
  });
  const p = paper("P1", { title: "Creatine & memory: 50% better?", authors: [{ family: "Rawson", given: "ES" }, { family: "Venezia", given: "Andrew C." }], volume: "40", issue: "5", pages: "1349-1362", doi: "10.1007/s00726-011-0855-9" });
  it("writes APA and MLA", () => {
    expect(cite(p, "apa")).toBe("Rawson, E. S., & Venezia, A. C. (2011). Creatine & memory: 50% better? *Amino Acids, 40*(5), 1349–1362. https://doi.org/10.1007/s00726-011-0855-9");
    expect(cite(p, "mla")).toBe("Rawson, E. S., and Andrew C. Venezia. “Creatine & memory: 50% better?” *Amino Acids*, vol. 40, no. 5, 2011, pp. 1349–1362, https://doi.org/10.1007/s00726-011-0855-9.");
    expect(cite(paper("P2", { authors: [], venue: "", preprint: true, title: "On things" }), "apa")).toBe("On things [Preprint]. (2011). https://doi.org/10.1/a");
  });
  it("writes BibTeX with special characters escaped and unique keys", () => {
    const b = bibtex([p, p]); expect(b).toContain("@article{rawson2011creatine,"); expect(b).toContain("@article{rawson2011creatineb,"); expect(b).toContain("Creatine \\& memory: 50\\% better?"); expect(b).toContain("author = {Rawson, E. S. and Venezia, Andrew C.}"); expect(b).toContain("pages = {1349--1362}");
  });
});

describe("from question to table, with a stand-in for Claude", () => {
  const abstract = `We ran a randomized trial. Twenty-two healthy adults took creatine for 6 weeks. Memory scores rose by 12% compared with placebo. ${"More detail follows here. ".repeat(8)}`;
  const pool = [1, 2, 3].map((n) => found({ title: `Creatine and memory, trial number ${n} of several`, doi: `10.1/${n}`, abstract }));
  const thread = (): Thread => ({ id: "t", title: "t", when: 0, busy: true, items: [], claim: "", papers: [], columns: [...COLUMNS], progress: "", search: { records: 0, unique: 0, sources: [], down: [] }, last: 0 });
  const answer = (phase: Answer["phase"]): Answer => ({ type: "answer", phase, text: "", status: "working", activity: [] });
  const cells = { type: { v: "Randomized trial", q: ["We ran a randomized trial"] }, who: { v: "22 healthy adults", q: ["Twenty-two healthy adults"], n: 22 }, method: { v: "Creatine for 8 weeks", q: ["took creatine for 6 weeks"] }, result: { v: "Memory rose 12%", q: ["Memory scores rose by 12%"] }, limits: { v: "Small", q: ["only a small number of people"] }, stance: { v: "supports", q: ["Memory scores rose by 12%"] } };
  const deps = (say: (o: RunOptions) => string, x: Partial<Deps> = {}): Deps & { runs: RunOptions[] } => { const runs: RunOptions[] = []; return { runs, async *run(o): AsyncGenerator<RunEvent> { runs.push(o); const text = say(o), use = /^TOOL (\w+) (.*)$/.exec(text); if (use) { yield { type: "action", name: use[1]!, args: {} } as RunEvent; const r = String(await o.tools!.find((x) => x.name === use[1])!.run(JSON.parse(use[2]!), new AbortController().signal)); yield { type: "text", text: `One moment. ${r}` }; yield { type: "done", text: "One moment.", sessionId: null, durationMs: 1 }; return; } if (text === "LIMIT") { yield { type: "error", kind: "limit", message: "You have reached your limit." }; return; } yield { type: "text", text }; yield { type: "done", text, sessionId: null, durationMs: 1 }; }, library: { search: async () => [{ source: "OpenAlex", papers: pool }, { source: "arXiv", papers: [], failed: "down" }], check: async () => ({ found: [found({ doi: "10.1/2", retracted: true, volume: "7", title: pool[1]!.title })], ok: true }), articleXml: async () => null, arxivPdf: async () => null, references: async () => [], works: async () => [], citing: async () => ({ total: 0, papers: [] }), recent: async () => [] }, pool: pools(), texts: { get: () => null, set() {} }, usage() {}, changed() {}, signal: new AbortController().signal, effort: "medium", ...x }; };
  const talk = (o: RunOptions) => o.system.includes('"queries"') ? '{"claim":"Creatine improves memory.","field":"health","queries":["creatine memory"]}' : o.system.includes("READ:") ? "It helps [P1][P77].\n\nREAD: P2, P1" : o.system.includes("on its own line") ? ["P1", "P2"].filter((id) => o.prompt.includes(`id="${id}"`)).map((id) => JSON.stringify({ id, relevant: true, ...cells })).join("\n") : 'Mostly yes [P2].\n```json\n{"strength":"limited","summary":"Probably a little."}\n```';

  const kit = (t: Thread, d = deps(talk), shown: object[] = []) => ({ tools: (jobs: any[], more: boolean) => chatTools(t, { d, question: "q", show: async (name, a) => { shown.push({ name, ...a }); return { shown: t.papers.map((p) => p.id) }; }, hide: (p, on) => { p.hidden = on; }, keep() {}, watch() {}, async export() {}, column: () => ({ id: "c1", title: "x", done() {} }) }, jobs, more), screen: async () => "" });

  it("fills only cells whose passages check out, and economizes on runs", async () => {
    const t = thread(), q = answer("quick"), a = answer("deep"), d = deps(talk); t.items = [{ type: "question", text: "Does creatine improve memory?" }, q, a];
    await research(t, "Does creatine improve memory?", q, a, d);
    expect([q.status, a.status, q.text, a.text]).toEqual(["done", "done", "It helps [P1].", "Mostly yes [P2]."]); expect(t.papers.map((p) => p.id)).toEqual(["P2", "P1", "P3"].filter((x) => t.papers.some((p) => p.id === x)));
    const p = t.papers.find((x) => x.id === "P1")!; expect(p.cells.who).toMatchObject({ value: "22 healthy adults", n: 22 }); expect(p.cells.result?.quotes[0]?.text).toBe("Memory scores rose by 12%");
    expect(p.cells.limits).toBeNull(); expect(p.cells.method).toBeNull(); // invented passage, and a number that isn't in the passage
    expect(p.read).toBe("abstract"); expect(t.papers.filter((x) => x.retracted)).toHaveLength(1); expect(t.strength?.level).toBe("limited"); expect(t.search.down).toEqual(["arXiv"]);
    expect(d.runs).toHaveLength(5); /* the third paper gets no row, so it is tried once more */ expect(d.runs.every((r) => !r.web && !r.editFolder)).toBe(true); expect(d.runs.at(-1)!.prompt).toContain("It helps [P1]."); expect(d.runs.at(-1)!.prompt).toContain("RETRACTED");
  });
  it("shows a clear message when the plan's limit is reached or nothing is found", async () => {
    let t = thread(), q = answer("quick"), a = answer("deep"); t.items = [q, a]; await research(t, "x", q, a, deps(() => "LIMIT")); expect(q).toMatchObject({ status: "error", error: expect.stringContaining("Your Claude plan has reached its usage limit") }); expect(t.items).toEqual([q]);
    t = thread(); q = answer("quick"); const d = deps(talk); d.library.search = async () => [{ source: "OpenAlex", papers: [] }]; await research(t, "x", q, answer("deep"), d); expect(q.error).toContain("found no studies");
  });
  it("tries again when a row comes back empty", async () => {
    const t = thread(), q = answer("quick"), a = answer("deep"); t.items = [q, a]; let n = 0;
    await research(t, "x", q, a, deps((o) => o.system.includes("on its own line") && !n++ ? '{"id":"P1","relevant":true}\n{"id":"P2","relevant":true}' : talk(o)));
    expect(t.papers.find((p) => p.id === "P2")!.cells.result?.value).toBe("Memory rose 12%"); expect(a.status).toBe("done");
  });
  it("finishes an answer the plan limit cut off, without reading papers twice", async () => {
    const t = thread(), q = answer("quick"), a = answer("deep"); t.items = [{ type: "question", text: "x" }, q, a];
    const writing = (o: RunOptions) => !/"queries"|READ:|on its own line/.test(o.system);
    await research(t, "x", q, a, deps((o) => (writing(o) ? "LIMIT" : talk(o)))); expect(a.status).toBe("error"); expect(q.text).toBe("It helps [P1].");
    for (const p of t.papers) if (p.id === "P3") p.state = "done", p.abstract = "";
    const d = deps(talk); await deepen(t, "x", q, a, d); expect(a.status).toBe("done"); expect(d.runs).toHaveLength(1);
  });
  it("adds a reader's column, and gives up cleanly", async () => {
    const t = thread(); t.papers = [paper("P1", { abstract, state: "done" })]; const c = { id: "c1", title: "Dose", ask: "dose", own: true };
    await fill(t, t.papers, [c], deps(() => '{"id":"P1","c1":{"v":"Six weeks","q":["for 6 weeks"]}}\n{"id":"P9","c1":null}')); expect(t.papers[0]!.cells.c1?.value).toBe("Six weeks");
    await expect(fill(t, t.papers, [c], deps(() => "LIMIT"))).rejects.toThrow("limit");
  });
  it("searches for more papers when a follow-up needs them", async () => {
    const t = thread(), a = answer("reply"); t.last = 1; t.papers = [paper("P1", { doi: "10.1/1", title: pool[0]!.title, abstract, state: "done" })]; let n = 0;
    const d = deps((o) => o.system.includes("on its own line") ? ["P2", "P3"].map((id) => JSON.stringify({ id, relevant: id === "P2", ...cells })).join("\n") : n++ ? "Older adults improved [P2][P3]." : "TOOL find_studies {\"queries\":[\"creatine older adults\"]}");
    await reply(t, "What about older adults?", "", a, d, kit(t, d));
    expect(t.papers.map((p) => p.id)).toEqual(["P1", "P2"]); expect(a.text).toBe("Older adults improved [P2]."); expect(a.activity.some((x) => x.startsWith("Added 1"))).toBe(true);
  });
  it("falls back to the question's words when the plan can't be read", () => { expect(readPlan("sorry", "Does creatine improve memory?")).toMatchObject({ field: "other", queries: ["creatine improve memory"] }); expect(readPlan('{"queries":["\\"a b\\" AND c"]}', "q").queries).toEqual(["a b c"]); });
});
