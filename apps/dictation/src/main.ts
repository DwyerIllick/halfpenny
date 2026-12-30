import { app, BrowserWindow, clipboard, dialog, Menu, nativeImage, powerMonitor, screen, shell, systemPreferences, Tray } from "electron";
import { existsSync, mkdirSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { goodText, JsonFile, lockNavigation, SCHEME, startApp, type BaseThread, type Host } from "@suite/desktop";
import { startClaude, Tally } from "./claude.ts";
import { withBrowser, withFfmpeg } from "./convert.ts";
import { Files } from "./files.ts";
import { HelperProcess, type Json } from "./helper.ts";
import { History } from "./history.ts";
import { download, have, MODELS } from "./models.ts";
import { cleanPrompt } from "./prompts.ts";
import { Session, type Indicator } from "./session.ts";
import { HOLD_KEYS as ALL_KEYS, KINDS, STYLES, type Entry, type Settings, type Snippet, type Word, WINDOWS_KEYS } from "./types.ts";

const dir = path.dirname(fileURLToPath(import.meta.url)), WIN = process.platform === "win32", HOLD_KEYS: readonly Settings["dictateKey"][] = WIN ? WINDOWS_KEYS : ALL_KEYS;
// Tests set SUITE_QUIET. Then the helper touches no keyboard, microphone or clipboard, and nothing appears in the menu bar.
const quiet = (!app.isPackaged && !!process.env.SUITE_QUIET) || process.env.SUITE_QUIET === "force";
let host: Host<Settings, BaseThread>, helper: HelperProcess, session: Session, files: Files, history: History, tally: Tally;
let words: JsonFile<Word[]>, snippets: JsonFile<Snippet[]>, bar: BrowserWindow | null = null, tray: Tray | null = null, current: Indicator = { state: "hidden" };
let perms = { mic: "ask", keys: false, watching: false }, loaded: Settings["model"] | null = null, loading = false, practiceOpen = false, fetching: { model: Settings["model"]; bytes: number; stop: AbortController } | null = null, trouble = "", tested = "";
const recording = (id: string) => host.data("recordings", `${path.basename(id)}.${WIN ? "wav" : "m4a"}`), models = () => host.data("models");

/** Files written down while history is off. They are gone once their row is dismissed or the app quits. */
const loose = new Map<string, Entry>();

/** Whether the app's own window is what the person is using. A test says so itself. */
let pretend = false;
const inFront = () => (quiet ? pretend : !!host.window()?.isFocused());

// ---------- state ----------
function status() {
  const s = host.settings();
  return {
    loaded, loading, trouble, permissions: { mic: perms.mic, keys: perms.keys, watching: perms.watching },
    download: fetching ? { model: fetching.model, bytes: fetching.bytes } : null,
    models: Object.fromEntries(Object.entries(MODELS).map(([k, m]) => [k, { size: m.size, here: have(models(), m) }])),
    claudeToday: tally.count, resting: s.cleanup === "claude" && Date.now() < session.restUntil ? { why: session.restWhy, until: session.restUntil } : null,
    ready: !!loaded && s.cleanup !== "ask" && perms.mic === "granted" && perms.keys, listening: session.busy, phase: session.phase, inFront: inFront(), files: files.jobs,
  };
}
/** The same conditions as stepsLeft() in ui/setup.js. */
const needsSetup = () => { const s = host.settings(), m = models(); return s.cleanup === "ask" || !s.learned || !Object.values(MODELS).some((x) => have(m, x)); };
const push = () => { const s = status(); host.send("status", s); if (bar && !bar.isDestroyed()) bar.webContents.send("status", s); menu(); };
function notReady(): string | null {
  if (fetching && !loaded) return "The speech model is still downloading.";
  if (loading) return "The speech model is loading. Try again in a moment.";
  if (!loaded) return "Open Halfpenny Dictation to finish setting it up.";
  return null;
}
async function load() {
  const want = host.settings().model, other = want === "fast" ? "accurate" : "fast", use = have(models(), MODELS[want]) ? want : have(models(), MODELS[other]) ? other : null;
  if (use === loaded || loading) return;
  if (!use) { loaded = null; void helper.call("unload"); return push(); }
  loading = true; loaded = null; push();
  const r = await helper.call("load", { path: path.join(models(), MODELS[use].file) });
  loading = false; loaded = r.ok ? use : null; trouble = r.ok ? "" : "The speech model couldn't be opened. Remove it in Settings and download it again."; push();
  if (r.ok && have(models(), MODELS[host.settings().model]) && host.settings().model !== loaded) void load();
}
function watchKeys() { const s = host.settings(); return helper.call("keys", { dictate: s.dictateKey, command: s.commandKey === "none" ? "" : s.commandKey, on: true }); }
function heard(e: Json) {
  if (e.ev === "key") session.key(e as { key: string; down?: boolean; t: number });
  else if (e.ev === "level") { if (bar && !bar.isDestroyed()) bar.webContents.send("level", e.v); }
  else if (e.ev === "permissions" && !quiet) { perms = { mic: String(e.mic), keys: !!e.keys, watching: !!e.watching }; push(); }
  else if (e.ev === "listened") files.progress(Number(e.part) || 0);
  else if (e.ev === "interrupted") session.interrupted();
  else if (e.ev === "ready") { trouble = ""; loaded = null; loading = false; void watchKeys(); void load(); }
  else if (e.ev === "stopped") { loaded = null; loading = false; session.cancel(); if (e.often >= 5) trouble = "Part of the app keeps stopping. Quit and open it again."; push(); }
}
const copy = (s: string) => { if (quiet) tested = s; else clipboard.writeText(s); };

// ---------- the floating indicator ----------
function openBar() {
  bar = new BrowserWindow({ width: 440, height: 64, show: false, frame: false, transparent: true, hasShadow: false, resizable: false, movable: false, focusable: false, skipTaskbar: true, ...(WIN ? {} : { type: "panel" }), webPreferences: { preload: path.join(dir, "preload.cjs"), contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false } });
  bar.setIgnoreMouseEvents(true); bar.setAlwaysOnTop(true, "screen-saver");
  if (!quiet && !WIN) bar.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
  lockNavigation(bar.webContents); void bar.loadURL(`${SCHEME}://app/indicator.html`);
  const made = bar; made.on("closed", () => { if (bar === made) bar = null; });
}
function show(i: Indicator) {
  const was = current.state; current = i; if (!bar || bar.isDestroyed()) openBar();
  bar!.webContents.send("indicator", i);
  if (was === "hidden" && i.state !== "hidden") { misses = 0; setTimeout(() => void mend(), 250); }
  seat();
  if (i.state === "note" && practiceOpen) host.send("note", i.text);
  push();
}
/** The thin line stays on screen between recordings, unless it is turned off or the setup isn't finished. */
const wanted = () => current.state !== "hidden" || (host.settings().line && !needsSetup());
/** Puts the indicator at the bottom of the screen the pointer is on. During a recording it stays where it began. */
let placedFor = "";
function seat() {
  if (!bar || bar.isDestroyed()) return;
  if (!wanted()) { placedFor = ""; if (!quiet) bar.hide(); return; }
  if (current.state === "hidden" || !placedFor.endsWith("busy")) {
    const a = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea, x = Math.round(a.x + (a.width - 440) / 2), y = Math.round(a.y + a.height - 68), now = bar.getBounds();
    if (now.x !== x || now.y !== y) bar.setPosition(x, y);
  }
  placedFor = current.state === "hidden" ? "line" : "busy";
  if (!quiet && !bar.isVisible()) bar.showInactive();
}
let misses = 0, locked = false, checkAt = 0;
/** Asks macOS whether the indicator is really drawn. A window can get stuck out of sight, for example after sleep, and only a new one helps. */
async function mend() {
  if (quiet || locked || !bar || bar.isDestroyed() || !wanted()) return;
  const mine = bar, id = Number(mine.getMediaSourceId().split(":")[1]), r = await helper.call("onscreen", { window: id });
  if (bar !== mine || mine.isDestroyed() || !wanted() || locked) return;
  if (!r.ok || r.on) { if (r.on) misses = 0; return; }
  misses++; checkAt = Date.now() + Math.min(60_000, 2000 * 2 ** misses);
  mine.destroy(); placedFor = ""; openBar(); seat();
}
function watchBar() {
  setInterval(() => { seat(); if (Date.now() >= checkAt) { checkAt = Date.now() + 4000; void mend(); } }, 1500);
  // While the screen is locked, a key can come up without anybody noticing, so watching starts afresh.
  const back = () => { if (WIN) void watchKeys(); locked = false; misses = 0; checkAt = Date.now() + 1500; };
  powerMonitor.on("lock-screen", () => { locked = true; }); powerMonitor.on("suspend", () => { locked = true; });
  powerMonitor.on("unlock-screen", back); powerMonitor.on("resume", back);
}

// ---------- menu bar ----------
function menu() {
  if (!tray) return; const s = status(), off = notReady();
  tray.setToolTip("Halfpenny Dictation");
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: s.listening ? "Listening" : off ?? (s.ready ? (s.resting ? "Ready, without Claude for now" : "Ready") : "Needs a permission before it can start"), enabled: false },
    { label: s.listening ? "Finish recording" : "Start a long recording", enabled: !off, click: () => session.toggle() },
    { label: "Copy last text", enabled: !!session.lastText, click: () => copy(session.lastText) },
    { type: "separator" }, { label: "Open Halfpenny Dictation", click: open }, { label: "Quit completely", click: () => app.quit() },
  ]));
}
/** Command-Q closes the window and leaves the key working. Leaving completely is in the menu bar, and in the Dock's own menu. */
function appMenu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: app.name, submenu: [{ role: "about" }, { type: "separator" }, { role: "hide" }, { role: "hideOthers" }, { role: "unhide" }, { type: "separator" }, { label: "Close window, keep dictation on", accelerator: "Command+Q", click: () => host.window()?.close() }, { label: "Quit completely", accelerator: "Command+Option+Q", click: () => app.quit() }] },
    { role: "editMenu" }, { role: "windowMenu" },
  ]));
}
/** Windows doesn't say why an app was opened, so it is told to pass this along. */
const AT_LOGIN = WIN ? { args: ["--at-login"] } : {};
/** Opens the app at login, so the key works without anybody thinking of it. */
const atLogin = (on: boolean) => { if (!quiet && app.isPackaged && app.getLoginItemSettings(AT_LOGIN).openAtLogin !== on) app.setLoginItemSettings({ openAtLogin: on, ...AT_LOGIN }); };
function open() { if (!quiet) void app.dock?.show(); host.open(); }

