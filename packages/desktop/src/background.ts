// For apps that mostly work out of sight, such as Keep Awake and Dictation: opening at login without a window, and a Dock icon only while a window is open.
import { app } from "electron";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

const MAC = process.platform === "darwin", WIN = process.platform === "win32";
/** Said to the app when it is started by the computer rather than by a person. The second name is what earlier versions used. */
export const QUIETLY = "--background", asksQuiet = (argv: readonly string[]) => argv.includes(QUIETLY) || argv.includes("--at-login");
/** Nobody opened the app by hand, so no window should appear. */
export function startedQuietly(): boolean {
  if (asksQuiet(process.argv)) return true;
  try { return MAC && app.getLoginItemSettings().wasOpenedAtLogin; } catch { return false; }
}
/** A Mac runs a newly downloaded app from a hidden place until it is moved to Applications, and that place is gone the next time. */
export const misplaced = (exe = app.getPath("exe")) => MAC && /^\/Volumes\/|\/AppTranslocation\//.test(exe);

const xml = (s: string) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);
/** What macOS reads at login. It passes QUIETLY along, so the app never has to guess why it was started. */
export const agentText = (label: string, bundle: string, exe: string) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>${xml(label)}</string>
<key>AssociatedBundleIdentifiers</key><string>${xml(bundle)}</string>
<key>ProgramArguments</key><array><string>${xml(exe)}</string><string>${QUIETLY}</string></array>
<key>RunAtLoad</key><true/>
<key>LimitLoadToSessionType</key><string>Aqua</string>
<key>ProcessType</key><string>Interactive</string>
</dict></plist>
`;
/** Turns opening at login on or off. It takes effect at the next login. Returns false when the app isn't in a lasting place yet. */
export function openAtLogin(on: boolean, bundle: string, folder = path.join(homedir(), "Library", "LaunchAgents"), exe = app.getPath("exe")): boolean {
  if (WIN) { const args = ["--at-login"]; if (app.getLoginItemSettings({ args }).openAtLogin !== on) app.setLoginItemSettings({ openAtLogin: on, args }); return true; }
  if (!MAC) return false;
  const label = `${bundle}.login`, file = path.join(folder, `${label}.plist`);
  if (!on) { rmSync(file, { force: true }); return true; }
  if (misplaced(exe)) return false;
  const text = agentText(label, bundle, exe);
  if (!existsSync(file) || readFileSync(file, "utf8") !== text) { mkdirSync(folder, { recursive: true }); writeFileSync(file, text, { mode: 0o644 }); }
  return true;
}
/** Earlier versions asked macOS itself to open them at login, which could bring up a window. */
export function dropOldLoginItem() { try { if (MAC && app.getLoginItemSettings().openAtLogin) app.setLoginItemSettings({ openAtLogin: false }); } catch { /* there was none */ } }
