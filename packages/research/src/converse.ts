import type { RunOptions } from "@suite/engine";
import type { Tab } from "@suite/market-data";
import { CHAT_SYSTEM, followUpSystem } from "./prompts.ts";

/** Builds a follow-up run, or a general question when there is no chart section behind it. */
export function converse(o: { tab?: Tab; facts?: string; talk: string; question: string; effort?: RunOptions["effort"] }): RunOptions {
  return {
    system: o.tab ? followUpSystem(o.tab) : CHAT_SYSTEM,
    prompt: [o.facts, o.talk && `<conversation>\n${o.talk}\n</conversation>`, `<question>\n${o.question}\n</question>`].filter(Boolean).join("\n"),
    model: "sonnet", effort: o.effort === "high" ? "medium" : "low", web: true, timeoutMs: 180_000,
  };
}
