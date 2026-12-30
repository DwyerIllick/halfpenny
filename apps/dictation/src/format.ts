// Formatting done entirely on this computer, by rules. It changes only what is clearly a slip, a spoken mark or a list, and leaves anything
// doubtful as it was said.
import { addresses, DAY, MONTH, NUMBER_WORD, numbers } from "./numbers.ts";
import type { Kind, Snippet, Style, Word } from "./types.ts";

export interface FormatOptions { style: Style; kind: Kind; tidy: boolean; words: Word[]; snippets: Snippet[] }
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const cap = (s: string) => s.replace(/^([\s"“(]*)(\p{Ll})/u, (_m, a: string, b: string) => a + b.toUpperCase());
/** Follows a mark the speaker asked for, so later steps don't remove it. */
const SAID = "\uE010";
/** Stands in for a snippet, so its text is never changed and never leaves this computer. */
export const slot = (i: number) => `⟦${i + 1}⟧`;

/** Removes notes such as [music], and the stock phrases speech models produce from near silence. */
export function cleanHeard(s: string, noSpeech = 0): string {
  const t = s.replace(/\[[^\]]*\]|♪[^♪]*♪?|\((?:music|silence|applause|laughter|noise|inaudible|coughs?|sighs?|wind[^)]*)\)/gi, " ").replace(/\s+/g, " ").trim();
  return noSpeech > 0.5 && /^(thank you( (so|very) much)?( for watching)?|thanks for watching|you|bye|okay)[.!]?$/i.test(t) ? "" : t;
}

// ---------- spoken punctuation ----------
const LITERAL_BEFORE = "(?:an?|the|this|that|these|those|another|one|each|every|any|no|some|word|words|missing|extra|your|my|our|his|her|their|its|trial|grace|time|waiting|notice|rest|cooling-off|of|first|second|third|last|final|next|long|short)";
const MARKS: [string, string][] = [["full stop", "."], ["question mark", "?"], ["exclamation (?:point|mark)", "!"], ["semi-?colon", ";"], ["comma", ","], ["colon", ":"], ["period", "."], ["em[- ]?dash", "—"]];
function spokenMarks(s: string): string {
  for (const [name, mark] of MARKS) {
    // "The trial period" and "remove the comma" talk about the word itself. "Period" is common enough that it must also end something.
    const after = name === "period" ? "(?=\\s*(?:[.,?!;:]|$|\\n|\\p{Lu}|new (?:line|paragraph)))" : name === "colon" ? "(?!\\s+(?:cancer|surgery|cleanse|health|polyps?))" : "(?!\\s+(?:key|over|after|before|splice|separated)\\b)";
    s = s.replace(new RegExp(`(?<!\\b${LITERAL_BEFORE})(^|[\\s,.?!;:]+)\\b${name}\\b${after}[.,?!;:]*`, "giu"), (m, gap: string, at: number, all: string) => (at === 0 && !gap ? m : new RegExp(`\\b${LITERAL_BEFORE}$`, "i").test(all.slice(0, at)) ? m : `${mark}${SAID}`));
  }
  s = s.replace(/[\s,]*\bopen (?:quotes?|quotation marks?)[,.]?\s*(.+?)[\s,]*\b(?:close|end) (?:quotes?|quotation marks?)\b/gi, (_m, q: string) => ` “${q}”`);
  s = s.replace(/[\s,]*\bopen paren(?:thesis|theses)?[,.]?\s*(.+?)[\s,]*\bclose paren(?:thesis|theses)?\b/gi, (_m, q: string) => ` (${q})`);
  return s;
}
function spokenBreaks(s: string): string {
  const literal = (before: string) => /\b(an?|the|this|that|each|every|another|one|our|their|your|my|whole|brand)\s*$/i.test(before);
  s = s.replace(/[\s,]*\b(?:start a new paragraph|new paragraph)\b(?!\s+(?:of|for|is|was|about|in)\b)[.,:;]*\s*/gi, (m, at: number, all: string) => (/start a/i.test(m) || !literal(all.slice(0, at)) ? "\n\n" : m));
  // A comma stays before a new line only after a greeting or sign-off, or when it was asked for.
  return s.replace(/(,?)\s*\b(?:new line|next line|line break|skip a line)\b(?!\s+(?:of|for|is|was|items?|in|character|on|at)\b)[.,:;]*\s*/gi, (m, c: string, at: number, all: string) => {
    if (literal(all.slice(0, at))) return m;
    const line = all.slice(0, at).split(/[\n.?!]/).at(-1)!.trim(); return `${c && line.split(/\s+/).length <= 5 && /^(?:hi|hello|hey|dear|good|best|kind|warm|regards|sincerely|yours|thanks|thank|many|cheers|love|take care|all the best)\b/i.test(line) ? c : ""}\n`;
  });
}

// ---------- slips ----------
export function fillers(s: string): string {
  const um = "(?:[Uu]m+|[Uu]h+m*|[Ee]rm+|[Ee]r|[Hh]m{2,}|[Mm]{2,}|[Uu]mm+|[Ee]h(?=,))";
  s = s.replace(new RegExp(`(^|[.?!\\n]["”]?)(\\s*)(?:${um}(?!-)\\b[ \\t,.…-]*)+(?=(.?))`, "gm"), (_m, a: string, b: string) => `${a}${b}\uE011`);
  s = s.replace(new RegExp(`(?:,?[ \\t]*(?:\\.{3}|…)?[ \\t]+${um}(?!-)\\b(?:\\.{3}|…|,)?)+(?=([.?!]?))`, "g"), "");
  s = s.replace(/\uE011(\p{Ll})/gu, (_m, c: string) => c.toUpperCase()).replace(/\uE011/g, "");
  s = s.replace(/,\s+(?:you know|like|I guess like),(?=\s)/g, "");
  return s.replace(/^So,\s(?=the|we|I|it|this|that)/, "So ");
}
const TWICE = new Set("that had very really no bye so ha yes many much far now there well knock never again please go long blah more hey hello night-night".split(" "));
/** "the the" and "I want to, I want to". Emphasis ("very very") and spoken digits ("five five") stay. */
export function repeats(s: string): string {
  for (let i = 0; i < 3; i++) {
    const next = s.replace(/\b((?:[\p{L}'’]+[ \t]+){0,4}[\p{L}'’]+)(?:,|\s?[-–—]|\.{3}|…)?[ \t]+\1\b(?![-'’])/giu, (m, p: string) => {
      const w = p.toLowerCase().split(/\s+/);
      return w.every((x) => TWICE.has(x) || NUMBER_WORD.test(x)) || w.includes("and") || w.includes("or") || (w.length > 1 && w.every((x) => x === w[0])) ? m : p;
    });
    if (next === s) break; s = next;
  }
  return s;
}

const STRONG = "(?:actually,? (?:no,? )?(?:wait|sorry|make (?:that|it))|no,? wait|wait,? no|no,? sorry|sorry|I mean|or rather|no,? actually|no,? make (?:that|it)|make (?:that|it)|scratch that|strike that|correction)", WEAK = "actually";
const NUM = `(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)`;
const TYPES = [
  `(?:${MONTH} \\d{1,2}(?:, \\d{4})?)`, `(?:(?:next |this |last )?${DAY}|today|tonight|tomorrow|yesterday)`, `(?:${MONTH})`,
  `(?:\\$\\d[\\d,.]*\\d(?: (?:million|billion|thousand))?|\\$\\d)`, `(?:\\d[\\d,.]*%|\\d%)`, `(?:\\d{1,2}(?::\\d\\d)? [AP]M|noon|midnight)`, `(?:\\d{1,2}:\\d\\d|\\d(?:[\\d,]*\\d)?(?:\\.\\d+)?|${NUM})`,
];
const NOT_NAMES = new Set("I I'm I'll I'd I've The A An It It's We You They He She This That There What When Where Who Why How But And So Or If Then Actually Yes No Please".split(" "));
/** Any word that shows the speaker changed their mind, used to decide how much may differ between two versions. */
export const CHANGED = /\b(actually|scratch that|strike that|never ?mind|no,? wait|wait,? no|sorry|I mean|or rather|make that|correction|forget that)\b/i;

export function corrections(s: string): string {
  // "Scratch that" removes the sentence before it.
  for (let i = 0; i < 5; i++) {
    const m = /(^|[.?!,;…\n—-])(\s*)\b(scratch that|strike that|delete that|never ?mind(?: that)?|forget that)\b[.,!]?(\s+|$)/i.exec(s); if (!m) break;
    const before = s.slice(0, m.index + (/[.?!]/.test(m[1]!) ? 1 : 0)), rest = s.slice(m.index + m[0].length);
    const bounded = m[1] !== "" || m.index === 0, alone = /[.,!]\s*$/.test(m[0]) || !rest; if (!bounded || (!alone && /mind|forget/i.test(m[3]!))) break;
    // "A table for six, scratch that, eight" is a swap, handled below.
    if (m[1] === "," && new RegExp(`^${TYPES.map((t) => t).join("|")}`, "i").exec(rest)?.[0].length === rest.replace(/[.?!]*$/, "").length && rest) break;
    const start = Math.max(...[/[.?!]["”]?\s+(?=[^.?!]*[.?!]?\s*$)/, /\n(?=[^\n]*$)/].map((r) => { const x = r.exec(before); return x ? x.index + x[0].length : 0; }));
    s = before.slice(0, start) + (start === 0 || /[.?!\n]\s*$/.test(before.slice(0, start)) ? cap(rest) : rest);
  }
  const trigger = new RegExp(`(?:\\s*[,.;…—-]+\\s*|\\s+)(${STRONG}|${WEAK})\\b,?\\s+`, "gi");
  for (let guard = 0, from = 0; guard < 8; guard++) {
    trigger.lastIndex = from; const m = trigger.exec(s); if (!m) break;
    const a = s.slice(0, m.index), b = s.slice(m.index + m[0].length), strong = !/^actually$/i.test(m[1]!), paused = /[,.;…—-]/.test(m[0].split(m[1]!)[0]!);
    const done = swap(a, b, strong, paused, /wait|mean|rather/i.test(m[1]!)); if (done) { s = done; from = 0; } else from = m.index + m[0].length - 1;
  }
  return s;
}
function swap(a: string, b: string, strong: boolean, paused: boolean, again: boolean): string | null {
  const sentence = Math.max(a.lastIndexOf(". "), a.lastIndexOf("? "), a.lastIndexOf("! "), a.lastIndexOf("\n")), floor = sentence < 0 ? 0 : sentence + 1, clause = a.slice(floor);
  let typed = false;
  for (const t of TYPES) {
    const to = new RegExp(`^(?:(?:at|on|in|for|by|to|the) )?(${t})(?![\\w:$%])`, "i").exec(b); if (!to) continue; typed = true;
    const olds = [...clause.matchAll(new RegExp(`(?<![\\w$:.])(${t})(?![\\w:%])`, "gi"))]; const old = olds.at(-1); if (!old) continue;
    const gap = clause.slice(old.index + old[0].length), rest = b.slice(to[0].length), words = gap.trim() ? gap.trim().split(/\s+/).length : 0;
    // "Ten minutes, actually make that twenty minutes": the same unit follows both.
    const unit = /^\s+([\p{L}]+)/u.exec(rest)?.[1];
    if (unit && gap.trim().toLowerCase() === unit.toLowerCase()) return a.slice(0, floor + old.index) + to[1] + rest;
    const ends = /^\s*(?:[.?!,;]|$)/.test(rest);
    // Right beside each other, or the new value closes the thought.
    if (words > 0 && !(ends && words <= 4 && paused)) continue;
    if (!ends && /^\s+(?:is|was|are|were|will|has|have|had|works?|would|can|could|should)\b/i.test(rest)) continue;
    if (words === 0 || /^[\s\w'’]+$/.test(gap)) {
      // A pause after the new value belonged to the correction, unless a new clause starts there.
      const tail = rest.replace(/^,\s+(?!(?:and|but|so|or|because|which|who|then|if|when|while|please|I|we|you|he|she|they|it)\b)/i, " ");
      return a.slice(0, floor + old.index) + to[1] + gap + tail;
    }
  }
  if (!paused) return null;
  const words = b.split(/\s+/), clean = (w: string) => w.toLowerCase().replace(/[^\p{L}\p{N}'’]/gu, "");
  // Starting the phrase again: "send it to Mark, no wait, send it to Julia", "to Paris, actually to Rome".
  const old = [...clause.matchAll(/\S+/g)], find = (n: number) => { for (let i = old.length - 1; i >= 0; i--) if (words.length >= n && words.slice(0, n).every((w, k) => old[i + k] && clean(old[i + k]![0]) === clean(w))) return i; return -1; };
  let i = strong ? find(2) : -1;
  // One repeated word is enough after "no wait", unless it is a word that turns up everywhere.
  if (i < 0 && again && !typed && /^\p{L}{3,}$/u.test(words[0] ?? "") && !/^(you|they|she|the|and|but|that|this|there|was|were|are|not|his|her|its|our|can|will)$/i.test(words[0]!)) { i = find(1); if (old.length - i > 4) i = -1; }
  if (i < 0 && /^(to|at|on|in|for|with|from|by|the|a|an)$/i.test(words[0] ?? "")) { i = find(1); if (old.length - i > 4) i = -1; if (!strong && !/^[^,.?!]{1,25}[.?!]?$/.test(b)) i = -1; }
  if (i >= 0) { const cut = a.slice(0, floor + old[i]!.index); return cut + (cut.trim() === "" || /[.?!\n]\s*$/.test(cut) ? cap(b) : b); }
  // One name for another: "ask Mark, I mean Julia".
  const name = /^(\p{Lu}[\p{L}'’-]+)(?=\s*(?:[.?!,;]|$))/u.exec(b), prior = old.at(-1)?.[0];
  if (strong && name && !NOT_NAMES.has(name[1]!) && prior && old.length > 1 && /^\p{Lu}[\p{L}'’-]+$/u.test(prior)) return a.slice(0, floor + old.at(-1)!.index) + name[1] + b.slice(name[0].length).replace(/^,\s+(?=(?:about|to|for|at|on|in|from|with|by)\b)/i, " ");
  return null;
}

// ---------- lists ----------
const COUNT = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"], ORDER = ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth"];
export function lists(s: string): string { return s.split(/(\n{2,})/).map((p) => (p.startsWith("\n") ? p : listIn(p))).join(""); }
const PROMISE = /\b(things?|steps?|reasons?|items?|points?|list|plan|tasks?|options?|questions?|following|ways?|parts?|goals?)\b/i;
function listIn(p: string): string {
  const at = "(?:^|(?<=[.?!:,;…\\n-]\\s*)|(?<=\\s))", numbered = [
    { marks: [...p.matchAll(new RegExp(`${at}(?:and |then )?(?:number|item|step) (${COUNT.join("|")}|\\d{1,2})\\b[,.:]?\\s+`, "gi"))], least: 2 },
    { marks: [...p.matchAll(/(?:^|(?<=[.?!:,;…\n]\s*))(?:and |then )?(\d{1,2})[.)]\s+(?=\p{L})/giu)], least: 2 },
    { marks: [...p.matchAll(new RegExp(`(?:^|(?<=[.?!:,;…\\n]\\s*))(?:and |then )?(${ORDER.map((o) => `${o}(?:ly)?`).join("|")})\\b(?:, (?:of all, )?|\\s+(?=an? |the ))`, "gi"))], least: 3 },
  ];
  const place = (w: string) => { const x = w.toLowerCase().replace(/ly$/, ""), i = Math.max(COUNT.indexOf(x), ORDER.indexOf(x)); return i >= 0 ? i + 1 : Number(x); };
  for (const { marks: all, least } of numbered) {
    // "She is number one" is not the start of a list. A list has pauses around its numbers, or was announced.
    const marks = all.filter((m) => /[,.:]\s*$/.test(m[0]) || m.index === 0 || /[.?!:,;…\n]\s*$/.test(p.slice(0, m.index)) || PROMISE.test(p.slice(0, all[0]!.index)));
    const run = marks.filter((m, i) => marks.slice(0, i + 1).every((x, k) => place(x[1]!) === k + 1)); // counts up from one with no gaps
    const intro = run[0] ? p.slice(0, run[0].index) : "", promised = PROMISE.test(intro);
    if (run.length >= (promised ? 2 : least)) return build(p, run, (i) => `${i + 1}. `);
  }
  const bullets = [...p.matchAll(/(?:^|(?<=[\s.,:;]))(?:and )?(?:next )?bullet ?point[s]?\b[,.:]?\s+/gi)].filter((m) => !/\b(an?|the|this|that|each|every|as|in|into|last|first)\s*$/i.test(p.slice(0, m.index)));
  return bullets.length >= (/^\s*bullet/i.test(p) ? 1 : 2) || (bullets.length === 1 && /[.,:]\s*$/.test(p.slice(0, bullets[0]!.index))) ? build(p, bullets, () => "- ") : p;
}
function build(p: string, marks: RegExpMatchArray[], label: (i: number) => string): string {
  let intro = p.slice(0, marks[0]!.index).trim(), after = "";
  const items = marks.map((m, i) => p.slice(m.index! + m[0].length, marks[i + 1]?.index ?? p.length).trim());
  // The list ends with the sentence that holds its last item.
  const last = /^(.+?[.?!])\s+(\p{Lu}[^]*)$/u.exec(items.at(-1)!); if (last) { items[items.length - 1] = last[1]!; after = last[2]!; }
  if (items.some((x) => !x || x.split(/\s+/).length > 40)) return p;
  const whole = items.some((x) => /[.?!]\s+\S/.test(x));
  const lines = items.map((x, i) => label(i) + cap(whole ? x.replace(/[,;]$/, ".") : x.replace(/[\s,;.]+(?:and)?$/, "")));
  if (intro) intro = /[?!]$/.test(intro) || intro.includes(`:${SAID}`) ? intro : intro.replace(/(?:,?\s*(?:and|then))?[.,;:]*$/, ":");
  return [intro, lines.join("\n")].filter(Boolean).join("\n") + (after ? `\n\n${after}` : "");
}

// ---------- words, snippets and the last touches ----------
/** True when one letter was changed, added or left out, but not at the start or as an ending, so plurals stay. */
function oneSlip(a: string, b: string): boolean {
  if (a === b || Math.abs(a.length - b.length) > 1 || a[0] !== b[0]) return false;
  let i = 0, j = 0; while (a[i] && a[i] === b[i]) i++; while (j < Math.min(a.length, b.length) - i && a.at(-1 - j) === b.at(-1 - j)) j++;
  return j > 0 && Math.max(a.length, b.length) - i - j === 1;
}
export function dictionary(s: string, words: Word[]): string {
  for (const { word, heard } of words) {
    for (const h of [...heard, word]) s = s.replace(new RegExp(`(?<![\\p{L}\\p{N}_@./])${esc(h).replace(/\s+/g, "\\s+")}(?![\\p{L}\\p{N}_@]|n['’]t)`, "giu"), () => word);
    // One slip in a long name, such as "Grafena" for "Grafana". Only words the model took for a name are changed.
    if (word.length >= 7 && /^\p{L}+$/u.test(word)) s = s.replace(/(?<![\p{L}@./])\p{Lu}\p{L}+/gu, (w) => (oneSlip(w.toLowerCase(), word.toLowerCase()) ? word : w));
  }
  return s;
}
const plainWords = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
/** Swaps each spoken trigger for a numbered slot. `alone` means the whole recording was one trigger. */
export function takeSnippets(s: string, snippets: Snippet[]): { text: string; alone: number | null } {
  const alone = snippets.findIndex((x) => plainWords(x.say) === plainWords(s) && plainWords(s)); if (alone >= 0) return { text: slot(alone), alone };
  const order = snippets.map((x, i) => ({ ...x, i })).sort((a, b) => b.say.length - a.say.length);
  for (const x of order) { const p = plainWords(x.say).split(" ").map(esc); if (p[0]) s = s.replace(new RegExp(`(?<![\\p{L}\\p{N}_⟦])${p.join("[^\\p{L}\\p{N}⟦⟧]+")}(?![\\p{L}\\p{N}_⟧]|['’]\\p{L})`, "giu"), slot(x.i)); }
  return { text: s, alone: null };
}
export const fillSnippets = (s: string, snippets: Snippet[]) => s.replace(/⟦(\d+)⟧/g, (m, n: string) => snippets[Number(n) - 1]?.text ?? m);

const QUESTION = /^(?:(?:and|but|so|hey|hi|okay|well)[, ]+)*(?:who|what|when|where|why|how|which|is|are|was|were|do|does|did|can|could|would|will|should|have|has|am|isn't|aren't|don't|doesn't|didn't|can't|won't)\b(?! (?:a (?:great|nice|lovely|beautiful))\b)/i;
function finish(s: string): string {
  s = s.replace(new RegExp(`[.,?!;:]+(?=[.,?!;:—]${SAID})`, "g"), "").replace(new RegExp(`([.?!])${SAID}(\\s*)(\\p{Ll})`, "gu"), (_m, a: string, b: string, c: string) => `${a}${b || " "}${c.toUpperCase()}`);
  s = s.replace(new RegExp(`—${SAID}\\s*`, "g"), " — ").replace(new RegExp(SAID, "g"), "").replace(/\bi\b(?=\s|'|’|,)/g, "I");
  return s.replace(/[ \t]+/g, " ").replace(/ +([.,?!;:])(?!\w)/g, "$1").replace(/,+([.?!])/g, "$1").replace(/,{2,}/g, ",").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n").replace(/^[\s,;]+|\s+$/g, "").split("\n").map(cap).join("\n");
}
const ITEM = /^(?:- |\d+\. )/;
/** The final layout for one kind of app. Also applied to Claude's version, so both follow the same choices. */
export function dress(s: string, style: Style, kind: Kind): string {
  if (!s) return s;
  s = s.replace(/\b(\d{1,2}):00 ([AP]M)\b/g, "$1 $2").replace(/([^\n])\n{2,}(?=(?:- |1\. ))/g, "$1\n");
  const items = s.split("\n").filter((l) => ITEM.test(l));
  if (items.length > 1 && !items.some((l) => /[.?!]\s+\S/.test(l.replace(ITEM, "")))) s = s.split("\n").map((l) => (ITEM.test(l) ? l.replace(/(?<!\.)[.,;]$/, "") : l)).join("\n");
  if (kind === "email" && style === "full" && !/^[^\n]{1,40},\n/.test(s)) {
    s = s.replace(/^((?:Hi|Hello|Hey|Dear|Good (?:morning|afternoon|evening))(?: [\p{L}'’.-]+){0,3})[,.!]\s+(?=\S)/u, (_m, g: string) => `${g},\n\n`);
    s = s.replace(/([.?!])\s+((?:Best|Kind|Warm)(?: regards| wishes)?|Regards|Sincerely|Yours (?:sincerely|truly)|Many thanks|Thanks|Thank you|Cheers|Take care|All the best)[,.] ?((?:[\p{L}'’-]+ ?){0,3})\.?$/u, (_m, e: string, c: string, n: string) => `${e}\n\n${c},${n ? `\n${n.trim()}` : ""}`).split("\n").map(cap).join("\n");
  }
  if (kind === "code") s = s.replace(/[“”]/g, '"').replace(/[‘’]/g, "'");
  const lastLine = s.split("\n").at(-1)!, inList = /^(?:- |\d+\. )/.test(lastLine), signed = kind === "email" && /,\n[^\n.]+$/.test(s);
  if (style === "full" || style === "plain") { if (!inList && !signed && /[\p{L}\p{N}%)”"⟧]$/u.test(s) && lastLine.split(/\s+/).length > 2) s += QUESTION.test(lastLine.split(/[.?!]\s+/).at(-1)!) ? "?" : "."; }
  else if ((s.match(/[.?!](?:\s|$)/g) ?? []).length <= 10) s = s.replace(/(?<!\.)\.$/, "");
  if (style === "lower") s = s.replace(/(^|[.?!]\s+|\n(?:- |\d+\. )?)(\p{Lu})(?=\p{Ll}|\s|['’])/gu, (_m, a: string, b: string) => a + b.toLowerCase()).replace(/\bI\b/g, "i");
  return s;
}
/** A terminal may run each line as it arrives, so text for one is always a single line. */
export const oneLine = (s: string) => s.replace(/\s*\n+\s*/g, " ");

/** Everything the rules can do. Snippet slots are left in place. */
export function formatLocal(heard: string, o: FormatOptions): string {
  let s = heard;
  s = spokenBreaks(spokenMarks(s));
  if (o.tidy) s = repeats(fillers(s));
  s = addresses(s);
  if (o.tidy) { s = numbers(s); s = corrections(s); }
  if (o.tidy && o.style !== "plain") s = lists(s);
  s = dictionary(finish(s), o.words);
  // Speech models often end a polite request with a period.
  if (o.tidy) s = s.replace(/(^|[.?!]\s+|\n)((?:Can|Could|Would) you [^.?!\n]+)\.(?=\s|$)/g, "$1$2?");
  return o.tidy ? dress(s, o.style, o.kind) : s;
}
