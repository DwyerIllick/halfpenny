// Writes spoken numbers, money, percentages, dates, times and addresses the usual way. The speech model already does much of this.
const ONES: Record<string, number> = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19 };
const TENS: Record<string, number> = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const ORDINALS: Record<string, number> = { first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10, eleventh: 11, twelfth: 12, thirteenth: 13, fourteenth: 14, fifteenth: 15, sixteenth: 16, seventeenth: 17, eighteenth: 18, nineteenth: 19, twentieth: 20, thirtieth: 30 };
const alt = (o: object) => Object.keys(o).join("|");
const WORD = `(?:${alt(ONES)}|${alt(TENS)}|hundred|thousand)`;
export const NUMBER_WORD = new RegExp(`^${WORD}$`, "i");
export const MONTH = "(?:January|February|March|April|May|June|July|August|September|October|November|December)";
export const DAY = "(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)";

/** "two hundred and fifty" is 250. Returns null when the words don't form one number, as in "two three". */
export function numberFrom(words: string): number | null {
  let total = 0, part = 0, last = "";
  for (const w of words.toLowerCase().split(/[\s-]+/)) {
    if (w === "and") { if (last !== "hundred" && last !== "thousand") return null; last = "and"; continue; }
    if (w in ONES) { if (last === "one" || (last === "ten" && (ONES[w]! > 9 || ONES[w] === 0))) return null; part += ONES[w]!; last = "one"; }
    else if (w in TENS) { if (last === "one" || last === "ten") return null; part += TENS[w]!; last = "ten"; }
    else if (w === "hundred") { if (!part || part > 99 || last === "hundred") return null; part *= 100; last = "hundred"; }
    else if (w === "thousand") { if (!part || total) return null; total = part * 1000; part = 0; last = "thousand"; }
    else return null;
  }
  return last === "and" ? null : total + part;
}
const yearFrom = (w: string): number | null => {
  const p = w.toLowerCase().split(/[\s-]+/), head = p[0] === "nineteen" ? 19 : p[0] === "twenty" ? 20 : 0, rest = p.slice(1).join(" ");
  if (!head || !rest) return null;
  const n = rest.startsWith("oh ") ? numberFrom(rest.slice(3)) : numberFrom(rest);
  return n != null && n < 100 && (n > 9 || rest.startsWith("oh ")) ? head * 100 + n : null;
};
const commas = (n: number) => (n >= 10000 ? n.toLocaleString("en-US") : String(n));

