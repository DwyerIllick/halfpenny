// Opens the packaged apps the way a computer does at login, and quits them the way a person does, for real. Only on a rented computer: background.mjs <pictures folder>
import { packaged, running, WIN } from "../../../scripts/testing.mjs";
import { execFileSync, spawn, spawnSync } from "node:child_process"; import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"; import { homedir, tmpdir } from "node:os"; import path from "node:path";
if (!process.env.GITHUB_ACTIONS) { console.log("Only for a rented computer."); process.exit(2); }
setTimeout(() => { console.log("TIMED OUT"); process.exit(9); }, 280_000).unref();
let bad = 0; const is = (what, ok, more = "") => { console.log(ok ? "ok  " : "BAD ", what, more); if (!ok) bad++; }, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), until = async (f, ms = 20_000) => { for (const t = Date.now(); Date.now() - t < ms; await sleep(300)) if (await f()) return true; return false; };
const swift = path.join(tmpdir(), "windows.swift"); if (!WIN) { writeFileSync(swift, `import CoreGraphics\nfor w in (CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as! [[String: Any]]) { if (w["kCGWindowLayer"] as! Int) == 0 { print(w["kCGWindowOwnerName"] as? String ?? "") } }\n`); execFileSync("swiftc", ["-o", `${swift}.out`, swift]); }
const main = (exe) => running(path.basename(exe)).filter((x) => x[2].replaceAll("\\", "/").includes(exe.replaceAll("\\", "/")) && !/--type=|crashpad|keep-awake-(guard|return)|run-node/.test(x[2]) && !/^\/bin\/sh/.test(x[2])).map((x) => x[0]);
/** How many ordinary windows of the app can be seen. */
const windows = (name, exe) => (WIN ? main(exe).filter((id) => spawnSync("powershell.exe", ["-NoProfile", "-Command", `(Get-Process -Id ${id}).MainWindowHandle`], { encoding: "utf8" }).stdout.trim() !== "0").length : execFileSync(`${swift}.out`, { encoding: "utf8" }).split("\n").filter((l) => l === name).length);
const data = (name) => path.join(WIN ? process.env.APPDATA : path.join(homedir(), "Library", "Application Support"), name), lid = () => (WIN ? spawnSync("powercfg", ["/qh", "SCHEME_CURRENT", "SUB_BUTTONS", "LIDACTION"], { encoding: "utf8" }).stdout.match(/0x[0-9a-f]{8}\b/gi)?.slice(-2).every((x) => Number(x) === 0) : /SleepDisabled\s+1/.test(spawnSync("pmset", ["-g"], { encoding: "utf8" }).stdout));
const KA = "Halfpenny Keep Awake", exe = packaged("keep-awake", KA), dir = data(KA), helper = path.join(dir, WIN ? "claude-working.exe" : "claude-working.sh"), settings = (x) => { mkdirSync(dir, { recursive: true }); writeFileSync(path.join(dir, "settings.json"), JSON.stringify({ ready: true, auto: true, login: true, ...x })); };
const claude = (state) => spawnSync(helper, [state], { input: '{"session_id":"here"}' }), kill = (l) => { for (const id of l) try { process.kill(id, "SIGKILL"); } catch {} };
const uid = process.getuid?.(), agent = (b) => path.join(homedir(), "Library", "LaunchAgents", `${b}.login.plist`);
if (WIN) for (const v of ["/setacvalueindex", "/setdcvalueindex"]) spawnSync("powercfg", [v, "SCHEME_CURRENT", "SUB_BUTTONS", "LIDACTION", "1"]);

// A rented Mac has no lid, so the app is told that there is one. launchd hands this to everything it starts.
if (!WIN) { spawnSync("launchctl", ["setenv", "SUITE_LID", "1"]); process.env.SUITE_LID = "1"; }
settings({}); const person = () => (WIN ? spawn(exe, { detached: true, stdio: "ignore" }).unref() : execFileSync("open", ["-a", exe.replace(/\.app\/.*/, ".app")]));
person(); is("opened by a person: a window", await until(() => windows(KA, exe) === 1)); is("one app runs", main(exe).length === 1); await sleep(1500);
if (WIN) { const run = spawnSync("reg", ["query", "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run"], { encoding: "utf8" }).stdout; is("it is set to open at login, and quietly", /Keep Awake\.exe.*--at-login/i.test(run), run.trim()); } else is("it is set to open at login, and quietly", existsSync(agent("app.halfpenny.keep-awake")) && readFileSync(agent("app.halfpenny.keep-awake"), "utf8").includes("--background"));
kill(main(exe)); await until(() => !main(exe).length); await sleep(1000);

