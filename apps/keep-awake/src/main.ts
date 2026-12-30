import { app, Menu, nativeImage, powerMonitor, powerSaveBlocker, Tray } from "electron";
import { execFile } from "node:child_process"; import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, watch } from "node:fs"; import path from "node:path"; import { fileURLToPath } from "node:url";
import { startApp, type BaseSettings, type BaseThread, type Host } from "@suite/desktop";
import { locateClaude } from "@suite/engine";
import { SettingsFile } from "./hooks.ts";
import { Keeper, type State } from "./keeper.ts";
import { MacPower, PretendPower, WindowsPower, type Power } from "./power.ts";
import { forget, working } from "./sessions.ts";

interface Settings extends BaseSettings { /** Stay awake while Claude is working. */ auto: boolean; /** Stay awake all the time. */ manual: boolean; login: boolean; /** The first steps are done. */ ready: boolean }
const dir = path.dirname(fileURLToPath(import.meta.url)), WIN = process.platform === "win32", HELPER = WIN ? "claude-working.exe" : "claude-working.sh";
// Tests set SUITE_QUIET. Then the app neither changes how the computer sleeps nor touches Claude Code's own settings, unless a test on a computer of its own asks for the real thing.
const quiet = (!app.isPackaged && !!process.env.SUITE_QUIET) || process.env.SUITE_QUIET === "force", real = !quiet || process.env.SUITE_REAL_POWER === "1";
const removing = process.argv.includes("--remove-setup");
let host: Host<Settings, BaseThread>, keeper: Keeper, power: Power, claudeSettings: SettingsFile, tray: Tray | null = null, block = -1, version = "", hooks: ReturnType<SettingsFile["state"]> = "missing", shown: boolean | null = null;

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

function status() { const s = host.settings(); return { ...(keeper.state ?? { sessions: 0, wanted: false, lid: { held: false, ours: false, permission: "ok" } }), auto: s.auto, manual: s.manual, hooks, ready: s.ready }; }
/** The moon glows while the computer stays awake. */
function changed(s: State) {
  host.send("status", status()); const awake = s.wanted || s.lid.held; if (shown === awake) return; shown = awake; if (quiet) return;
  tray?.setImage(trayPicture(awake)); app.dock?.setIcon(picture(awake ? "awake.png" : "asleep.png")); menu();
}
function trayPicture(awake: boolean) { const p = picture(WIN ? (awake ? "tray-awake.png" : "tray-asleep.png") : awake ? "awakeTemplate.png" : "asleepTemplate.png"); if (!WIN) p.setTemplateImage(true); return p; }
function menu() {
  if (!tray) return; const pc = WIN ? "PC" : "Mac"; tray.setToolTip(shown ? `Your ${pc} is staying awake` : `Your ${pc} will sleep as usual`);
  tray.setContextMenu(Menu.buildFromTemplate([{ label: shown ? `Your ${pc} is staying awake` : `Your ${pc} will sleep as usual`, enabled: false }, { type: "separator" }, { label: "Open Keep Awake", click: open }, { label: "Quit completely", click: () => app.quit() }]));
}
function appMenu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: app.name, submenu: [{ role: "about" }, { type: "separator" }, { role: "hide" }, { role: "hideOthers" }, { role: "unhide" }, { type: "separator" }, { label: "Close window, keep it working", accelerator: "Command+Q", click: () => host.window()?.close() }, { label: "Quit completely", accelerator: "Command+Option+Q", click: () => app.quit() }] },
    { role: "editMenu" }, { role: "windowMenu" },
  ]));
}
const AT_LOGIN = WIN ? { args: ["--at-login"] } : {};
const atLogin = (on: boolean) => { if (!quiet && app.isPackaged && app.getLoginItemSettings(AT_LOGIN).openAtLogin !== on) app.setLoginItemSettings({ openAtLogin: on, ...AT_LOGIN }); };
function open() { if (!quiet) void app.dock?.show(); host.open(); }

/** Adds our lines to Claude Code's settings, or takes them out again. */
async function tellClaude(on: boolean) { if (on) { version ||= await claudeVersion(); placeHelper(); claudeSettings.add(helper(), version); } else claudeSettings.remove(); hooks = claudeSettings.state(helper()); }