export function numbers(s: string): string {
  const run = `${WORD}(?:[\\s-]+(?:and\\s+)?${WORD})*`, big = "(?:hundred|thousand|million|billion|trillion)";
  // Dates first, so "March third, twenty twenty seven" isn't read as a sum.
  s = s.replace(new RegExp(`\\b(${MONTH}) (?:the )?((?:twenty|thirty)[- ])?(${alt(ORDINALS)})\\b`, "gi"), (_m, m: string, t: string | undefined, o: string) => `${m} ${(t ? TENS[t.trim().replace("-", "").toLowerCase()]! : 0) + ORDINALS[o.toLowerCase()]!}`);
  s = s.replace(new RegExp(`\\b(${MONTH}) (\\d{1,2})(?:st|nd|rd|th)\\b`, "g"), "$1 $2");
  s = s.replace(new RegExp(`\\b(${MONTH}(?: \\d{1,2})?),? ((?:nineteen|twenty)[- ](?:oh[- ])?(?:${alt(ONES)}|${alt(TENS)})(?:[- ](?:${alt(ONES)}))?)\\b`, "gi"), (m, d: string, y: string) => { const n = yearFrom(y); return n ? `${d}${/\d/.test(d) ? "," : ""} ${n}` : m; });
  // "three point five" and spoken whole numbers. Small ones stay as words unless a unit follows.
  s = s.replace(new RegExp(`\\b(${run}|\\d+) point ((?:(?:${alt(ONES)})\\b ?)+)`, "gi"), (m, a: string, b: string) => { const n = /^\d/.test(a) ? Number(a) : numberFrom(a), d = b.trim().split(/\s+/).map((x) => ONES[x.toLowerCase()]); return n == null || d.some((x) => x! > 9) ? m : `${n}.${d.join("")}${b.endsWith(" ") ? " " : ""}`; });
  s = s.replace(new RegExp(`\\b${run}\\b(?=(\\s+(?:percent|per cent|dollars?|cents?|million|billion|trillion|[ap]\\.?m\\b))?)`, "gi"), (m: string, unit: string | undefined, at: number) => {
    const n = numberFrom(m); if (n == null) return m;
    const start = at === 0 || /[.?!\n]\s*$/.test(s.slice(0, at));
    return unit || (n >= 10 && !start) ? commas(n) : m;
  });
  s = s.replace(/(\d)\s+(?:percent|per cent)\b/gi, "$1%");
  s = s.replace(new RegExp(`(?<![$\\d.,])(\\d[\\d,.]*\\d|\\d)( ${big})? dollars?(?: and (\\d{1,2}) cents)?`, "gi"), (_m, n: string, b: string | undefined, c: string | undefined) => `$${n}${c ? `.${c.padStart(2, "0")}` : ""}${b ?? ""}`);
  // Times. A clock time written with a period is only changed where the sentence is plainly about time.
  s = s.replace(/\b(\d{1,2})[.:]?([0-5]\d)?\s*([ap])\.?\s?m\b(\.?)(?=(\s+\S)?)/gi, (m, h: string, min: string | undefined, ap: string, dot: string, next: string | undefined) => {
    if (Number(h) > 12 || Number(h) < 1) return m;
    const ends = dot && (!next || /[A-Z]/.test(next.trim())); return `${Number(h)}${min ? `:${min}` : ""} ${ap.toUpperCase()}M${ends ? "." : ""}`;
  });
  s = s.replace(/\b(\d{1,2}) ([0-5]\d) (?=[AP]M\b)/g, "$1:$2 ");
  const aboutTime = /\b\d{1,2}(:\d\d)? [AP]M\b|\b(meet|meeting|arrive|leave|start|begin|end|open|close|train|flight|call|appointment|lunch|dinner|breakfast)\w*\b/i.test(s);
  if (aboutTime) s = s.replace(/\b(at|by|until|till|before|after|around) (\d{1,2})\.([0-5]\d)\b(?!\s*(?:%|per|percent|million|billion|dollars|euros|pounds|each|miles|km|kilos?)|\.\d|\d)/gi, (m, w: string, h: string, min: string) => (Number(h) >= 1 && Number(h) <= 23 ? `${w} ${h}:${min}` : m));
  return s;
}

const ENDINGS = "com|org|net|edu|gov|io|dev|ai|app|co|uk|us|ca|au|de|fr|info|me|tv";
/** "jane dot smith at example dot com" and "example dot org slash help". */
export function addresses(s: string): string {
  s = s.replace(new RegExp(`\\b([a-z0-9-]+) dot (${ENDINGS})\\b(?: dot (uk|au)\\b)?`, "gi"), (_m, a: string, b: string, c: string | undefined) => `${a}.${b}${c ? `.${c}` : ""}`);
  s = s.replace(new RegExp(`\\b(www|[a-z0-9-]+) dot ([a-z0-9-]+\\.(?:${ENDINGS}))\\b`, "gi"), "$1.$2");
  const domain = `[a-z0-9-]+(?:\\.[a-z0-9-]+)*\\.(?:${ENDINGS})`;
  s = s.replace(new RegExp(`((?:\\b[\\w+-]+ (?:dot|underscore|hyphen|dash) )*[\\w.+-]+) (?:at|at sign) (${domain})\\b`, "gi"), (m, who: string, d: string, at: number, all: string) => {
    const local = who.replace(/ dot /gi, ".").replace(/ underscore /gi, "_").replace(/ (?:hyphen|dash) /gi, "-");
    const said = /\b(e-?mail|write to|address is|contact|reach|mail)\b[^.?!]*$/i.test(all.slice(0, at)) && !/^(me|us|him|her|it|them|out|up|look|is|are|here|there|online|more|directly|information|now|back|page|site|team|today|form)$/i.test(local);
    return /[._\d+]/.test(local) || said ? `${local}@${d}`.toLowerCase() : m;
  });
  s = s.replace(new RegExp(`\\b[\\w.+-]+@${domain}\\b`, "gi"), (m) => m.toLowerCase());
  s = s.replace(new RegExp(`\\b(${domain})((?: (?:forward )?slash [a-z0-9-]+)+)`, "gi"), (_m, d: string, p: string) => d.toLowerCase() + p.replace(/ (?:forward )?slash /gi, "/").toLowerCase());
  return s.replace(/\b(https?) colon slash slash /gi, (_m, p: string) => `${p.toLowerCase()}://`);
}
