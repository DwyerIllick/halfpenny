import { app, Menu, nativeImage, powerMonitor, powerSaveBlocker, Tray } from "electron";
import { execFile, spawn } from "node:child_process"; import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, watch, writeFileSync } from "node:fs"; import path from "node:path"; import { fileURLToPath } from "node:url";
import { dropOldLoginItem, misplaced, openAtLogin, QUIETLY, startApp, type BaseSettings, type BaseThread, type Host } from "@suite/desktop";
import { locateClaude } from "@suite/engine";
import { SettingsFile } from "./hooks.ts";
import { Keeper, type State } from "./keeper.ts";
import { MacPower, PretendPower, WindowsPower, type Power } from "./power.ts";
import { forget, working } from "./sessions.ts";

interface Settings extends BaseSettings { /** Stay awake while Claude is working. */ auto: boolean; /** Stay awake all the time. */ manual: boolean; login: boolean; /** Quitting only takes the app out of sight. */ stay: boolean; /** The first steps are done. */ ready: boolean }
const dir = path.dirname(fileURLToPath(import.meta.url)), WIN = process.platform === "win32", HELPER = WIN ? "claude-working.exe" : "claude-working.sh";
// Tests set SUITE_QUIET. Then the app neither changes how the computer sleeps nor touches Claude Code's own settings, unless a test on a computer of its own asks for the real thing.
const quiet = (!app.isPackaged && !!process.env.SUITE_QUIET) || process.env.SUITE_QUIET === "force", real = !quiet || process.env.SUITE_REAL_POWER === "1";
const removing = process.argv.includes("--remove-setup");
let host: Host<Settings, BaseThread>, keeper: Keeper, power: Power, claudeSettings: SettingsFile, tray: Tray | null = null, block = -1, version = "", hooks: ReturnType<SettingsFile["state"]> = "missing", shown: boolean | null = null, over = false;

const picture = (name: string) => nativeImage.createFromPath(path.join(dir, "ui", name));
const helper = () => host.data(HELPER), sessionsDir = () => host.data("working");
/** Claude Code runs the helper from the data folder, so it doesn't matter where the app itself is kept. */
function placeHelper() {
  mkdirSync(sessionsDir(), { recursive: true, mode: 0o700 }); const from = path.join(app.isPackaged ? path.join(process.resourcesPath, "helper") : path.join(dir, "..", "out"), HELPER);
  // Only when it changed: macOS inspects every newly written program the first time it runs, which takes a moment.
  try { if (existsSync(helper()) && readFileSync(from).equals(readFileSync(helper()))) return; copyFileSync(from, helper()); } catch (e) { if (!WIN) throw e; /* Claude Code is running it at this moment, so it is there */ }
  if (!WIN) chmodSync(helper(), 0o755);
}
const claudeVersion = () => new Promise<string>((done) => { const bin = locateClaude(); if (!bin) return done(""); execFile(bin, ["--version"], { timeout: 15_000, windowsHide: true }, (_e, out) => done(/\d+\.\d+\.\d+/.exec(String(out))?.[0] ?? "")); });

