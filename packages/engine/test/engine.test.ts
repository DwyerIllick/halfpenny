import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { billingOverrides, candidatePaths, childEnv, connectScript, errorKind, parseLine, runArgs, runClaude, type RunEvent } from "../src/index.ts";

const fake = (body: string) => {
  const dir = mkdtempSync(path.join(tmpdir(), "fake-")), p = path.join(dir, "claude"); writeFileSync(p, `#!/usr/bin/env node\n${body}`); chmodSync(p, 0o755); if (process.platform !== "win32") return p;
  // Windows starts only real programs, so a small one that runs the file above it is copied along.
  const out = path.join(dir, "out"), exe = path.join(out, "claude.exe"); mkdirSync(out); copyFileSync(path.join(import.meta.dirname, "../../../scripts/fake-claude/out/claude.exe"), exe); return exe;
};
const all = async (g: AsyncIterable<RunEvent>) => { const out: RunEvent[] = []; for await (const e of g) out.push(e); return out; };

describe("environment", () => {
  it("removes settings that would bill something other than the plan", () => {
    const env = { ANTHROPIC_API_KEY: "k", CLAUDE_CODE_USE_BEDROCK: "1", HOME: "/h" };
    expect(billingOverrides(env)).toEqual(["ANTHROPIC_API_KEY", "CLAUDE_CODE_USE_BEDROCK"]);
    expect(childEnv("plan", env)).toEqual({ HOME: "/h" });
    expect(childEnv("inherit", env).ANTHROPIC_API_KEY).toBe("k");
  });
  it("looks beyond PATH", () => expect(candidatePaths({ PATH: "" }, "darwin", "/u")).toContain("/opt/homebrew/bin/claude"));
  it("finds Claude on Windows, however it was installed", () => { const l = candidatePaths({ Path: "C:\\x;D:\\y", LOCALAPPDATA: "C:\\L", APPDATA: "C:\\R" }, "win32", "C:\\u"); expect(l).toEqual(expect.arrayContaining(["D:\\y\\claude.exe", "C:\\u\\.local\\bin\\claude.exe", "C:\\L\\Microsoft\\WinGet\\Links\\claude.exe", "C:\\R\\npm\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe"])); });
  it("writes a script that installs only when needed, and survives odd folder names", () => {
    expect(connectScript(null, "win32").text).toMatch(/install\.ps1[\s\S]*auth login/); expect(connectScript("C:\\100% Me\\claude.exe", "win32").text).toContain('set "CLAUDE=C:\\100%% Me\\claude.exe"'); expect(connectScript("C:\\c.exe", "win32").text).not.toContain("install.ps1");
    expect(connectScript(null, "darwin").text).toMatch(/install\.sh[\s\S]*auth login/); expect(connectScript("/Users/o'b/claude", "darwin").text).toContain(`CLAUDE='/Users/o'\\''b/claude'`);
  });
  it("gives each kind of run only the tools it needs", () => {
    const a = runArgs({ prompt: "", system: "", web: true });
    expect(a[a.indexOf("--tools") + 1]).toBe("WebSearch,WebFetch");
    const c = runArgs({ prompt: "", system: "", editFolder: "/x" });
    expect(c[c.indexOf("--tools") + 1]).not.toMatch(/Bash|Web/);
    const b = runArgs({ prompt: "", system: "" });
    expect(b[b.indexOf("--tools") + 1]).toBe("");
  });
});
describe("parsing", () => {
  it("survives junk", () => { for (const l of ["", "nope", "null", "[]", "3"]) expect(parseLine(l)).toEqual([]); });
  it("reads usage", () => expect(parseLine('{"type":"rate_limit_event","rate_limit_info":{"resetsAt":9,"unifiedWindows":{"five_hour":{"utilization":0.07}}}}')).toEqual([{ type: "usage", usage: { fiveHour: 0.07, sevenDay: null, resetsAt: 9 } }]));
  it("reads sources from search results", () => expect(parseLine(JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", content: 'Links: [{"title":"x","url":"https://a.com/b"}]' }] } }))).toEqual([{ type: "sources", urls: ["https://a.com/b"] }]));
  it("names common failures", () => { expect(errorKind("You've hit your session limit")).toBe("limit"); expect(errorKind("Please run /login")).toBe("signed-out"); });
});
describe("running", () => {
  it("sends the prompt on stdin and ends once", async () => {
    const bin = fake(`let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{console.log(JSON.stringify({type:"result",subtype:"success",result:s}));console.log(JSON.stringify({type:"result",subtype:"success",result:"twice"}))})`);
    expect(await all(runClaude({ bin, prompt: "--weird 'prompt'", system: "" }))).toEqual([{ type: "done", text: "--weird 'prompt'", sessionId: null, durationMs: 0 }]);
  });
  it("reports a crash", async () => expect(await all(runClaude({ bin: fake(`console.error("boom");process.exit(1)`), prompt: "x", system: "" }))).toEqual([{ type: "error", kind: "failed", message: "boom" }]));
  it("reports a missing program", async () => expect((await all(runClaude({ bin: null, prompt: "", system: "" })))[0]?.type).toBe("error"));
  it("times out", async () => expect((await all(runClaude({ bin: fake("setInterval(()=>{},1e3)"), prompt: "", system: "", timeoutMs: 400 })))[0]).toMatchObject({ kind: "timeout" }));
  // The stand-in on Windows takes everything along when it ends, so this can only be tried elsewhere.
  it.skipIf(process.platform === "win32")("ends even if something it started keeps the output open", async () => {
    const c = new AbortController(), bin = fake(`require("child_process").spawn(process.execPath,["-e","setTimeout(()=>{},7000)"],{stdio:"inherit",detached:true});setInterval(()=>{},1e3)`), t = Date.now(); setTimeout(() => c.abort(), 700);
    expect((await all(runClaude({ bin, prompt: "", system: "", signal: c.signal })))[0]).toMatchObject({ kind: "stopped" }); expect(Date.now() - t).toBeLessThan(4000);
  });
  it("can be stopped", async () => { const c = new AbortController(); setTimeout(() => c.abort(), 300); expect((await all(runClaude({ bin: fake("setInterval(()=>{},1e3)"), prompt: "", system: "", signal: c.signal })))[0]).toMatchObject({ kind: "stopped" }); });
});
