// One short Claude run per dictation. The program is started while the person is still speaking, so its own start-up time is
// already spent when the text is ready. A run that is never given text uses nothing from the plan.
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { childEnv, errorKind, locateClaude, parseLine, runArgs, type ErrorKind, type Usage } from "@suite/engine";

export type Answer = { ok: true; text: string } | { ok: false; kind: ErrorKind; message: string };
export interface Run { ask(prompt: string, timeoutMs: number): Promise<Answer>; stop(): void }
export type StartRun = (system: string) => Run;

export function startClaude(system: string, noteUsage: (u: Usage) => void, bin = locateClaude()): Run {
  if (!bin) return { ask: async () => ({ ok: false, kind: "failed", message: "Claude Code isn't installed." }), stop() {} };
  // Same flags as every other run in the suite: no tools, no connectors, none of the user's own settings, nothing saved.
  const args = [...runArgs({ prompt: "", system, model: "haiku", effort: "low" }), "--input-format", "stream-json"], cwd = mkdtempSync(path.join(tmpdir(), "suite-run-"));
  const child: ChildProcessWithoutNullStreams = spawn(bin, args, { cwd, env: childEnv("plan"), stdio: ["pipe", "pipe", "pipe"] });
  let errors = "", over: Answer | null = null, tell: (a: Answer) => void = () => {};
  const answer = new Promise<Answer>((r) => { tell = (a) => { if (!over) { over = a; r(a); } }; });
  const stop = () => { child.kill("SIGTERM"); setTimeout(() => child.exitCode === null && child.kill("SIGKILL"), 2000).unref(); };
  child.on("error", (e) => { if (!child.pid) rmSync(cwd, { recursive: true, force: true }); tell({ ok: false, kind: "failed", message: e.message }); });
  child.stdin.on("error", () => {});
  child.stderr.on("data", (b) => { errors = (errors + b).slice(-2000); });
  child.on("close", () => { rmSync(cwd, { recursive: true, force: true }); tell({ ok: false, kind: errorKind(errors), message: errors.trim() || "Claude closed before answering." }); });
  createInterface({ input: child.stdout }).on("line", (line) => {
    for (const e of parseLine(line)) {
      if (e.type === "usage") noteUsage(e.usage);
      if (e.type === "done") { tell({ ok: true, text: e.text }); stop(); }
      if (e.type === "error") { tell({ ok: false, kind: e.kind, message: e.message }); stop(); }
    }
  });
  return {
    ask(prompt, timeoutMs) {
      const timer = setTimeout(() => { tell({ ok: false, kind: "timeout", message: "Claude took too long." }); stop(); }, timeoutMs);
      child.stdin.write(`${JSON.stringify({ type: "user", message: { role: "user", content: prompt } })}\n`);
      return answer.finally(() => clearTimeout(timer));
    },
    stop() { tell({ ok: false, kind: "stopped", message: "Stopped." }); stop(); },
  };
}

/** Claude runs per day, shown in the app. Only the day and a count are kept. */
export class Tally {
  private readonly read: () => { day: string; count: number };
  private readonly write: (x: { day: string; count: number }) => void;
  private readonly today: () => string;
  constructor(read: () => { day: string; count: number }, write: (x: { day: string; count: number }) => void, today = () => new Date().toLocaleDateString("en-CA")) { this.read = read; this.write = write; this.today = today; }
  get count() { const x = this.read(); return x.day === this.today() ? x.count : 0; }
  add() { this.write({ day: this.today(), count: this.count + 1 }); }
}
