import { execFileSync, spawn, spawnSync } from "node:child_process"; import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, symlinkSync, lstatSync, utimesSync, writeFileSync } from "node:fs"; import { tmpdir } from "node:os"; import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { atLeast, command, SettingsFile, withHooks, withoutHooks } from "../src/hooks.ts"; import { Keeper, type Wish } from "../src/keeper.ts"; import { allowScript, lidValues, planId, PretendPower, sleepDisabled } from "../src/power.ts"; import { forget, TOO_OLD, working } from "../src/sessions.ts";
const MAC = process.platform === "darwin", temp = () => mkdtempSync(path.join(tmpdir(), "awake it's "));
const mine = { hooks: { Stop: [{ hooks: [{ type: "command", command: "/Users/x/.claude/keepawake.sh off" }] }], PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "check" }] }] }, model: "opus", permissions: { allow: ["Bash(ls)"] } };

describe("Claude Code's settings", () => {
  it("adds its lines and leaves the rest alone", () => {
    const x = withHooks(mine, "/a b/claude-working.sh", "2.1.358", "darwin");
    expect(x.model).toBe("opus"); expect(x.hooks.Stop).toHaveLength(2); expect(x.hooks.Stop[0]).toEqual(mine.hooks.Stop[0]); expect(x.hooks.PreToolUse).toEqual(mine.hooks.PreToolUse);
    expect(Object.keys(x.hooks).sort()).toEqual(["Interrupt", "PostToolUse", "PreToolUse", "SessionEnd", "Stop", "StopFailure", "UserPromptSubmit"]);
    expect(x.hooks.UserPromptSubmit[0].hooks[0].command).toBe("'/a b/claude-working.sh' on"); expect(withoutHooks(x)).toEqual(mine);
  });
  it("adding twice, or from another folder, changes nothing twice", () => { const x = withHooks(mine, "/a/claude-working.sh", "2.1.358", "darwin"); expect(withHooks(x, "/a/claude-working.sh", "2.1.358", "darwin")).toEqual(x); expect(withHooks(x, "/b/claude-working.sh", "2.1.358", "darwin").hooks.Stop).toHaveLength(2); });
  it("leaves out names an older Claude Code would complain about", () => { for (const v of ["", "2.1.334", "1.0.9"]) expect(Object.keys(withHooks({}, "/a/claude-working.sh", v, "darwin").hooks)).toEqual(["UserPromptSubmit", "PostToolUse", "Stop", "SessionEnd"]); expect(atLeast("2.2.0", "2.1.335")).toBe(true); expect(atLeast("3.0.0", "2.1.335")).toBe(true); });
  it("keeps another command that shares a group with ours", () => { const x = { hooks: { Stop: [{ hooks: [{ type: "command", command: "'/a/claude-working.sh' off" }, { type: "command", command: "ding" }] }] } }; expect(withoutHooks(x)).toEqual({ hooks: { Stop: [{ hooks: [{ type: "command", command: "ding" }] }] } }); });
  it("starts the program directly on Windows", () => expect(command("C:\\A b\\claude-working.exe", "on", "win32")).toEqual({ type: "command", command: "C:\\A b\\claude-working.exe", args: ["on"], timeout: 10 }));
  it("writes, keeps the first copy, follows a link and takes everything out again", () => {
    const d = temp(), real = path.join(d, "real.json"), link = path.join(d, "settings.json"), before = JSON.stringify(mine, null, 2) + "\n"; writeFileSync(real, before, { mode: 0o600 }); let file = link; try { symlinkSync(real, link); } catch { file = real; }
    const f = new SettingsFile(file), h = path.join(d, MAC ? "claude-working.sh" : "claude-working.exe"); expect(f.state(h)).toBe("missing"); f.add(h, ""); expect(f.state(h)).toBe("ok"); expect(readFileSync(`${file}.before-keep-awake`, "utf8")).toBe(before); if (file === link) expect(lstatSync(link).isSymbolicLink()).toBe(true); if (MAC) expect(statSync(real).mode & 0o777).toBe(0o600);
    f.remove(); expect(readFileSync(real, "utf8")).toBe(before); expect(f.state(h)).toBe("missing");
  });
  it("makes the file when there is none, and touches nothing when there is nothing to remove", () => { const d = temp(), f = new SettingsFile(path.join(d, "x", "settings.json")); f.remove(); expect(existsSync(f.file)).toBe(false); f.add("/a/claude-working.sh", ""); expect(Object.keys(f.read())).toEqual(["hooks"]); f.remove(); expect(f.read()).toEqual({}); });
  it("never rewrites a file it can't read", () => { for (const bad of ["{ \"a\": 1, }", "[]", "{\"hooks\":[]}", "// note\n{}"]) { const f = new SettingsFile(path.join(temp(), "settings.json")); writeFileSync(f.file, bad); expect(() => f.add("/a/claude-working.sh", "")).toThrow(/left alone/); expect(readFileSync(f.file, "utf8")).toBe(bad); expect(f.state("/a/claude-working.sh")).toBe("unreadable"); } });
  it("sees that all hooks are switched off", () => { const f = new SettingsFile(path.join(temp(), "s.json")); f.add("/a/claude-working.sh", ""); writeFileSync(f.file, JSON.stringify({ ...f.read(), disableAllHooks: true })); expect(f.state("/a/claude-working.sh")).toBe("off"); });
});

