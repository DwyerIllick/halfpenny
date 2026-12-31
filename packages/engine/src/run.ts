import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { childEnv, locateClaude, type Billing } from "./locate.ts";
import { parseLine, errorKind, type RunEvent } from "./parse.ts";
import { serveTools, toolName, type AppTool } from "./tools.ts";

export interface RunOptions {
  prompt: string;
  system: string;
  model?: "haiku" | "sonnet" | "opus";
  effort?: "low" | "medium" | "high" | "xhigh" | "max";
  /** Search and read web pages. Research and chat runs never get file or shell tools. */
  web?: boolean | "search";
  /** Customize only: read and change files inside this folder. No shell, no web. */
  editFolder?: string;
  /** What Claude may do in the app itself. */
  tools?: AppTool[];
  /** Leaves out the reader's preferences, for runs whose output a program reads. */
  plain?: boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
  billing?: Billing;
  bin?: string | null;
}

/** Windows limits how long a command may be, so there the instructions go in a file. */
export function runArgs(o: RunOptions, systemFile?: string, toolsFile?: string): string[] {
  const tools = o.editFolder ? "Read,Edit,Write,Glob,Grep" : o.web === "search" ? "WebSearch" : o.web ? "WebSearch,WebFetch" : "";
  const allowed = [tools, ...(toolsFile ? (o.tools ?? []).map((t) => toolName(t.name)) : [])].filter(Boolean).join(",");
  return [
    "-p", "--model", o.model ?? "sonnet", "--effort", o.effort ?? "medium",
    "--tools", tools,
    ...(o.editFolder ? ["--permission-mode", "acceptEdits"] : allowed ? ["--allowedTools", allowed] : []),
    ...(toolsFile ? ["--mcp-config", toolsFile] : []),
    // Keep the user's own Claude Code settings, hooks and connectors out of the apps' sessions.
    "--strict-mcp-config", "--setting-sources", "", "--no-session-persistence",
    ...(systemFile ? ["--system-prompt-file", systemFile] : ["--system-prompt", o.system]),
    "--output-format", "stream-json", "--include-partial-messages", "--verbose",
  ];
}

/** Runs one headless Claude session and streams what happens. Always ends with exactly one "done" or "error". */
export async function* runClaude(o: RunOptions): AsyncGenerator<RunEvent> {
  const bin = o.bin === undefined ? locateClaude() : o.bin;
  if (!bin) { yield { type: "error", kind: "failed", message: "Claude Code isn't installed on this computer." }; return; }
  if (o.signal?.aborted) { yield { type: "error", kind: "stopped", message: "Stopped." }; return; }

  const cwd = o.editFolder ?? mkdtempSync(path.join(tmpdir(), "suite-run-"));
  const offered = o.tools?.length ? await serveTools(o.tools, o.signal) : null;
  // The tools' password goes in a private file, because other people on this computer can see how a program was started.
  const notes = process.platform === "win32" || offered ? mkdtempSync(path.join(tmpdir(), "suite-system-")) : null, systemFile = notes && process.platform === "win32" ? path.join(notes, "system.txt") : undefined, toolsFile = notes && offered ? path.join(notes, "tools.json") : undefined;
  if (systemFile) writeFileSync(systemFile, o.system);
  if (toolsFile) writeFileSync(toolsFile, JSON.stringify(offered!.config), { mode: 0o600 });
  const child = spawn(bin, runArgs(o, systemFile, toolsFile), { cwd, windowsHide: true, env: childEnv(o.billing ?? "plan"), stdio: ["pipe", "pipe", "pipe"] });
  let ending: "timeout" | "stopped" | null = null;
  let stderr = "";
  let spawnError: Error | null = null;
  const stop = (why: "timeout" | "stopped") => {
    ending ??= why;
    child.kill("SIGTERM");
    setTimeout(() => child.kill("SIGKILL"), 1200).unref();
  };
  const onAbort = () => stop("stopped");
  o.signal?.addEventListener("abort", onAbort, { once: true });
  const timer = setTimeout(() => stop("timeout"), o.timeoutMs ?? 300_000);
  const closed = new Promise<void>((r) => { child.once("close", () => r()); });
  child.once("error", (e) => { spawnError = e; });
  child.stderr.on("data", (b) => { stderr = (stderr + b).slice(-4000); });
  child.stdin.on("error", () => {}); // the process may exit before reading everything
  child.stdin.end(o.prompt);

  const lines = createInterface({ input: child.stdout });
  // Something that Claude started can outlive it and keep the output open. Then nothing would ever say that the answer is over.
  child.once("exit", () => { const t = setTimeout(() => { lines.close(); child.stdout.destroy(); child.stderr.destroy(); }, ending ? 500 : 10_000); void closed.then(() => clearTimeout(t)); });

  let finished = false;
  try {
    for await (const line of lines) {
      if (ending) break;
      for (const e of parseLine(line)) {
        if (e.type === "done" || e.type === "error") { if (finished) continue; finished = true; }
        if (e.type === "action") { const label = o.tools?.find((t) => t.name === e.name)?.label; let text: string | undefined; try { text = label?.(e.args); } catch { /* odd arguments, which the tool itself will refuse */ } yield { ...e, ...(text ? { text } : {}) }; }
        else yield e;
      }
    }
    await closed;
    if (!finished) {
      if (ending === "stopped") yield { type: "error", kind: "stopped", message: "Stopped." };
      else if (ending === "timeout") yield { type: "error", kind: "timeout", message: "This took too long, so it was stopped." };
      else {
        const m = (spawnError as Error | null)?.message ?? stderr.trim() ?? "";
        yield { type: "error", kind: errorKind(m), message: m || "Claude closed before answering." };
      }
    }
  } finally {
    clearTimeout(timer); offered?.close();
    o.signal?.removeEventListener("abort", onAbort);
    const clear = () => { for (const d of [o.editFolder ? null : cwd, notes]) if (d) try { rmSync(d, { recursive: true, force: true, maxRetries: 3 }); } catch { /* the system clears its temporary folder itself */ } };
    // Windows can't remove a folder that a program is still working in.
    if (child.exitCode === null && child.signalCode === null && child.pid) { child.kill("SIGTERM"); if (process.platform === "win32") void closed.then(clear); else clear(); } else clear();
  }
}
