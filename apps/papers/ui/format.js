// Names, sorting and the plain-language meaning of each kind of study.
const brief = (s) => (s.length > 26 ? `${s.slice(0, Math.max(s.lastIndexOf(" ", 24), 12)).replace(/[,;]$/, "").replace(/ (on|of|for|and|the)$/, "")}…` : s);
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
export const SIDES = ["supports", "mixed", "opposes"];
const POSITIONS = [...SIDES, "unclear"], TYPE_ORDER = Object.keys(TYPES);
export const POSITION = { supports: "Supports", opposes: "Opposes", mixed: "Mixed", unclear: "Unclear" };
/** How many people a study looked at. A count of studies or animals isn't one. */
const people = (p) => { const w = p.cells.who; return w?.n && (w.unit ? w.unit === "people" : !/^(Meta-analysis|Systematic review|Lab or animal study|Benchmark or data analysis|Model or simulation)$/.test(p.cells.type?.value ?? "")) ? w.n : -1; };
const place = (list, x) => { const i = list.indexOf(x); return i < 0 ? 99 : i; };
export const SORTS = {
  relevance: ["Closest first", null],
  newest: ["Newest first", (a, b) => (b.year ?? 0) - (a.year ?? 0)],
  oldest: ["Oldest first", (a, b) => (a.year ?? 9999) - (b.year ?? 9999)],
  largest: ["Most people studied first", (a, b) => people(b) - people(a) || (b.cells.who?.n ?? -1) - (a.cells.who?.n ?? -1)],
  type: ["Strongest type of study first", (a, b) => place(TYPE_ORDER, a.cells.type?.value) - place(TYPE_ORDER, b.cells.type?.value)],
  position: ["Grouped by position", (a, b) => place(POSITIONS, a.cells.stance?.value) - place(POSITIONS, b.cells.stance?.value)],
  cited: ["Most cited first", (a, b) => (b.cited ?? -1) - (a.cited ?? -1)],
};
export const sorted = (papers, key) => (SORTS[key]?.[1] ? [...papers].sort(SORTS[key][1]) : papers);
/** What the Filter menu and the chat can narrow the table down by. */
export const NO_FILTER = { positions: [], types: [], since: null, until: null, words: "", full: false };
const plain = (s) => s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
export function fits(p, f) {
  const has = (l, x) => !l.length || l.some((y) => y.toLowerCase() === (x ?? "").toLowerCase());
  if (!has(f.positions, p.cells.stance?.value) || !has(f.types, p.cells.type?.value) || (f.since && !(p.year >= f.since)) || (f.until && !(p.year && p.year <= f.until)) || (f.full && p.read !== "full")) return false;
  const want = plain(f.words).split(/\s+/).filter(Boolean); if (!want.length) return true;
  const text = plain([p.title, p.venue, ...p.authors.map((a) => `${a.given} ${a.family}`), ...Object.values(p.cells).map((c) => c?.value ?? "")].join(" ")); return want.every((w) => text.includes(w));
}
/** The active filter in words, or nothing. */
export const describe = (f) => names([f.positions.length && `those that ${f.positions.map((x) => ({ supports: "support it", opposes: "oppose it", mixed: "are mixed", unclear: "are unclear" })[x]).join(" or ")}`, f.types.length && `of the type ${f.types.join(" or ").toLowerCase()}`, f.since && f.until ? `from ${f.since} to ${f.until}` : f.since ? `from ${f.since} on` : f.until && `up to ${f.until}`, f.full && "read in full", f.words.trim() && `with “${f.words.trim()}”`].filter(Boolean));
export const date = (ms) => new Date(ms).toLocaleDateString(undefined, { month: "long", day: "numeric", year: "numeric" });
