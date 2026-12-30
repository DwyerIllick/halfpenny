import type { ErrorKind } from "@suite/engine";

function clock(at: number, now: number) {
  const d = new Date(at * 1000), far = at * 1000 - now > 18 * 3600_000;
  return d.toLocaleString("en-US", { ...(far ? { weekday: "long" } : {}), hour: "numeric", minute: "2-digit" });
}
/** What went wrong and what to do about it, in plain words. */
export function plainError(kind: ErrorKind, message: string, resetsAt: number | null = null, now = Date.now()): string {
  if (kind === "limit") return `Your Claude plan has reached its usage limit for now.${resetsAt && resetsAt * 1000 > now ? ` It should be available again around ${clock(resetsAt, now)}.` : ""} Your chats are saved, so you can try again then.`;
  if (kind === "signed-out") return "Claude Code isn't signed in. Choose Sign in at the top of the window, then try again.";
  if (kind === "timeout") return "This took too long, so it was stopped. Try again, or choose a lower thinking level.";
  if (/isn't installed/.test(message)) return "This app needs Claude Code, Anthropic's free program that uses your own Claude plan, and it isn't installed on this computer.";
  if (/overloaded|\b(529|503|500|502)\b/i.test(message)) return "Claude is very busy at the moment. Wait a minute, then try again.";
  if (/ENOTFOUND|ECONN|ETIMEDOUT|EAI_AGAIN|network|fetch failed|connection|offline/i.test(message)) return "Claude couldn't be reached. Check your internet connection, then try again.";
  if (/prompt is too long|too many tokens|context/i.test(message)) return "This chat and its files have become too long for Claude to take in. Start a new chat, or attach less.";
  return `Something went wrong before the answer was finished.${message ? ` Claude Code reported: ${message.replace(/\s+/g, " ").slice(0, 200)}` : ""}`;
}
