// Names, sorting and the plain-language meaning of each kind of study.
// Some papers are signed by an organization with a very long name.
const brief = (s) => (s.length > 26 ? `${s.slice(0, s.lastIndexOf(" ", 24)).replace(/[,;]$/, "").replace(/ (on|of|for|and|the)$/, "")}…` : s);
export const shortName = (p) => `${p.authors[0] ? brief(p.authors[0].family) : `“${p.title.split(" ").slice(0, 4).join(" ")}…”`}${p.year ? ` ${p.year}` : ""}`;
export const byline = (p) => { const a = p.authors.map((x) => brief(x.family)); return a.length > 2 ? `${a[0]} and others` : a.join(" and ") || (p.own && !p.own.matched ? "Your PDF" : "No authors listed"); };
export const names = (l) => (l.length < 2 ? l.join("") : `${l.slice(0, -1).join(", ")} and ${l.at(-1)}`);
export const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** From the kind that usually settles a question best to the kind that settles it least. */
export const TYPES = {
  "Meta-analysis": "Pools the numbers from many studies into one estimate. It is only as good as the studies it pools.",
  "Systematic review": "Finds and judges every study on a question by a fixed method, so results can't be picked to suit a view.",
  "Randomized trial": "People are put into groups by chance, so the groups should differ only in what is being tested. This is what lets it show cause.",
  "Natural experiment": "Uses an event outside the researchers' control, such as a law that changed in one state only, as if it were an experiment.",
  "Non-randomized trial": "Something is tried and compared, but the groups weren't made by chance, so they may have differed from the start.",
  "Cohort study": "Follows groups of people over time. It can show what tends to come first, but other differences between the groups may explain the result.",
  "Case-control study": "Compares people who have a condition with people who don't, looking back at what differed.",
  "Survey or cross-sectional study": "Looks at one moment in time. It can show that two things go together, but not which one causes the other.",
  "Benchmark or data analysis": "Measures performance on set tasks, or analyzes records that already exist.",
  "Lab or animal study": "Tests cells, tissue or animals. Results often don't carry over to people.",
  "Model or simulation": "Works out what should happen under stated assumptions, and is only as good as those assumptions.",
  "Qualitative study": "Uses interviews or observation to understand how and why, not how much.",
  "Review": "An expert's overview. The author chooses which studies to include.",
  "Case report": "Describes one or a few cases. It can raise a question but not settle it.",
  "Commentary": "An opinion or argument, not new evidence.",
};
const POSITIONS = ["supports", "mixed", "opposes", "unclear"], TYPE_ORDER = Object.keys(TYPES);
export const POSITION = { supports: "Supports", opposes: "Opposes", mixed: "Mixed", unclear: "Unclear" };
const place = (list, x) => { const i = list.indexOf(x); return i < 0 ? 99 : i; };
export const SORTS = {
  relevance: ["Closest to the question", null],
  newest: ["Newest first", (a, b) => (b.year ?? 0) - (a.year ?? 0)],
  oldest: ["Oldest first", (a, b) => (a.year ?? 9999) - (b.year ?? 9999)],
  largest: ["Largest study first", (a, b) => (b.cells.who?.n ?? -1) - (a.cells.who?.n ?? -1)],
  type: ["Strongest type of study first", (a, b) => place(TYPE_ORDER, a.cells.type?.value) - place(TYPE_ORDER, b.cells.type?.value)],
  position: ["Grouped by position", (a, b) => place(POSITIONS, a.cells.stance?.value) - place(POSITIONS, b.cells.stance?.value)],
  cited: ["Most cited first", (a, b) => (b.cited ?? -1) - (a.cited ?? -1)],
};
export const sorted = (papers, key) => (SORTS[key]?.[1] ? [...papers].sort(SORTS[key][1]) : papers);
/** "4 support it, 2 oppose it and 1 is mixed", leaving out retracted papers. */
export function tally(papers) {
  const n = (k) => papers.filter((p) => !p.hidden && !p.retracted && p.cells.stance?.value === k).length, s = n("supports"), o = n("opposes"), m = n("mixed");
  const parts = [s && `${s} ${s === 1 ? "supports" : "support"} it`, o && `${o} ${o === 1 ? "opposes" : "oppose"} it`, m && `${m} ${m === 1 ? "is" : "are"} mixed`].filter(Boolean);
  return parts.length ? `${names(parts)}.` : "";
}