function status() { const s = host.settings(); return { ...(keeper.state ?? { sessions: 0, wanted: false, lid: { held: false, ours: false, permission: "ok" } }), auto: s.auto, manual: s.manual, hooks, ready: s.ready, misplaced: app.isPackaged && misplaced() }; }
/** The moon glows while the computer stays awake. */
function changed(s: State) {
  host.send("status", status()); const awake = s.wanted || s.lid.held; if (shown === awake) return; shown = awake; if (quiet) return;
  tray?.setImage(trayPicture(awake)); app.dock?.setIcon(picture(awake ? "awake.png" : "asleep.png")); menu();
}
function trayPicture(awake: boolean) { const p = picture(WIN ? (awake ? "tray-awake.png" : "tray-asleep.png") : awake ? "awakeTemplate.png" : "asleepTemplate.png"); if (!WIN) p.setTemplateImage(true); return p; }
function menu() {
  if (!tray) return; const pc = WIN ? "PC" : "Mac", says = shown ? `Your ${pc} is staying awake` : `Your ${pc} will sleep as usual`; tray.setToolTip(says);
  tray.setContextMenu(Menu.buildFromTemplate([{ label: says, enabled: false }, { type: "separator" }, { label: "Open Keep Awake", click: () => host.open() }, { label: stays() ? "Quit, but keep working out of sight" : "Quit", click: quit }]));
}
function makeTray() { if (tray || quiet) return; tray = new Tray(trayPicture(!!shown)); if (WIN) tray.on("click", () => host.open()); menu(); }
function appMenu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: app.name, submenu: [{ role: "about" }, { type: "separator" }, { role: "hide" }, { role: "hideOthers" }, { role: "unhide" }, { type: "separator" }, { label: "Quit Keep Awake", accelerator: "Command+Q", click: quit }] },
    { role: "editMenu" }, { role: "windowMenu" },
  ]));
}
// ---------- working out of sight ----------
const BUNDLE = "app.halfpenny.keep-awake";
const atLogin = (on: boolean) => { if (!quiet && app.isPackaged) { dropOldLoginItem(); openAtLogin(on, BUNDLE); } };
/** Quitting takes away the window and the moon. The work goes on for as long as one of the boxes is ticked. */
const stays = () => { const s = host.settings(); return s.stay && s.ready && (s.auto || s.manual) && !removing; };
function quit() { if (!stays()) { over = true; app.quit(); return; } host.window()?.close(); tray?.destroy(); tray = null; }
/** Tells the helper how to bring this app back. If it ended for any reason, it returns the next time Claude Code starts working. */
function leaveWord() { const file = host.data("stay"), s = host.settings(); if (!over && s.auto && s.stay && !removing && (app.isPackaged || process.env.SUITE_STAY)) { const text = `${process.pid}\n${app.getPath("exe")}\n`; try { if (existsSync(file) && readFileSync(file, "utf8") === text) return; } catch { /* write it again */ } writeFileSync(file, text); } else rmSync(file, { force: true }); }
/** Quit from the Dock, or by another program. That must never be refused, because it could be the computer shutting down, so the app starts again out of sight. */
function comeBack() {
  if (over || !stays() || !app.isPackaged || (quiet && !process.env.SUITE_STAY)) return; const exe = app.getPath("exe"), env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
  if (WIN) spawn(helper(), ["return", String(process.pid), exe], { detached: true, stdio: "ignore", windowsHide: true, cwd: process.env.SystemRoot ?? "C:\\", env }).on("error", () => {}).unref();
  else spawn("/bin/sh", ["-c", `n=0; while kill -0 "$1" 2>/dev/null && [ $n -lt 100 ]; do sleep 0.2; n=$((n+1)); done; exec "$2" ${QUIETLY}`, "keep-awake-return", String(process.pid), exe], { detached: true, stdio: "ignore", cwd: "/", env }).unref();
}

/** Adds our lines to Claude Code's settings, or takes them out again. */
async function tellClaude(on: boolean) { if (on) { version ||= await claudeVersion(); placeHelper(); claudeSettings.add(helper(), version); } else claudeSettings.remove(); hooks = claudeSettings.state(helper()); }

