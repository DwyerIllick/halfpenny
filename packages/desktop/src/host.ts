import { app, BrowserWindow, ipcMain, Menu, nativeTheme, safeStorage, screen, session, shell, type BrowserWindowConstructorOptions, type IpcMainInvokeEvent } from "electron";
import { mkdirSync, writeFileSync } from "node:fs";
import { totalmem } from "node:os";
import path from "node:path";
import { claudeStatus, connectScript, plainError, type Usage } from "@suite/engine";
import { asksQuiet, startedQuietly } from "./background.ts";
import { Customizer } from "./customize.ts";
import { JsonFile } from "./files.ts";
import { compose, editPreferences, Line, MAX_PREFERENCES, personalRun, type Run } from "./personal.ts";
import { ThreadStore, type BaseThread } from "./threads.ts";
import { lockNavigation, registerScheme, SCHEME, serveUi } from "./ui-host.ts";

export interface BaseSettings { thinking: "low" | "medium" | "high"; /** The reader's standing wishes for how Claude answers. */ preferences?: string }
export interface Host<S extends BaseSettings, T extends BaseThread> {
  /** A path inside this app's private data folder. */
  data(...p: string[]): string;
  /** Sends an event to every open window of the app. */
  send(channel: string, x: unknown): void;
  /** Answers a call from the interface. Only our own windows can call. Check every argument: the interface may have been customized. */
  handle(name: string, f: (...a: any[]) => unknown): void;
  settings(): S;
  saveSettings(patch: Partial<S>): void;
  noteUsage(u: Usage): void;
  threads: ThreadStore<T>;
  /** Runs Claude with the reader's preferences. Pass the reader's newest message in a conversation, so Claude can also describe the app or remember a wish. */
  claude(reader?: string): Run;
  /** Remembers a lasting wish in the background and tells the reader what was saved. */
  remember(request: string): void;
  window(): BrowserWindow | null;
  /** Has the interface do something, as if the reader had done it, and gives back what it reports. The interface lists what it can do with usePerform() in shell/kit.js. */
  perform(name: string, args?: object): Promise<any>;
  /** Opens the main window, or brings it forward. */
  open(): void;
}
export interface HostOptions<S extends BaseSettings, T extends BaseThread> {
  /** The folder of the built main file: path.dirname(fileURLToPath(import.meta.url)). */
  dir: string;
  background: string;
  window?: BrowserWindowConstructorOptions;
  defaults(): S;
  /** Copies the valid parts of `incoming` onto `now`. "thinking" is handled already. */
  acceptSettings?(now: S, incoming: any): void;
  /** Extra read-only facts returned with the settings, such as which keys are saved. */
  extraSettings?(): object;
  /** What the list of past conversations needs besides id, title and when. */
  summary?(t: T): object;
  /** For apps in which Claude answers the reader. `about` describes the app, and `instructions` lists the built-in instructions the reader can look at. */
  personal?: { about: string; instructions(): { title: string; when: string; system: string; chat: boolean }[] };
  /** The size of the window while the interface shows its setup. It grows to the normal size when the interface calls room(false). */
  small?: { width: number; height: number; /** Whether the app opens small. */ first(settings: S): boolean };
  /** Runs once, before the first window opens. Register calls here. */
  setup(host: Host<S, T>): void | Promise<void>;
  /** The main window is about to open. */
  opened?(): void;
  /** The main window was closed. Running answers are stopped already, unless keepRunning is set. */
  closed?(): void;
  /** Keep working after the window closes, for apps that live in the menu bar. */
  keepRunning?: boolean;
  /** Lives in the menu bar or beside the clock. It has a Dock icon only while its window is open, and no window opens when the computer starts it. Set LSUIElement in builder.json as well. */
  menuBar?: boolean;
  /** Browser permissions the interface may use, such as "media" for the microphone. None by default. */
  permissions?: string[];
}

export const goodText = (s: unknown, max = 4000) => String(s ?? "").trim().slice(0, max);

/** API keys, encrypted by the operating system. `env` names are used only while developing. */
export class SecretStore<K extends string> {
  private readonly file: JsonFile<Partial<Record<K, string>>>;
  private readonly env: Record<K, string>;
  constructor(file: string, env: Record<K, string>) { this.file = new JsonFile(file, () => ({})); this.env = env; }
  all(): Partial<Record<K, string>> {
    const saved = this.file.read(), out: Partial<Record<K, string>> = {};
    for (const n of Object.keys(this.env) as K[]) {
      const dev = app.isPackaged ? undefined : process.env[this.env[n]];
      if (dev) { out[n] = dev; continue; }
      try { if (saved[n]) out[n] = safeStorage.decryptString(Buffer.from(saved[n], "base64")); } catch { /* saved on another computer */ }
    }
    return out;
  }
  /** Empty values leave the saved key alone. */
  save(values: Partial<Record<K, string>>) {
    if (!safeStorage.isEncryptionAvailable()) throw new Error("This computer can't store keys securely, so they weren't saved.");
    const saved = this.file.read();
    for (const n of Object.keys(this.env) as K[]) if (values[n]) saved[n] = safeStorage.encryptString(values[n]!).toString("base64");
    this.file.write(saved);
  }
  remove(n: K) { const saved = this.file.read(); delete saved[n]; this.file.write(saved); }
}

