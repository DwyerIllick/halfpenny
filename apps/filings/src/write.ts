// Runs Claude and writes its words into an answer, checking each quote against the filing as it arrives.
import { runClaude, type RunEvent, type RunOptions, type Usage } from "@suite/engine";
import { linkQuotes, type QuoteFinder } from "./quotes.ts";
import { carryOn, endsParagraph, join, keepable, plainError } from "./trouble.ts";
import type { Answer } from "./types.ts";

export type Runner = (o: RunOptions) => AsyncIterable<RunEvent>;
export interface Hooks { push(): void; usage(u: Usage): void; run?: Runner }
const site = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return "a page"; } };
/** The newest reset time Claude Code gave, in seconds. It may come with an earlier answer than the one that is cut off. */
let resetsAt: number | null = null;
/** An answer that was cut off is carried on from its last finished sentence. */
export async function write(a: Answer, o: RunOptions, finders: { c?: QuoteFinder; e?: QuoteFinder }, h: Hooks): Promise<boolean> {
  const before = a.raw ?? "", kept = keepable(before), apart = endsParagraph(before, kept); a.status = "working"; delete a.error; o = carryOn(o, kept);
  let raw = "", shown = 0;
  const show = (streaming: boolean) => { const r = linkQuotes(join(kept, raw, apart), finders, streaming); a.text = r.text; a.cites = r.cites; };
  for await (const e of (h.run ?? runClaude)(o)) {
    if (e.type === "waiting") a.activity.push("Waiting for other answers to finish");
    else if (e.type === "text") { raw += e.text; if (Date.now() - shown > 70) { shown = Date.now(); show(true); } }
    else if (e.type === "search" || e.type === "read") { raw = ""; show(true); a.activity.push(e.type === "search" ? `Searching for “${e.query}”` : `Reading ${site(e.url)}`); } // words before a search are only planning aloud
    else if (e.type === "usage") { resetsAt = e.usage.resetsAt ?? resetsAt; h.usage(e.usage); }
    else if (e.type === "done") { raw ||= e.text; show(false); a.raw = join(kept, raw, apart); a.status = "done"; }
    else if (e.type === "error") {
      if (raw) a.raw = join(kept, raw, apart); else if (before) a.raw = before; // nothing new, so keep all of what was there
      const r = linkQuotes(a.raw ?? "", finders, true); a.text = r.text; a.cites = r.cites;
      if (e.kind === "stopped") a.status = "stopped"; else { a.status = "error"; a.error = plainError(e.kind, e.message, resetsAt); }
    }
    h.push();
  }
  return a.status === "done";
}
/** The first answer, then a fuller one that has read it. A finished answer is never written twice, so this also picks up what is missing later. The second still runs if the first fails for a reason that won't stop it too. */
export async function firstThenMore(first: Answer, more: Answer, o: { quick: RunOptions; deep: (said: string) => Promise<{ run: RunOptions; read: Answer["read"] }>; finders: () => { c?: QuoteFinder; e?: QuoteFinder }; signal: AbortSignal }, h: Hooks): Promise<void> {
  let failed = ""; const seen: Hooks = { ...h, run: async function* (x) { for await (const e of (h.run ?? runClaude)(x)) { if (e.type === "error") failed = e.kind; yield e; } } };
  if (first.status !== "done") await write(first, { ...o.quick, signal: o.signal }, o.finders(), seen);
  if (more.status === "done") return;
  if (o.signal.aborted || ["stopped", "limit", "signed-out"].includes(failed)) { more.status = "stopped"; h.push(); return; }
  const next = await o.deep(first.raw ?? ""); more.read = next.read; h.push();
  await write(more, { ...next.run, signal: o.signal }, o.finders(), h);
}