// A login. On a Mac, launchd reads exactly the file it would read then.
if (WIN) spawn(exe, ["--at-login"], { detached: true, stdio: "ignore" }).unref(); else { const r = spawnSync("launchctl", ["bootstrap", `gui/${uid}`, agent("app.halfpenny.keep-awake")], { encoding: "utf8" }); console.log("launchctl:", r.status, r.stderr); }
is("at login it starts", await until(() => main(exe).length === 1 && existsSync(path.join(dir, "stay")))); await sleep(4000); is("without a window", windows(KA, exe) === 0);
claude("on"); is("and keeps the computer awake for Claude", await until(lid)); claude("off"); is("and lets it go again", await until(() => !lid()));
spawnSync(exe, ["--background"], { timeout: 15_000 }); await sleep(1500); is("started quietly a second time, nothing appears", windows(KA, exe) === 0 && main(exe).length === 1);
person(); is("opened by a person, the window comes", await until(() => windows(KA, exe) === 1)); is("it is still the same one", main(exe).length === 1);

// Quitting, as the Dock does it. A Mac app gets a polite request.
const before = main(exe)[0]; claude("on"); await until(lid);
if (!WIN) { console.log("asked to quit:", spawnSync("osascript", ["-e", `tell application id "app.halfpenny.keep-awake" to quit`], { encoding: "utf8", timeout: 20_000 }).stderr); is("it ends and comes back", await until(() => main(exe).length === 1 && main(exe)[0] !== before), String(main(exe))); await sleep(3500); is("out of sight", windows(KA, exe) === 0); is("and the computer still stays awake", await until(lid)); }
// A crash. The next sign of life from Claude brings it back.
kill(main(exe)); is("after a crash, sleep is normal again", await until(() => !lid())); is("and the app is gone", !main(exe).length); claude("on"); is("Claude's next step brings it back", await until(() => main(exe).length === 1)); await sleep(3500); is("without a window", windows(KA, exe) === 0); is("and the computer stays awake again", await until(lid)); claude("on"); await sleep(1500); is("only once", main(exe).length === 1);
// A session whose program is gone. This script stands in for Claude Code.
is("the session is tied to its program", readFileSync(path.join(dir, "working", "here.session"), "utf8").trim() === String(process.pid), readFileSync(path.join(dir, "working", "here.session"), "utf8")); writeFileSync(path.join(dir, "working", "here.session"), "99999999\n"); is("when that is gone, sleep is normal within seconds", await until(() => !lid(), 25_000));
// After the work with the lid closed. These computers have no lid, so nothing may happen.
if (WIN) { const r = spawnSync(helper, ["lid"], { encoding: "utf8" }); is("it can ask about the lid", r.status === 0 && /^(-1|0|1)$/.test(r.stdout.trim()), r.stdout.trim()); const once = () => spawnSync("reg", ["query", "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\RunOnce"], { encoding: "utf8" }).stdout; is("nothing is left for the next login", await until(() => !/KeepAwakeLid/.test(once()), 5000), once()); claude("on"); await until(lid); is("while it holds, the next login would tidy up", /KeepAwakeLid.*guard 0/.test(spawnSync("reg", ["query", "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\RunOnce"], { encoding: "utf8" }).stdout)); kill(main(exe).concat(running("claude-working.exe").map((x) => x[0]))); is("if the power fails now, the setting stays", lid()); spawnSync(helper, ["guard", "0", path.join(dir, "lid-before.txt")]); is("and the next login puts it back", !lid()); }
kill(main(exe)); await sleep(1500); console.log(spawnSync(exe, ["--remove-setup"], { timeout: 40_000 }).status); is("removing takes away the login entry", WIN ? !/Keep Awake/i.test(spawnSync("reg", ["query", "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run"], { encoding: "utf8" }).stdout) : !existsSync(agent("app.halfpenny.keep-awake"))); claude("on"); await sleep(2500); is("and Claude doesn't bring it back any more", !main(exe).length);
if (!WIN) spawnSync("launchctl", ["bootout", `gui/${uid}/app.halfpenny.keep-awake.login`]);

const D = "Halfpenny Dictation", dx = packaged("dictation", D);
if (existsSync(dx)) { mkdirSync(data(D), { recursive: true }); writeFileSync(path.join(data(D), "settings.json"), JSON.stringify({ cleanup: "local", learned: true, login: true })); spawn(dx, [WIN ? "--at-login" : "--background"], { detached: true, stdio: "ignore" }).unref(); is("Dictation starts at login", await until(() => main(dx).length === 1)); await sleep(5000); is("Dictation shows no window then", windows(D, dx) === 0); if (WIN) spawn(dx, { detached: true, stdio: "ignore" }).unref(); else execFileSync("open", ["-a", dx.replace(/\.app\/.*/, ".app")]); is("and one when a person opens it", await until(() => windows(D, dx) === 1)); kill(main(dx)); }
await sleep(1500); console.log(bad ? `${bad} BAD` : "Everything passed."); process.exit(bad ? 1 : 0);