/** Starts an app of the suite: window, settings, Claude status, saved conversations and Customize. Call once from the main file. */
export function startApp<S extends BaseSettings, T extends BaseThread = BaseThread>(o: HostOptions<S, T>): void {
  if (process.env.SUITE_DATA_DIR) app.setPath("userData", process.env.SUITE_DATA_DIR);
  // Automated tests set SUITE_QUIET so their windows never appear over the user's work.
  const quiet = !app.isPackaged && !!process.env.SUITE_QUIET || process.env.SUITE_QUIET === "force";
  // Windows stops drawing a window that nobody can see, and then a test can't take its picture.
  if (quiet && process.platform === "win32") app.commandLine.appendSwitch("disable-features", "CalculateNativeWinOcclusion");
  if (quiet && process.platform === "darwin") app.setActivationPolicy("accessory");
  registerScheme();
  // The usual menu bar of a Windows program has nothing in it that these apps need. Shortcuts for copying and the like work without it.
  if (process.platform !== "darwin") Menu.setApplicationMenu(null);
  nativeTheme.themeSource = "dark";
  if (!app.requestSingleInstanceLock()) { app.quit(); return; }

  // In the packaged app the interface sits beside the archive as ordinary files, so Customize can copy it.
  const originalUi = path.join(o.dir, "ui").replace(/app\.asar(?=[\\/])/, "app.asar.unpacked");
  const data = (...p: string[]) => path.join(app.getPath("userData"), ...p);
  const webPreferences = { preload: path.join(o.dir, "preload.cjs"), contextIsolation: true, sandbox: true, nodeIntegration: false, ...(quiet ? { backgroundThrottling: false } : {}) };
  let win: BrowserWindow | null = null, previewWin: BrowserWindow | null = null, usage: Usage | null = null;
  let settingsFile: JsonFile<Partial<S>>, customizer: Customizer;
  let making: AbortController | null = null, draft: { id: string; request: string } | null = null, probing: string | null = null;

  const send = (channel: string, x: unknown) => { for (const w of [win, previewWin]) if (w && !w.isDestroyed()) w.webContents.send(channel, x); };
  const performing = new Map<number, { ok(x: unknown): void; no(e: Error): void }>(); let performed = 0, listening = false;
  const perform: Host<S, T>["perform"] = (name, args = {}) => new Promise((ok, no) => {
    if (!win || win.isDestroyed()) return no(new Error("The app's window is closed, so nothing can be shown."));
    // An interface changed with Customize before the chat could operate the app doesn't listen, and Claude shouldn't have to wait for it.
    if (!listening) setTimeout(() => { if (!listening) performing.get(id)?.no(new Error("This window's interface was changed with Customize and can't be operated from the chat. Answer in words, and say that the original interface in Customize can do it.")); }, 4000);
    const id = ++performed, timer = setTimeout(() => done(() => no(new Error("The window didn't respond in time."))), 45_000), done = (f: () => void) => { clearTimeout(timer); performing.delete(id); f(); };
    performing.set(id, { ok: (x) => done(() => ok(x)), no: (e) => done(() => no(e)) });
    win.webContents.send("perform", { id, name, args });
  });
  const settings = (): S => ({ ...o.defaults(), ...settingsFile.read() });
  const handle: Host<S, T>["handle"] = (name, f) => {
    ipcMain.handle(name, (e: IpcMainInvokeEvent, ...a: unknown[]) => {
      if (!e.senderFrame?.url.startsWith(`${SCHEME}://`)) throw new Error("Not allowed.");
      return f(...a);
    });
  };
  // ---------- the reader's preferences ----------
  // Each answer is a program of its own, so how many fit depends on the computer's memory.
  const line = new Line(totalmem() > 12e9 ? 6 : 4), preferences = () => goodText(settings().preferences, MAX_PREFERENCES);
  let editing: Promise<unknown> = Promise.resolve();
  /** One edit at a time, each starting from the result of the one before. */
  const edit = (request: string) => {
    const next = editing.catch(() => {}).then(async () => {
      const before = preferences();
      const r = await editPreferences(before, request).catch((e: Error & { kind?: any }) => { throw new Error(e.kind ? plainError(e.kind, e.message, host.threads.resetsAt) : e.message); });
      if (r.changed) { settingsFile.write({ ...settings(), preferences: r.preferences }); }
      return { ...r, before };
    });
    editing = next; return next;
  };
  const remember = (request: string) => void edit(request).then((r) => { if (r.changed) send("preferences", { text: r.preferences, before: r.before, note: r.note || "Your preference is saved." }); }, (e: Error) => send("preferences", { note: `Your preference wasn't saved. ${e.message}`, failed: true }));
  const claude = (reader?: string) => personalRun({ preferences, about: o.personal?.about ?? "", remember, line }, reader);
  const noteUsage = (u: Usage) => { usage = u; send("usage", u); };

  /** Opens a draft out of sight and collects anything that goes wrong. */
  async function probe(id: string): Promise<string[]> {
    probing = id;
    const w = new BrowserWindow({ show: false, width: 1280, height: 820, webPreferences }), problems: string[] = [];
    lockNavigation(w.webContents);
    w.webContents.on("console-message", (e) => { if (e.level === "error") problems.push(`${e.message} (${e.sourceId}:${e.lineNumber})`); });
    try {
      const ready = new Promise<boolean>((r) => { const t = setTimeout(() => r(false), 12_000); w.webContents.ipc.once("ui-ready", () => { clearTimeout(t); r(true); }); });
      await w.loadURL(`${SCHEME}://preview/`).catch((e: Error) => problems.push(e.message));
      if (!(await ready)) problems.push("The app never finished starting (suite.ready() was not called).");
      else await new Promise((r) => setTimeout(r, 1500));
      return problems;
    } finally { w.destroy(); probing = null; }
  }
  function closePreview() { if (previewWin && !previewWin.isDestroyed()) previewWin.destroy(); previewWin = null; }

  const FULL = { width: 1440, height: 900, minWidth: 880, minHeight: 600 };
  let isSmall = false, roomy: Electron.Rectangle | null = null;
  /** Changes between the setup's window and the normal one, around the same middle and never past the edge of the screen. */
  function room(small: boolean) {
    if (!o.small || !win || win.isDestroyed() || small === isSmall) return;
    if (small && (win.isFullScreen() || win.isMaximized())) return;
    const now = win.getBounds(), area = screen.getDisplayMatching(now).workArea;
    if (small) roomy = now;
    const want = small ? o.small : roomy ?? FULL, width = Math.min(want.width, area.width), height = Math.min(want.height, area.height), fit = (x: number, from: number, size: number, all: number) => Math.round(Math.max(from, Math.min(x, from + all - size)));
    isSmall = small;
    if (small) win.setMinimumSize(Math.min(560, width), Math.min(520, height));
    win.setBounds({ x: fit(now.x + (now.width - width) / 2, area.x, width, area.width), y: fit(now.y + (now.height - height) / 2, area.y, height, area.height), width, height }, !quiet);
    if (!small) win.setMinimumSize(Math.min(FULL.minWidth, width), Math.min(FULL.minHeight, height));
  }

  function open() {
    o.opened?.();
    if (o.menuBar && !quiet) { void app.dock?.show(); setTimeout(() => app.focus({ steal: true }), 100); }
    if (win) { if (win.isMinimized()) win.restore(); if (!quiet) { win.show(); win.focus(); } return; }
    isSmall = !!o.small?.first(settings()); roomy = null;
    win = new BrowserWindow({ ...FULL, ...(isSmall ? { width: o.small!.width, height: o.small!.height, minWidth: 560, minHeight: 520 } : {}), title: app.name, backgroundColor: o.background, titleBarStyle: process.platform === "darwin" ? "hiddenInset" : "hidden", ...(process.platform === "darwin" ? {} : { titleBarOverlay: { color: o.background, symbolColor: "#ffffff", height: 50 } }), trafficLightPosition: { x: 16, y: 17 }, ...o.window, ...(quiet ? { show: false } : {}), webPreferences });
    lockNavigation(win.webContents);
    // If a kept change ever stops the app from starting, go back to the original rather than showing a blank window.
    win.webContents.on("did-start-loading", () => { listening = false; });
    let started = false; win.webContents.ipc.on("ui-ready", () => { started = true; });
    setTimeout(() => { if (!started && win && customizer.list().active) { customizer.use(null); win.reload(); } }, 15_000);
    win.on("closed", () => { win = null; for (const p of [...performing.values()]) p.no(new Error("The window was closed.")); if (!o.keepRunning) host.threads.stopAll(); host.threads.flush(); making?.abort(); closePreview(); if (o.menuBar && !quiet) app.dock?.hide(); o.closed?.(); });
    void win.loadURL(`${SCHEME}://app/`);
  }

  function wire() {
    const { threads } = host;
    handle("threads", () => threads.list().map((t) => ({ id: t.id, title: t.title, when: t.when, busy: t.busy, ...o.summary?.(t) })));
    handle("thread", (id) => { const t = threads.find(id); return t ? threads.view(t) : null; });
    handle("delete-thread", (id) => threads.remove(id));
    handle("stop", (id) => threads.stop(id));
    handle("settings", () => ({ ...settings(), ...o.extraSettings?.(), personal: !!o.personal, usage, version: app.getVersion() }));
    handle("save-settings", (s: any) => {
      const now = settings();
      if (["low", "medium", "high"].includes(s?.thinking)) now.thinking = s.thinking;
      if (o.personal && typeof s?.preferences === "string") now.preferences = goodText(s.preferences, MAX_PREFERENCES);
      if (s && typeof s === "object") o.acceptSettings?.(now, s);
      settingsFile.write(now);
    });
    handle("performed", (id, ok, x) => { if (id === 0) { listening = true; return; } const p = performing.get(id); if (ok) p?.ok(x); else p?.no(new Error(String(x ?? "That didn't work.").slice(0, 500))); });
    handle("room", (small) => room(small === true));
    handle("claude", async () => { const s = await claudeStatus(); return { state: s.state, ...("plan" in s ? { plan: s.plan, usesPlan: s.usesPlan } : {}) }; });

    handle("connect-claude", async () => {
      const { name, text } = connectScript(), file = data(name);
      mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, text, { mode: 0o700 });
      if (quiet) return; // a test reads the file instead
      const wrong = await shell.openPath(file); if (wrong) throw new Error(`The sign-in window couldn't be opened. ${wrong}`);
    });

    handle("edit-preferences", (request) => { const text = goodText(request, 2000); if (!o.personal) throw new Error("This app has no preferences."); if (!text) throw new Error("Say what should change first."); return edit(text); });
    handle("instructions", () => (o.personal?.instructions() ?? []).map((x) => ({ title: x.title, when: x.when, text: compose(x.system, preferences(), x.chat) })));

    handle("cz-list", () => ({ ...customizer.list(), draft: draft?.id ?? null }));
    handle("cz-make", (request) => {
      const text = goodText(request); if (!text) throw new Error("Describe the change first."); if (making) throw new Error("A change is already being made.");
      if (draft) { closePreview(); customizer.discard(draft.id); draft = null; }
      const stop = (making = new AbortController());
      void (async () => {
        try { for await (const e of customizer.make(text, probe, stop.signal)) { if (e.type === "ready") draft = { id: e.draft, request: text }; send("cz-event", e); } }
        catch (err) { send("cz-event", { type: "failed", message: (err as Error).message }); }
        finally { making = null; }
      })();
    });
    handle("cz-stop", () => making?.abort());
    handle("cz-preview", () => {
      if (!draft) return; closePreview();
      previewWin = new BrowserWindow({ width: 1280, height: 820, title: "Trying your change", backgroundColor: o.background, show: !quiet, webPreferences });
      lockNavigation(previewWin.webContents); previewWin.on("closed", () => { previewWin = null; });
      void previewWin.loadURL(`${SCHEME}://preview/`);
    });
    handle("cz-keep", () => { if (!draft) return; customizer.keep(draft.id, draft.request); draft = null; closePreview(); setTimeout(() => win?.reload(), 50); });
    handle("cz-discard", () => { if (!draft) return; closePreview(); customizer.discard(draft.id); draft = null; });
    handle("cz-use", (id) => { customizer.use(typeof id === "string" ? id : null); setTimeout(() => win?.reload(), 50); });
  }

  let host: Host<S, T>;
  void app.whenReady().then(async () => {
    const allowed = (p: string) => p === "clipboard-sanitized-write" || !!o.permissions?.includes(p);
    session.defaultSession.setPermissionRequestHandler((_w, p, done) => done(allowed(p)));
    session.defaultSession.setPermissionCheckHandler((_w, p) => allowed(p));
    settingsFile = new JsonFile<Partial<S>>(data("settings.json"), () => ({}));
    customizer = new Customizer(data("custom"), originalUi, app.getVersion()); customizer.sweep();
    host = { data, send, handle, settings, saveSettings: (p) => settingsFile.write({ ...settings(), ...p }), noteUsage, claude, remember, threads: new ThreadStore<T>(data("threads.json"), send, noteUsage), window: () => win, open, perform };
    serveUi((h) => (h === "app" ? customizer.activeFolder() : h === "preview" ? customizer.draftFolder(probing ?? draft?.id ?? "") : null));
    wire(); await o.setup(host); if (!o.menuBar || !startedQuietly()) open();
    app.on("activate", open);
  }).catch((e) => { console.error(e); app.exit(1); });
  app.on("will-quit", () => { try { host?.threads.flush(); } catch (e) { console.error(e); } });
  app.on("second-instance", (_e, argv) => { if (host && !asksQuiet(argv)) open(); });
  app.on("window-all-closed", () => { if (process.platform !== "darwin" && !o.keepRunning) app.quit(); });
}
