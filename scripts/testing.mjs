// What the tests need to know about the system they run on.
import { execFileSync } from "node:child_process"; import { existsSync } from "node:fs"; import { homedir, tmpdir, userInfo } from "node:os"; import path from "node:path";
export const WIN = process.platform === "win32", root = path.join(import.meta.dirname, "..");
/** This process's settings, with one spelling of PATH. Windows says Path, and two of them would clash. */
const all = () => { const e = { ...process.env }; let p = ""; for (const k of Object.keys(e)) if (k.toUpperCase() === "PATH") { p = e[k]; delete e[k]; } return { ...e, PATH: p }; };
const SYSTEM = WIN ? path.join(process.env.SystemRoot ?? "C:\\Windows", "System32") : "/usr/bin:/bin:/usr/sbin:/sbin";
/** What an app gets when it is opened from the Dock or the Start menu, without anything a terminal adds. */
export const dockEnv = (x = {}) => (WIN ? { ...all(), PATH: SYSTEM, ...x } : { PATH: SYSTEM, HOME: homedir(), USER: userInfo().username, TMPDIR: tmpdir(), ...x });
export const env = (x = {}) => ({ ...all(), ...x });
/** The packaged app's own program. */
export const packaged = (folder, name) => path.join(root, "apps", folder, "release", ...(WIN ? ["win-unpacked", `${name}.exe`] : ["mac-arm64", `${name}.app`, "Contents", "MacOS", name]));
/** Puts a stand-in for Claude Code first. On Windows it has to be a real program, which scripts/fake-claude/build-windows.mjs makes. */
export const withFake = (folder, base = all()) => {
  const dir = path.resolve(root, folder, ...(WIN ? ["out"] : [])); if (WIN && !existsSync(path.join(dir, "claude.exe"))) throw new Error(`Run scripts/fake-claude/build-windows.mjs first: ${dir}`);
  return { ...base, PATH: [dir, path.dirname(process.execPath), base.PATH].join(path.delimiter) };
};
/** The programs running with these words in their command, as [id, parent, command]. */
export function running(words) {
  const list = WIN ? JSON.parse(execFileSync("powershell.exe", ["-NoProfile", "-Command", "ConvertTo-Json -Compress @(Get-CimInstance Win32_Process | Where-Object CommandLine | Select-Object ProcessId,ParentProcessId,CommandLine)"], { maxBuffer: 3e7 }).toString()).map((x) => [x.ProcessId, x.ParentProcessId, x.CommandLine])
    : execFileSync("ps", ["-axo", "pid=,ppid=,command="], { maxBuffer: 3e7 }).toString().split("\n").map((l) => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(l)).filter(Boolean).map((m) => [Number(m[1]), Number(m[2]), m[3]]);
  return list.filter((x) => x[2].replaceAll("\\", "/").includes(words) && !/powershell/i.test(x[2]));
}
/** Windows doesn't always draw a window that was never shown, so a test there shows it. That computer belongs to the test. */
export const showOnWindows = async (app) => { if (WIN) { await app.firstWindow(); await app.evaluate(({ BrowserWindow }) => { for (const w of BrowserWindow.getAllWindows()) w.showInactive(); }); } };