// ---------- calls from the interface ----------
const list = <T>(x: unknown, max: number, f: (y: any) => T | null): T[] => (Array.isArray(x) ? x.slice(0, max).map(f).filter((y): y is T => y !== null) : []);
const oneOf = <T extends string>(all: readonly T[], x: unknown): x is T => all.includes(x as T);
function goodWords(x: unknown): Word[] {
  const seen = new Set<string>();
  return list(x, 500, (w) => { const word = goodText(w?.word, 60).replace(/\s+/g, " "), k = word.toLowerCase(); if (!/[\p{L}\p{N}]/u.test(word) || seen.has(k)) return null; seen.add(k); return { word, heard: list(w?.heard, 10, (h) => { const t = goodText(h, 60).replace(/\s+/g, " "); return /[\p{L}\p{N}]/u.test(t) && t !== word ? t : null; }) }; });
}
function goodSnippets(x: unknown): Snippet[] {
  const seen = new Set<string>();
  return list(x, 300, (s) => { const say = goodText(s?.say, 60).replace(/\s+/g, " "), text = goodText(s?.text, 4000), k = say.toLowerCase(); if (!/[\p{L}\p{N}]/u.test(say) || !text || seen.has(k)) return null; seen.add(k); return { say, text }; });
}
function addFiles(x: { name: string; path: string }[]) {
  if (!loaded && !loading) throw new Error(notReady() ?? "The speech model isn't loaded.");
  if (x.length) files.add(x);
}
/** What is plainly wrong with a dropped file. */
function checkFile(p: string): string | null {
  try { const s = statSync(p); return s.isDirectory() ? "This is a folder. Drop the audio files inside it instead." : !s.isFile() ? "This isn't an audio file." : !s.size ? "This file is empty." : null; } catch { return "This file couldn't be found. It may have been moved."; }
}
const goodModel = (x: unknown) => { if (!oneOf(["fast", "accurate"] as const, x)) throw new Error("Unknown speech model."); return x; };