describe("sessions", () => {
  it("counts the ones at work and drops the ones that are too old or from before a restart", () => {
    const d = temp(), now = Date.now(), at = (n: string, t: number) => { writeFileSync(path.join(d, n), ""); utimesSync(path.join(d, n), t / 1000, t / 1000); };
    at("a.session", now - 1000); at("b.session", now - TOO_OLD - 5000); at("c.session", now - 60_000); at("note.txt", now); expect(working(d, now, now - 30_000)).toBe(1); expect(readdirSync(d).sort()).toEqual(["a.session", "note.txt"]); forget(d); expect(readdirSync(d)).toEqual(["note.txt"]);
  });
});

// Each test uses a fresh copy, which macOS inspects first. On a busy Mac that takes seconds.
(MAC ? describe : describe.skip)("the helper on a Mac", { timeout: 40_000 }, () => {
  let d: string, h: string; const say = (state: string, input: string) => spawnSync("/bin/sh", ["-c", command(h, state as "on").command], { input }), on = (id: string) => say("on", JSON.stringify({ session_id: id, prompt: "x" })), files = () => readdirSync(path.join(d, "working")).sort();
  beforeEach(() => { d = temp(); h = path.join(d, "claude-working.sh"); copyFileSync(path.join(import.meta.dirname, "../src/claude-working.sh"), h); execFileSync("chmod", ["755", h]); mkdirSync(path.join(d, "working")); });
  it("notes a start and a finish, in silence", () => { const r = on("A-1"); expect([r.status, r.stdout.length, r.stderr.length]).toEqual([0, 0, 0]); expect(files()).toEqual(["A-1.session"]); on("B"); say("off", '{ "session_id" : "A-1" }'); expect(files()).toEqual(["B.session"]); });
  it("takes the first number, whatever a tool printed later", () => { say("on", JSON.stringify({ session_id: "real", tool_response: '{"session_id":"other"}', more: { session_id: "third" } })); expect(files()).toEqual(["real.session"]); });
  it("isn't bothered by odd input", () => { for (const x of ["", "garbage", '{"session_id":"../../x"}', '{"session_id":""}', '{"session_id":5}', "\u0000\u0001"]) { const r = say("on", x); expect(r.status).toBe(0); expect(r.stdout.length + r.stderr.length).toBe(0); } expect(say("dance", '{"session_id":"A"}').status).toBe(0); expect(files()).toEqual([]); });
  it("reads a long message to its end", () => { const r = say("on", JSON.stringify({ session_id: "big", tool_response: "x".repeat(6_000_000) })); expect(r.error).toBeUndefined(); expect(r.status).toBe(0); expect(files()).toEqual(["big.session"]); });
  it("does nothing once the app's folder is gone", () => { execFileSync("rm", ["-r", path.join(d, "working")]); expect(on("A").status).toBe(0); expect(readdirSync(d)).toEqual(["claude-working.sh"]); });
  it("copes with many at once", async () => { const all = (s: string) => Promise.all(Array.from({ length: 12 }, (_, i) => new Promise((r) => { const c = spawn("/bin/sh", ["-c", command(h, s as "on").command]); c.on("close", r); c.stdin.end(`{"session_id":"S${i}"}`); }))); await all("on"); expect(files()).toHaveLength(12); await all("off"); expect(files()).toEqual([]); });
});