function wire() {
  const { handle } = host;
  handle("status", async () => { hooks = claudeSettings.state(helper()); await keeper.check(); return status(); });
  handle("set-auto", async (on: unknown) => { const want = on === true; if (want) await tellClaude(true); host.saveSettings({ auto: want }); leaveWord(); if (want) atLogin(host.settings().login); menu(); await keeper.check(); if (!want) { await tellClaude(false).catch(() => {}); forget(sessionsDir()); } return status(); });
  handle("set-manual", async (on: unknown) => {
    const s = host.settings(); if (on === true && s.auto && !s.manual) throw new Error("Untick “Stay awake while Claude is working” first.");
    if (on === true) keeper.claimNext(); host.saveSettings({ manual: on === true }); menu(); await keeper.check(); return status();
  });
  handle("allow-lid", async () => { const ok = await keeper.run(() => power.allow()); await keeper.check(); return ok; });
  handle("finish-setup", () => { host.saveSettings({ ready: true }); atLogin(host.settings().login); menu(); host.send("status", status()); });
  handle("remove-setup", async () => { await removeSetup(); over = true; if (!quiet) setTimeout(() => app.quit(), 300); });
}
async function removeSetup() {
  claudeSettings.remove(); forget(sessionsDir()); host.saveSettings({ auto: false, manual: false }); leaveWord(); await keeper.check(); await keeper.run(() => power.forget()); hooks = "missing"; atLogin(false); host.saveSettings({ ready: false }); host.send("status", status());
}

const firstWindow = { width: 560, height: 524, minWidth: 540, minHeight: 440, maximizable: false, fullscreenable: false };
startApp<Settings>({
  dir, background: "#211f42", keepRunning: true, menuBar: true, window: firstWindow,
  defaults: () => ({ thinking: "low", auto: false, manual: false, login: true, stay: true, ready: false }),
  acceptSettings(now, s) { if (typeof s.login === "boolean") { now.login = s.login; if (now.ready) atLogin(s.login); } if (typeof s.stay === "boolean") now.stay = s.stay; setImmediate(() => { leaveWord(); menu(); }); },
  opened: makeTray,
  async setup(h) {
    host = h;
    placeHelper(); claudeSettings = new SettingsFile(real || process.env.CLAUDE_CONFIG_DIR ? undefined : h.data("pretend-claude", "settings.json"));
    power = !real ? new PretendPower() : WIN ? new WindowsPower(h.data("lid-before.txt"), helper()) : new MacPower(h.data("staying-awake"));
    keeper = new Keeper({ power, wish: () => host.settings(), sessions: () => working(sessionsDir()), changed, blocker: {
      on() { if (block < 0 || !powerSaveBlocker.isStarted(block)) block = powerSaveBlocker.start("prevent-app-suspension"); }, off() { if (block >= 0) powerSaveBlocker.stop(block); block = -1; } },
      untouched: () => powerMonitor.getSystemIdleTime() });
    if (removing) { await removeSetup().catch((e) => console.error(e)); app.exit(0); return; }
    wire(); hooks = claudeSettings.state(helper()); if (host.settings().auto) void tellClaude(true).catch(() => { hooks = "unreadable"; }).then(() => host.send("status", status()));
    leaveWord(); powerMonitor.on("shutdown", () => { over = true; setTimeout(() => { over = false; }, 180_000); }); // unless the person changes their mind
    if (!quiet) { makeTray(); if (!WIN) appMenu(); app.dock?.setIcon(picture("asleep.png")); if (host.settings().ready) atLogin(host.settings().login); }
    else (globalThis as any).awake = { power, state: () => keeper.state, dir: sessionsDir(), settings: claudeSettings.file, blocking: () => block >= 0 && powerSaveBlocker.isStarted(block) };
    const check = () => void keeper.check().catch((e) => console.error(e)); let soon: NodeJS.Timeout | undefined;
    // The folder says at once when a session starts or stops. The slower look catches whatever that misses, and anything that changed the setting from outside.
    watch(sessionsDir(), () => { clearTimeout(soon); soon = setTimeout(check, 100); }).on("error", () => {});
    setInterval(() => { if (keeper.state?.wanted || host.settings().auto || host.window()) check(); }, 15_000); setInterval(() => { if (!quiet && host.window()?.isVisible()) check(); }, 3000);
    powerMonitor.on("resume", check); await keeper.check();
  },
});
app.on("will-quit", () => { power?.releaseNow(); if (host) comeBack(); });