function wire() {
  const { handle } = host;
  handle("status", status);
  handle("indicator", () => current);
  handle("history", (q) => history.list(goodText(q, 200)).slice(0, 400).map((e) => ({ id: e.id, when: e.when, text: e.text.replace(/\s+/g, " ").slice(0, 160), app: e.app, file: e.file, what: e.what, went: e.went })));
  handle("entry", (id) => history.find(id) ?? loose.get(id) ?? null);
  handle("delete-entry", (id) => history.remove(id));
  handle("clear-history", () => history.clear());
  handle("copy", (s) => copy(String(s ?? "").slice(0, 200_000)));
  handle("show-audio", (id) => { const e = history.find(id); if (e?.audio && existsSync(recording(e.id)) && !quiet) shell.showItemInFolder(recording(e.id)); });
  handle("words", () => words.read()); handle("save-words", (x) => { words.write(goodWords(x)); return words.read(); });
  handle("snippets", () => snippets.read()); handle("save-snippets", (x) => { snippets.write(goodSnippets(x)); return snippets.read(); });
  handle("get-model", async (x) => {
    const which = goodModel(x); if (fetching) throw new Error("A download is already under way.");
    const now = (fetching = { model: which, bytes: 0, stop: new AbortController() }); trouble = ""; host.saveSettings({ model: which }); push();
    try { await download(models(), MODELS[which], (bytes) => { now.bytes = bytes; push(); }, now.stop.signal); } catch (e) { if (!now.stop.signal.aborted) throw e; } finally { fetching = null; push(); }
    void load();
  });
  handle("stop-model", () => fetching?.stop.abort());
  handle("remove-model", async (x) => { const which = goodModel(x); if (which === loaded) { loaded = null; await helper.call("unload"); } rmSync(path.join(models(), MODELS[which].file), { force: true }); push(); void load(); });
  handle("ask-permission", async (x) => {
    if (quiet) return; if (WIN) return pane("Microphone");
    if (x === "mic") { if (systemPreferences.getMediaAccessStatus("microphone") === "not-determined") await systemPreferences.askForMediaAccess("microphone"); else pane("Microphone"); }
    if (x === "keys" && !systemPreferences.isTrustedAccessibilityClient(true)) pane("Accessibility");
  });
  handle("open-permission", (x) => pane(x === "mic" ? "Microphone" : "Accessibility"));
  handle("toggle", () => session.toggle());
  handle("add-files", (x) => addFiles(list(x, 200, (f) => ({ name: goodText(f?.name, 255) || "Audio file", path: typeof f?.path === "string" ? f.path : "" }))));
  handle("choose-files", async () => {
    const w = host.window(); if (quiet || !w) return;
    const r = await dialog.showOpenDialog(w, { message: "Choose audio or video files to write down", buttonLabel: "Write down", properties: ["openFile", "multiSelections"] });
    if (!r.canceled) addFiles(r.filePaths.map((p) => ({ name: path.basename(p), path: p })));
  });
  handle("remove-file", (id) => { loose.delete(id); files.remove(id); });
  handle("cancel-practice", () => session.cancelTry());
  handle("practice-open", (on) => { practiceOpen = on === true; });
}
const pane = (name: "Microphone" | "Accessibility") => { if (!quiet) void shell.openExternal(WIN ? "ms-settings:privacy-microphone" : `x-apple.systempreferences:com.apple.preference.security?Privacy_${name}`); };

