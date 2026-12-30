// Checks that Claude's version still says what was said. If it doesn't, the version made on this computer is used.
import { CHANGED } from "./format.ts";
import { numbers } from "./numbers.ts";
import type { Word } from "./types.ts";
const SMALL = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];
const words = (s: string): string[] => s.toLowerCase().replace(/[’]/g, "'").match(/[\p{L}\p{N}][\p{L}\p{N}']*/gu) ?? [];
const figures = (s: string) => new Set((numbers(s).toLowerCase().replace(/(\d),(?=\d{3})/g, "$1").replace(new RegExp(`\\b(${SMALL.join("|")})\\b`, "g"), (w) => String(SMALL.indexOf(w))).match(/\d+/g) ?? []).map((n) => String(Number(n))));
const same = (a: string, b: string) => a === b || (a.length > 3 && b.length > 3 && a.slice(0, Math.max(4, Math.min(a.length, b.length) - 3)) === b.slice(0, Math.max(4, Math.min(a.length, b.length) - 3)));
const share = (of: string[], within: string[]) => { if (!of.length) return 1; const set = new Set(within); return of.filter((w) => set.has(w) || within.some((x) => same(w, x))).length / of.length; };
const COMMON = new Set("a an the and or but so to of in on at for with is are was were be it that this i you we they he she".split(" "));

/** `heard` is the transcript and `local` the version made by rules. Returns what is wrong, or null when it is fine. */
export function drift(heard: string, local: string, cleaned: string, dictionary: Word[] = []): string | null {
  const h = words(heard), l = words(local), c = words(cleaned), changed = CHANGED.test(heard);
  if (!c.length) return "it was empty";
  if (c.length > h.length * 1.2 + 4) return "it was longer than what was said";
  if (c.length < l.length * (changed ? 0.4 : 0.65) - 2) return "it was shorter than what was said";
  const content = c.filter((w) => !COMMON.has(w) && !/^\d/.test(w)), added = Math.round((1 - share(content, [...h, ...l])) * content.length);
  if (added > 1 + content.length * 0.15) return "it used other words";
  if (share(l.filter((w) => !COMMON.has(w)), [...c, ...[...figures(cleaned)]]) < (changed ? 0.5 : 0.75)) return "words were missing";
  const inHeard = figures(heard), inLocal = figures(local), inClean = figures(cleaned), all = (x: Set<string>) => [...x].join("");
  // Digits may be grouped differently ("twenty twenty seven" and 2027), so a number counts as known if its digits were said.
  for (const n of inClean) if (!inHeard.has(n) && !inLocal.has(n) && !all(inHeard).includes(n) && !(Number(n) <= 10 && /^\s*\d+\. /m.test(cleaned))) return "a number was changed";
  for (const n of inLocal) if (!inClean.has(n) && !all(inClean).includes(n) && !(Number(n) <= 10 && /^\s*\d+\. /m.test(local)) && !changed) return "a number was lost";
  if (changed) for (const n of inLocal) if (!inClean.has(n) && !all(inClean).includes(n) && inClean.size < inLocal.size) return "a number was lost";
  const has = (w: string) => c.some((x) => x === w || x === `${w}'s` || `${x}'s` === w);
  const names = [...local.matchAll(/(?<=[\p{L}\p{N},;:]\s)\p{Lu}\p{L}+/gu)].map((m) => m[0].toLowerCase()).filter((w) => w !== "i");
  if (names.filter((n) => !has(n)).length > (changed ? 1 : 0)) return "a name was lost";
  if (!changed) for (const { word } of dictionary) { const w = words(word); if (w.length && w.every((x) => l.includes(x)) && !w.every(has)) return "a name was lost"; }
  for (const mark of new Set(local.match(/⟦\d+⟧/g) ?? [])) if (local.split(mark).length !== cleaned.split(mark).length) return "a snippet was lost";
  if (/⟦\d+⟧/.test(cleaned) && !/⟦\d+⟧/.test(heard)) return "it used other words";
  return null;
}
