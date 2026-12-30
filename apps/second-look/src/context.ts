import type { Answer, Attachment, Question, Thread } from "./types.ts";

type Items = Thread["items"];
const TAGS = /<(\/?\s*(?:reader|first_answer|second_answer|conversation|question|file|answer_so_far)\b)/gi;
/** Keeps supplied text from closing the tag that marks it as material. */
export const safe = (s: string) => s.replace(TAGS, "‹$1");

export const MAX_TALK = 60_000, MAX_FILES = 260_000;
export type LoadFile = (id: string) => string | null;

/** Hands out room for file text, so many attachments can't outgrow what Claude can take in. */
export function fileRoom(load: LoadFile, room = MAX_FILES) {
  return (files: Attachment[] = []) => files.map((f) => {
    const text = load(f.id), name = safe(f.name).replace(/"/g, "'");
    if (text === null) return `<file name="${name}">\n(The app no longer has the text of this file.)\n</file>`;
    const part = text.slice(0, Math.max(0, room)); room -= part.length;
    const note = part.length < text.length ? "\n(The rest of this file was left out because it is too long.)" : f.cut ? "\n(The app kept only the first part of this file because it is long.)" : "";
    return `<file name="${name}">\n${safe(part)}${note}\n</file>`;
  }).join("\n");
}

export interface Turn { question: Question; answers: Answer[]; at: number }
export function turns(items: Items): Turn[] {
  const out: Turn[] = [];
  items.forEach((i, at) => { if (i.type === "question") out.push({ question: i, answers: [], at }); else out.at(-1)?.answers.push(i); });
  return out;
}
/** The conversation so far. Drops the oldest turns first when it gets too long, and says so. */
export function talk(items: Items, files: (f?: Attachment[]) => string, max = MAX_TALK): string {
  const all = turns(items), keep: string[] = []; let room = max;
  for (const t of [...all].reverse()) {
    const words = [`<reader>\n${safe(t.question.text)}\n</reader>`, ...t.answers.filter((a) => a.text).map((a) => `<${a.phase}_answer>\n${safe(a.text)}${a.status === "done" ? "" : "\n(This answer was cut off.)"}\n</${a.phase}_answer>`)].join("\n");
    if (keep.length && words.length > room) break;
    room -= words.length;
    keep.push([files(t.question.files), words.length > max ? `${words.slice(0, max)}\n(Cut for length.)` : words].filter(Boolean).join("\n"));
  }
  if (keep.length < all.length) keep.push("(Earlier parts of this conversation were left out for length.)");
  return keep.reverse().join("\n");
}
/** The whole prompt for one answer. `first` is given only when writing the second answer. */
export function prompt(before: Items, q: Question, load: LoadFile, first?: string): string {
  const files = fileRoom(load), own = files(q.files), past = talk(before, files);
  return [past && `<conversation>\n${past}\n</conversation>`, own, `<question>\n${safe(q.text)}\n</question>`, first && `<answer_so_far>\n${safe(first)}\n</answer_so_far>`].filter(Boolean).join("\n\n");
}
