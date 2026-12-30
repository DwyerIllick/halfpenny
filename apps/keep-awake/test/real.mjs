// Changes how the computer really sleeps, so it runs only on a rented computer: real.mjs <pictures folder>
// It uses the packaged app, the real Claude Code (not signed in, which is enough to make it report), and the system's own words about sleep.
import { dockEnv, packaged, running, WIN } from "../../../scripts/testing.mjs";
import { _electron } from "playwright-core"; import { execFileSync, spawn, spawnSync } from "node:child_process"; import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs"; import { tmpdir } from "node:os"; import path from "node:path";
if (!process.env.GITHUB_ACTIONS) { console.log("Only for a rented computer."); process.exit(2); }
const [, , out] = process.argv, dir = mkdtempSync(path.join(tmpdir(), "awake real ")), conf = path.join(dir, "claude"), data = path.join(dir, "data"), exe = packaged("keep-awake", "Halfpenny Keep Awake"); mkdirSync(out, { recursive: true }); mkdirSync(conf);
setTimeout(() => { console.log("TIMED OUT"); process.exit(9); }, 280_000).unref();
let bad = 0; const is = (what, ok, more = "") => { console.log(ok ? "ok  " : "BAD ", what, more); if (!ok) bad++; }, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), until = async (f, ms = 12_000) => { for (const t = Date.now(); Date.now() - t < ms; await sleep(200)) if (await f()) return true; return false; };
const sh = (f, ...a) => { const r = spawnSync(f, a, { encoding: "utf8" }); return `${r.stdout ?? ""}${r.stderr ?? ""}`; }, plan = () => /[0-9a-f]{8}-[0-9a-f-]{27}/i.exec(sh("powercfg", "/getactivescheme"))[0];
const lid = () => (WIN ? sh("powercfg", "/qh", plan(), "SUB_BUTTONS", "LIDACTION").match(/0x[0-9a-f]{8}\b/gi)?.slice(-2).map(Number).join(" ") : /SleepDisabled\s+1/.test(sh("pmset", "-g")) ? "1" : "0"), idle = () => (WIN ? sh("powercfg", "/requests") : sh("pmset", "-g", "assertions"));
const env = dockEnv({ SUITE_QUIET: "force", SUITE_REAL_POWER: "1", SUITE_LID: "1", SUITE_DATA_DIR: data, CLAUDE_CONFIG_DIR: conf }), start = async () => { const app = await _electron.launch({ executablePath: exe, env }), p = await app.firstWindow(); await p.waitForSelector("h1"); return [app, p]; };
/** Ends the app itself, with no chance to tidy up. What Playwright started may only be a shell around it. */
const crash = async () => { const id = await app.evaluate(() => process.pid); process.kill(id, "SIGKILL"); };
const call = (p, f, ...a) => p.evaluate(([f, a]) => suite[f](...a), [f, a]);