function wire() {
  const { handle } = host;
  handle("status", async () => { hooks = claudeSettings.state(helper()); await keeper.check(); return status(); });
  handle("set-auto", async (on: unknown) => { const want = on === true; if (want) await tellClaude(true); host.saveSettings({ auto: want }); await keeper.check(); if (!want) { await tellClaude(false).catch(() => {}); forget(sessionsDir()); } return status(); });
  handle("set-manual", async (on: unknown) => {
    const s = host.settings(); if (on === true && s.auto && !s.manual) throw new Error("Untick “Stay awake while Claude is working” first.");
    if (on === true) keeper.claimNext(); host.saveSettings({ manual: on === true }); await keeper.check(); return status();
  });
  handle("allow-lid", async () => { const ok = await keeper.run(() => power.allow()); await keeper.check(); return ok; });
  handle("finish-setup", () => { host.saveSettings({ ready: true }); atLogin(host.settings().login); host.send("status", status()); });
  handle("remove-setup", async () => { await removeSetup(); if (!quiet) setTimeout(() => app.quit(), 300); });
}
async function removeSetup() {
  claudeSettings.remove(); forget(sessionsDir()); host.saveSettings({ auto: false, manual: false }); await keeper.check(); await keeper.run(() => power.forget()); hooks = "missing"; atLogin(false); host.saveSettings({ ready: false }); host.send("status", status());
}

const firstWindow = { width: 560, height: 524, minWidth: 540, minHeight: 440, maximizable: false, fullscreenable: false, show: !removing };
startApp<Settings>({
  dir, background: "#211f42", keepRunning: true, window: firstWindow,
  defaults: () => ({ thinking: "low", auto: false, manual: false, login: true, ready: false }),
  acceptSettings(now, s) { if (typeof s.login === "boolean") { now.login = s.login; if (now.ready) atLogin(s.login); } },
  closed() { if (!quiet) app.dock?.hide(); },
  async setup(h) {
    host = h; if (!quiet && app.isPackaged && (WIN ? process.argv.includes("--at-login") : app.getLoginItemSettings().wasOpenedAtLogin)) { firstWindow.show = false; app.dock?.hide(); setTimeout(() => { firstWindow.show = true; }, 3000); }
    placeHelper(); claudeSettings = new SettingsFile(real || process.env.CLAUDE_CONFIG_DIR ? undefined : h.data("pretend-claude", "settings.json"));
    power = !real ? new PretendPower() : WIN ? new WindowsPower(h.data("lid-before.txt"), helper()) : new MacPower(h.data("staying-awake"));
    keeper = new Keeper({ power, wish: () => host.settings(), sessions: () => working(sessionsDir()), changed, blocker: {
      on() { if (block < 0 || !powerSaveBlocker.isStarted(block)) block = powerSaveBlocker.start("prevent-app-suspension"); }, off() { if (block >= 0) powerSaveBlocker.stop(block); block = -1; } } });
    if (removing) { await removeSetup().catch((e) => console.error(e)); app.exit(0); return; }
    wire(); hooks = claudeSettings.state(helper()); if (host.settings().auto) void tellClaude(true).catch(() => { hooks = "unreadable"; }).then(() => host.send("status", status()));
    if (!quiet) { tray = new Tray(trayPicture(false)); if (WIN) tray.on("click", open); else appMenu(); app.dock?.setIcon(picture("asleep.png")); menu(); if (host.settings().ready) atLogin(host.settings().login); }
    else (globalThis as any).awake = { power, state: () => keeper.state, dir: sessionsDir(), settings: claudeSettings.file, blocking: () => block >= 0 && powerSaveBlocker.isStarted(block) };
    const check = () => void keeper.check().catch((e) => console.error(e)); let soon: NodeJS.Timeout | undefined;
    // The folder says at once when a session starts or stops. The slower look catches whatever that misses, and anything that changed the setting from outside.
    watch(sessionsDir(), () => { clearTimeout(soon); soon = setTimeout(check, 100); }).on("error", () => {});
    setInterval(() => { if (keeper.state?.wanted || host.settings().auto || host.window()) check(); }, 15_000); setInterval(() => { if (!quiet && host.window()?.isVisible()) check(); }, 3000);
    powerMonitor.on("resume", check); await keeper.check();
  },
});
app.on("will-quit", () => power?.releaseNow());
for (const e of ["activate", "second-instance"] as const) app.on(e as "activate", () => { if (!quiet) void app.dock?.show(); });