describe("deciding", () => {
  let wish: Wish, n: number, blocked: boolean, power: PretendPower, k: Keeper;
  beforeEach(() => { wish = { auto: true, manual: false }; n = 0; blocked = false; power = new PretendPower({ held: false, ours: false, permission: "ok" }); k = new Keeper({ power, wish: () => wish, sessions: () => n, blocker: { on: () => { blocked = true; }, off: () => { blocked = false; } }, changed() {} }); });
  it("stays awake until the last session is done", async () => { n = 2; await k.check(); expect(power.lid.held && blocked).toBe(true); n = 1; await k.check(); expect(power.lid.held).toBe(true); n = 0; await k.check(); expect(power.lid.held || blocked).toBe(false); expect(power.log).toEqual(["hold", "release"]); });
  it("ignores sessions when the first box is off", async () => { wish.auto = false; n = 1; await k.check(); expect(power.lid.held || blocked).toBe(false); });
  it("stays awake by hand, also after the first box is ticked again", async () => { wish = { auto: false, manual: true }; await k.check(); wish.auto = true; await k.check(); expect(power.lid.held).toBe(true); wish.manual = false; await k.check(); expect(power.lid.held).toBe(false); });
  it("leaves alone what something else asked for", async () => { power.lid = { held: true, ours: false, permission: "ok" }; await k.check(); n = 1; await k.check(); n = 0; await k.check(); expect(power.lid).toEqual({ held: true, ours: false, permission: "ok" }); expect(power.log).toEqual([]); });
  it("takes that over when it is ticked by hand", async () => { power.lid = { held: true, ours: false, permission: "ok" }; wish = { auto: false, manual: true }; k.claimNext(); await k.check(); wish.manual = false; await k.check(); expect(power.lid.held).toBe(false); });
  it("puts it back when something else switched it off", async () => { n = 1; await k.check(); power.lid.held = false; await k.check(); expect(power.lid.held).toBe(true); });
  it("still keeps an open computer awake without the permission", async () => { power.lid.permission = "ask"; n = 1; const s = await k.check(); expect([blocked, s.wanted, s.lid.held]).toEqual([true, true, false]); });
  it("isn't stopped by one failure", async () => { const read = power.read.bind(power); power.read = () => Promise.reject(new Error("x")); await expect(k.check()).rejects.toThrow(); power.read = read; n = 1; expect((await k.check()).lid.held).toBe(true); });
});

describe("reading the system's answers", () => {
  it("on a Mac", () => { expect(sleepDisabled("System-wide power settings:\n SleepDisabled\t\t1\nCurrently in use:\n sleep 1")).toBe(true); expect(sleepDisabled(" SleepDisabled 0\n")).toBe(false); expect(sleepDisabled("Currently in use:\n displaysleep 10")).toBe(false); });
  it("on Windows, in any language", () => {
    const text = "GUID des Energieschemas: 381b4222-f694-41f0-9685-ff5bb260df2e  (Ausbalanciert)\n  Index für mögliche Einstellung: 003\n    Index der aktuellen Wechselstromeinstellung: 0x00000001\n    Index der aktuellen Gleichstromeinstellung: 0x00000002\n";
    expect(planId(text)).toBe("381b4222-f694-41f0-9685-ff5bb260df2e"); expect(lidValues(text)).toEqual([1, 2]); expect(lidValues("The power scheme, subgroup or setting specified does not exist.")).toBeNull(); expect(planId("nothing")).toBeNull();
  });
  (MAC ? it : it.skip)("macOS accepts the permission, and it covers two commands only", () => { const line = /'(#\d+ ALL.*)' >/.exec(allowScript(501))![1]!, f = path.join(temp(), "rule"); writeFileSync(f, line + "\n"); execFileSync("/usr/sbin/visudo", ["-cf", f]); expect(line).toBe("#501 ALL=(root) NOPASSWD: /usr/bin/pmset -a disablesleep 1, /usr/bin/pmset -a disablesleep 0"); });
});