if (WIN) { for (const [k, v] of [["/setacvalueindex", "1"], ["/setdcvalueindex", "2"]]) sh("powercfg", k, plan(), "SUB_BUTTONS", "LIDACTION", v); }
const normal = lid(); console.log("before:", normal); is("the lid can be read", WIN ? normal === "1 2" : normal === "0");
let [app, p] = await start(); let s = await call(p, "status");
if (!WIN) {
  // The rented Mac allows everything without a password. Taking that away for this user shows what an ordinary Mac does.
  const { allowScript, forgetScript } = await import("../src/power.ts"), root = (x) => spawnSync("sudo", ["/bin/sh", "-c", x], { encoding: "utf8" });
  const user = process.env.USER, files = sh("sudo", "grep", "-rl", "NOPASSWD", "/etc/sudoers", "/etc/sudoers.d").trim().split("\n"); console.log("rules here:", files);
  const helper = spawn("sudo", ["/bin/sh"], { stdio: ["pipe", "inherit", "inherit"] }), asRoot = async (x) => { const mark = path.join(dir, `m${Math.random()}`); helper.stdin.write(`( ${x}\n) ; touch '${mark}'\n`); await until(() => existsSync(mark)); };
  await asRoot(`mkdir -p /tmp/rules; for f in ${files.join(" ")}; do cp -p $f /tmp/rules/; sed -i '' '/NOPASSWD/d' $f; done; echo '${user} ALL=(ALL) ALL' > /etc/sudoers.d/ordinary; chmod 440 /etc/sudoers.d/ordinary; rm -rf /var/db/sudo/ts/*`);
  is("an ordinary Mac now asks for a password", spawnSync("sudo", ["-n", "true"]).status !== 0);
  await app.close(); [app, p] = await start(); s = await call(p, "status"); is("the app sees that it needs permission", s.lid.permission === "ask"); await call(p, "setManual", true); is("without it, the lid setting is untouched", lid() === "0"); is("but an idle Mac is kept awake", /Halfpenny Keep Awake/.test(idle())); await call(p, "setManual", false); await app.close();
  await asRoot(allowScript(process.getuid())); is("the permission is in place", existsSync("/etc/sudoers.d/zz-halfpenny-keep-awake")); is("and allows nothing else", spawnSync("sudo", ["-n", "true"]).status !== 0 && spawnSync("sudo", ["-n", "/usr/bin/pmset", "-a", "sleep", "5"]).status !== 0 && spawnSync("sudo", ["-n", "/usr/bin/pmset", "-a", "disablesleep", "0"]).status === 0);
  [app, p] = await start(); s = await call(p, "status"); is("the app sees the permission", s.lid.permission === "ok"); globalThis.after = async () => { await asRoot(forgetScript()); is("the permission can be removed", spawnSync("sudo", ["-n", "/usr/bin/pmset", "-a", "disablesleep", "0"]).status !== 0); await asRoot("for f in /tmp/rules/*; do case $f in */sudoers) cp -p $f /etc/sudoers;; *) cp -p $f /etc/sudoers.d/;; esac; done"); helper.stdin.end(); };
}
await call(p, "finishSetup"); const held = WIN ? "0 0" : "1";
await call(p, "setManual", true); is("by hand: the lid no longer matters", await until(() => lid() === held), lid()); console.log(idle().split("\n").filter((l) => /Keep Awake|SYSTEM:|EXECUTION:/i.test(l)).join("\n")); is("the system lists the app", /Keep Awake/i.test(idle()));
await call(p, "setManual", false); is("and back", lid() === normal, lid());
// Claude Code itself
const claude = (process.env.CLAUDE_BIN || (WIN ? path.join(process.env.USERPROFILE, ".local/bin/claude.exe") : path.join(process.env.HOME, ".local/bin/claude"))); console.log("Claude Code", sh(claude, "--version").trim());
await call(p, "setAuto", true); const hooks = JSON.parse(readFileSync(path.join(conf, "settings.json"), "utf8")).hooks; console.log("events:", Object.keys(hooks).join(" "));
const { createServer } = await import("node:http"); let asked = 0, answer, done = false; const server = createServer((q, r) => { q.resume(); const talk = /messages/.test(q.url) && q.method === "POST", reply = () => { r.writeHead(400, { "content-type": "application/json" }); r.end('{"type":"error","error":{"type":"invalid_request_error","message":"no"}}'); }; if (talk) { asked++; answer = reply; if (done) reply(); } else reply(); }).listen(0, "127.0.0.1"); await new Promise((r) => server.once("listening", r));
const ask = () => { const c = spawn(claude, ["-p", "hi"], { cwd: dir, env: { ...process.env, CLAUDE_CONFIG_DIR: conf, ANTHROPIC_API_KEY: "none", ANTHROPIC_BASE_URL: `http://127.0.0.1:${server.address().port}`, CLAUDE_CODE_MAX_RETRIES: "0" }, stdio: ["ignore", "pipe", "pipe"] }); let said = ""; c.stdout.on("data", (b) => { said += b; }); c.stderr.on("data", (b) => { said += b; }); return { c, end: new Promise((r) => c.on("close", () => r(said))) }; };
const one = ask(); is("Claude Code starts working, and the computer stays awake", await until(() => lid() === held, 40_000), `${lid()} ${readdirSync(path.join(data, "working"))}`); await until(() => asked && answer, 20_000); await sleep(1500); is("and stays so while it thinks", lid() === held); done = true; answer?.(); const said = await one.end; console.log("Claude Code said:", said.trim().slice(0, 300)); is("no complaints about hooks", !/hook/i.test(said)); is("Claude Code ends, and it sleeps as usual", await until(() => lid() === normal), lid());
if (!WIN) await p.screenshot({ path: path.join(out, "real.png") }); // Windows draws no window that was never shown
// Quitting, a crash, and a restart after one
await call(p, "setAuto", false); await call(p, "setManual", true); await until(() => lid() === held); await app.close(); is("quitting puts it back", await until(() => lid() === normal), lid());
[app, p] = await start(); is("opened again, it carries on", await until(() => lid() === held)); await crash(); is("after a crash it is put back within seconds", await until(() => lid() === normal, 20_000), lid());
[app, p] = await start(); await until(() => lid() === held); for (const [id, , c] of running("keep-awake-guard").concat(running("claude-working.exe"))) { console.log("ending the guard too:", c.slice(0, 90)); try { process.kill(id, "SIGKILL"); } catch {} } await crash(); await sleep(4000); is("with the guard gone as well, it stays", lid() === held);
[app, p] = await start(); await call(p, "setManual", false); is("but the next start puts it back", await until(() => lid() === normal), lid());
if (WIN) {
  // Another power plan chosen meanwhile
  const first = plan(), other = /[0-9a-f]{8}-[0-9a-f-]{27}/i.exec(sh("powercfg", "/duplicatescheme", first))[0]; await call(p, "setManual", true); sh("powercfg", "/setactive", other); await call(p, "status"); is("a newly chosen plan is held", lid() === held && plan() === other, lid()); sh("powercfg", "/setactive", first); is("the earlier plan is as it was", lid() === normal, lid()); sh("powercfg", "/setactive", other); await call(p, "status"); await call(p, "setManual", false); is("the new one goes back too, and stays chosen", lid() === normal && plan() === other, lid()); sh("powercfg", "/setactive", first);
}
await call(p, "setAuto", true); await app.close();
// What the uninstaller runs
writeFileSync(path.join(data, "working", "left.session"), ""); const t = Date.now(), r = spawnSync(exe, ["--remove-setup"], { env, timeout: 40_000 }); is("removing the setup ends by itself", r.status === 0, `${Date.now() - t} ms ${r.stderr}`); is("the lines are gone from Claude Code's settings", !readFileSync(path.join(conf, "settings.json"), "utf8").includes("claude-working")); is("and sleep is normal", lid() === normal);
await globalThis.after?.(); server.close(); await sleep(2500); const left = running("Keep Awake").filter((x) => x[2].includes("MacOS") || /\.exe/.test(x[2])).filter((x) => x[0] !== process.pid && !x[2].includes("real.mjs")); is("nothing is left running", !left.length, left.map((x) => x[2].slice(0, 120)).join("\n"));
console.log(bad ? `${bad} BAD` : "Everything passed."); process.exit(bad ? 1 : 0);