/** Set to false when macOS opens the app at login, so only the menu bar item appears. */
const firstWindow = { show: true };
startApp<Settings>({
  dir, background: "#3d2a30", keepRunning: true, window: firstWindow,
  // The setup has a smaller window, which grows when everything is ready.
  small: { width: 860, height: 720, first: () => needsSetup() },
  defaults: () => ({ thinking: "low", cleanup: "ask", tidy: true, dictateKey: "rightOption", commandKey: WIN ? "rightControl" : "rightCommand", model: WIN ? "fast" : "accurate", keep: true, saveAudio: false, login: true, line: true, learned: false, styles: { messages: "casual", work: "full", email: "full", code: "plain", other: "full" } }),
  acceptSettings(now, s) {
    if (oneOf(["local", "claude"] as const, s.cleanup)) now.cleanup = s.cleanup;
    for (const k of ["tidy", "keep", "saveAudio", "login", "learned", "line"] as const) if (typeof s[k] === "boolean") now[k] = s[k];
    const d = oneOf(HOLD_KEYS, s.dictateKey) ? s.dictateKey : now.dictateKey, c = oneOf([...HOLD_KEYS, "none"] as const, s.commandKey) ? s.commandKey : now.commandKey;
    if (d === c) throw new Error("Choose two different keys, one for dictating and one for changing text."); now.dictateKey = d; now.commandKey = c;
    if (oneOf(["fast", "accurate"] as const, s.model)) now.model = s.model;
    for (const k of KINDS) if (oneOf(STYLES, s.styles?.[k])) now.styles = { ...now.styles, [k]: s.styles[k] };
    // Runs again once the file is written.
    setImmediate(() => { void watchKeys(); void load(); if (!needsSetup()) atLogin(now.login); seat(); push(); });
  },
  closed() { if (!quiet) app.dock?.hide(); },
  setup(h) {
    host = h; if (!quiet && app.isPackaged && (WIN ? process.argv.includes("--at-login") : app.getLoginItemSettings().wasOpenedAtLogin)) { firstWindow.show = false; app.dock?.hide(); setTimeout(() => { firstWindow.show = true; }, 3000); }
    words = new JsonFile<Word[]>(h.data("dictionary.json"), () => []); snippets = new JsonFile<Snippet[]>(h.data("snippets.json"), () => []); history = new History(h.data("history.json"), recording);
    const count = new JsonFile<{ day: string; count: number }>(h.data("claude-today.json"), () => ({ day: "", count: 0 })); tally = new Tally(() => count.read(), (x) => count.write(x));
    const place = app.isPackaged ? path.join(process.resourcesPath, "helper") : path.join(dir, "..", "native", "out");
    helper = new HelperProcess(path.join(place, WIN ? "dictation-helper.exe" : "dictation-helper"), quiet ? ["--sandbox"] : [], heard);
    session = new Session({
      helper, settings: h.settings, words: () => words.read(), snippets: () => snippets.read(), notReady, show, counted: () => { tally.add(); push(); },
      startRun: (system) => startClaude(system, h.noteUsage),
      save: (e) => { if (e.went === "inserted" && quiet) tested = e.text; if (!h.settings().keep) return; history.add(e); h.send("entry", { id: e.id }); },
      practicing: () => practiceOpen && inFront(), practiced: (p) => h.send("practice", p), tapped: () => h.send("tap", null),
      audioPath: (id) => { const s = h.settings(); if (!s.keep || !s.saveAudio) return null; mkdirSync(h.data("recordings"), { recursive: true, mode: 0o700 }); return recording(id); },
    });
    files = new Files({
      helper: { call: (c, x) => helper.call(c, x), tell: (c, x) => helper.tell(c, x) }, settings: h.settings, words: () => words.read(), snippets: () => snippets.read(), counted: () => { tally.add(); push(); }, changed: push,
      startRun: () => startClaude(cleanPrompt("", "other", "full", []).system, h.noteUsage), resting: () => (Date.now() < session.restUntil ? session.restWhy : null), learn: (a) => session.learn(a),
      check: checkFile, convert: [withBrowser, withFfmpeg],
      save: (e) => { if (h.settings().keep) { history.add(e); h.send("entry", { id: e.id }); return true; } loose.set(e.id, e); return false; },
      finished: (e) => { h.send("written", { id: e.id, name: e.file }); if (!quiet && !inFront()) app.dock?.bounce("informational"); },
    });
    wire(); openBar(); helper.start(); seat(); watchBar(); if (!needsSetup()) atLogin(h.settings().login);
    if (!quiet) { const icon = nativeImage.createFromPath(path.join(dir, "ui", WIN ? "tray.png" : "menubarTemplate.png")); if (!WIN) icon.setTemplateImage(true); tray = new Tray(icon); if (WIN) tray.on("click", open); menu(); if (!WIN) appMenu(); }
    // Lets a test play the part of the keyboard and microphone.
    else (globalThis as any).dictation = { key: (e: any) => session.key(e), feed: (file: string) => { const call = helper.call.bind(helper); helper.call = (cmd, x = {}) => (cmd === "start" ? Promise.resolve({ ok: true }) : cmd === "stop" ? call("file", { ...x, path: file }) : call(cmd, x)); }, last: () => tested, lookAt: (on: boolean) => { pretend = on; push(); }, show, allow: (p: typeof perms) => { perms = p; push(); }, bar: () => bar, front: (f: Json) => { const call = helper.call.bind(helper); helper.call = (cmd, x = {}) => (cmd === "front" ? Promise.resolve(f) : call(cmd, x)); }, select: (text: string) => { const call = helper.call.bind(helper); helper.call = (cmd, x = {}) => (cmd === "selection" ? Promise.resolve({ ok: true, text }) : call(cmd, x)); } };
  },
});
app.on("will-quit", () => helper?.stop());
for (const e of ["browser-window-focus", "browser-window-blur"] as const) app.on(e as "browser-window-focus", () => { if (session) push(); });
for (const e of ["activate", "second-instance"] as const) app.on(e as "activate", () => { if (!quiet) void app.dock?.show(); });
