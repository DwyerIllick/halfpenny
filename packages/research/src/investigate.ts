import { runClaude, type RunEvent, type RunOptions } from "@suite/engine";
import type { Series } from "@suite/market-data";
import { measure, packet, type PastItem, type Selection } from "./packet.ts";
import { deepSystem, quickSystem } from "./prompts.ts";
import { check, splitAnswer, visibleText, type Findings } from "./verdict.ts";

export type Phase = "quick" | "deep" | "again";
export type InvestigationEvent =
  | { type: "text"; phase: Phase; text: string } // the full text of that phase so far
  | { type: "activity"; phase: Phase; label: string }
  | { type: "usage"; usage: Extract<RunEvent, { type: "usage" }>["usage"] }
  | { type: "phase-done"; phase: Phase; text: string; findings: Findings | null }
  | { type: "error"; phase: Phase; kind: string; message: string }
  | { type: "finished"; findings: Findings | null };

export interface InvestigateOptions { series: Series; selection: Selection; question?: string; past?: PastItem[]; zone?: string; note?: string; effort?: RunOptions["effort"]; signal?: AbortSignal; run?: (o: RunOptions) => AsyncIterable<RunEvent>; /** Used for the first answer, when it should run differently. */ quickRun?: (o: RunOptions) => AsyncIterable<RunEvent> }

/**
 * A quick answer and a full investigation start together. If the full one ends with no good cause,
 * one more round runs with a fresh approach and the list of what was already tried.
 */
export async function* investigate(o: InvestigateOptions): AsyncGenerator<InvestigationEvent> {
  const run = o.run ?? runClaude;
  const facts = measure(o.series, o.selection);
  if (!facts) { yield { type: "error", phase: "quick", kind: "failed", message: "There are no prices in the part you highlighted." }; return; }
  const m = facts, tab = o.series.instrument.tab;
  const info = [packet(o.series, m, o.question ?? "", o.past, undefined, o.zone), o.note].filter(Boolean).join("\n");
  const seen = new Set<string>();

  async function* phase(name: Phase, opts: Omit<RunOptions, "signal" | "web">): AsyncGenerator<InvestigationEvent, { text: string; findings: Findings | null } | null> {
    let text = "";
    for await (const e of (name === "quick" ? o.quickRun ?? run : run)({ ...opts, web: true, signal: o.signal })) {
      if (e.type === "waiting") { yield { type: "activity", phase: name, label: "Waiting for other answers to finish" }; continue; }
      if (e.type === "text") { text += e.text; yield { type: "text", phase: name, text: visibleText(text) }; }
      else if (e.type === "search") {
        // Words written before a search are Claude planning aloud, not part of the answer.
        if (text) { text = ""; yield { type: "text", phase: name, text }; }
        yield { type: "activity", phase: name, label: `Searching for “${e.query}”` };
      } else if (e.type === "read") {
        if (text) { text = ""; yield { type: "text", phase: name, text }; }
        seen.add(e.url); yield { type: "activity", phase: name, label: `Reading ${host(e.url)}` };
      } else if (e.type === "action") {
        if (text) { text = ""; yield { type: "text", phase: name, text }; }
        if (e.text) yield { type: "activity", phase: name, label: e.text };
      } else if (e.type === "sources") e.urls.forEach((u) => seen.add(u));
      else if (e.type === "usage") yield e;
      else if (e.type === "error") { yield { type: "error", phase: name, kind: e.kind, message: e.message }; return null; }
      else if (e.type === "done") {
        const { body, findings } = splitAnswer(e.text || text);
        const checked = findings && check(findings, m, seen);
        yield { type: "phase-done", phase: name, text: body, findings: checked };
        return { text: body, findings: checked };
      }
    }
    return null;
  }

  const quick = phase("quick", { system: quickSystem(tab), prompt: info, model: "sonnet", effort: "low", timeoutMs: 60_000 });
  const deep = phase("deep", { system: deepSystem(tab), prompt: info, model: "sonnet", effort: o.effort ?? "medium", timeoutMs: 300_000 });
  const deepResult = yield* merge(quick, deep);

  let last = deepResult;
  if (deepResult && !o.signal?.aborted && (!deepResult.findings || deepResult.findings.verdict === "none" || deepResult.findings.verdict === "weak")) {
    const tried = deepResult.findings?.checked.join("; ") || "unknown";
    const again = yield* phase("again", {
      system: deepSystem(tab), model: "opus", effort: "high", timeoutMs: 420_000,
      prompt: `${info}\n<previous_answer>\n${deepResult.text}\n</previous_answer>\n<already_tried>${tried}</already_tried>\nThe previous round did not find a convincing cause. Use different approaches from those already tried, then write the investigation again in full.`,
    });
    last = again ?? deepResult;
  }
  yield { type: "finished", findings: last?.findings ?? null };
}

/** Passes along events from both runs as they arrive, and returns the second run's result. */
async function* merge<E, R>(a: AsyncGenerator<E, R>, b: AsyncGenerator<E, R>): AsyncGenerator<E, R> {
  const next = (g: AsyncGenerator<E, R>) => g.next().then((r) => ({ g, r }));
  const waiting = new Map([a, b].map((g) => [g, next(g)] as const));
  let result!: R;
  try {
    while (waiting.size) {
      const { g, r } = await Promise.race(waiting.values());
      if (r.done) { waiting.delete(g); if (g === b) result = r.value; }
      else { waiting.set(g, next(g)); yield r.value; }
    }
    return result;
  } finally { for (const g of waiting.keys()) void g.return(undefined as R); }
}
const host = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return u; } };
