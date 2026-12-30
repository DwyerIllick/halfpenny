// What to tell the reader when an answer couldn't be finished, and how to pick it up again later.
import type { ErrorKind, RunOptions } from "@suite/engine";

/** "3:40 PM", or with the day when it isn't today. `at` is in seconds. */
export function clock(at: number, now = Date.now(), zone?: string): string {
  const d = new Date(at * 1000), day = (x: Date) => x.toLocaleDateString("en-US", { timeZone: zone }), time = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: zone }).replace(/\u202f/g, " ");
  return day(d) === day(new Date(now)) ? time : `${time} on ${d.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: zone })}`;
}
export function plainError(kind: ErrorKind, message: string, resetsAt: number | null, now = Date.now(), zone?: string): string {
  if (kind === "limit") {
    const said = message.match(/\bresets?\s+(?:at\s+)?([\w:, ]{2,40})/i)?.[1]?.trim(); // Claude Code sometimes says it in words only
    return `Your Claude plan has reached its usage limit. ${resetsAt && resetsAt * 1000 > now ? `It resets at ${clock(resetsAt, now, zone)}.` : said ? `Claude Code says it resets ${/^\d/.test(said) ? "at " : ""}${said}.` : "Claude Code didn’t say when it resets."} What was already written is kept, and you can finish the rest then.`;
  }
  if (kind === "signed-out") return "Claude Code isn’t signed in. Choose Sign in at the top of the window, then try again.";
  if (kind === "timeout") return "This took too long, so it was stopped. What was already written is kept.";
  if (/overloaded|\b(529|503|500|502)\b/i.test(message)) return "Claude is very busy at the moment. Wait a minute, then try again.";
  if (/ENOTFOUND|ECONN|ETIMEDOUT|EAI_AGAIN|network|fetch failed|connection/i.test(message)) return "Claude couldn’t be reached. Check your internet connection, then try again.";
  const said = message.replace(/\s+/g, " ").trim().slice(0, 200);
  if (/^[A-Z].*[.!?]$/.test(said)) return said;
  return `Something went wrong before the answer was finished.${said ? ` Claude Code reported: ${said}` : " Try again."}`;
}

/** The part of an interrupted answer that can stand: everything up to its last finished sentence or paragraph. */
export function keepable(raw: string): string {
  const s = raw.replace(/\[\[[^\]]*\]?$/, ""); let end = 0;
  for (const m of s.matchAll(/(?:[.!?][)”"’*]*(?:\]\])?[)”"’*]*(?=\s|$))|\n\n/g)) { const e = m.index + m[0].length; if ((s.slice(0, e).match(/\[\[/g)?.length ?? 0) === (s.slice(0, e).match(/\]\]/g)?.length ?? 0) && !/(?:^|\s)(?:\d+|[A-Z]|vs|Inc|Corp|Co|No|Mr|Ms|Dr|U\.S|e\.g|i\.e)\.$/.test(s.slice(0, e))) end = e; }
  return s.slice(0, end).trimEnd().replace(/(?:\n+|^)#{1,4} [^\n]*$/, "").trimEnd(); // a heading with nothing under it is written again
}
/** Puts the rest after the kept part, as a new paragraph when it begins one. If Claude started over instead, the longer version stands. */
export const join = (kept: string, rest: string, newParagraph: boolean) => { const r = rest.trimStart(), start = kept.slice(0, 60); if (start.length > 20 && r.length >= start.length && r.startsWith(start)) return r.length > kept.length ? r : kept; return !kept || !r ? kept + r : kept + (newParagraph || /^(#|[-*] |\d+\. |\||\n)/.test(r) || /^\s*\n/.test(rest) ? "\n\n" : " ") + r; };
/** True when the kept part ended with a finished paragraph. */
export const endsParagraph = (raw: string, kept: string) => /^\s*\n\s*\n/.test(raw.slice(kept.length));
export const carryOn = (o: RunOptions, kept: string): RunOptions => (kept ? { ...o, prompt: `${o.prompt}\n<your_unfinished_answer>\n${kept}\n</your_unfinished_answer>\nYour answer was interrupted there, and the reader still has that part on screen. Write only what comes after it, beginning with the next sentence. Don't repeat any of it, don't mention the interruption, and keep to the length and headings asked for, counting what is already written.` } : o);
