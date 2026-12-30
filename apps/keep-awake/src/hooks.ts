// Claude Code can run a small command of your choice when it starts and stops working. These are called hooks, and they live in its
// settings file. This adds ours, and takes out only ours. Everything else in the file stays as it is.
import { copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

export interface Command { type: "command"; command: string; args?: string[]; timeout: number }
type Group = { matcher?: string; hooks?: unknown[] };
/** In each event, whether the session is working afterwards. A tool counts as a sign of life during long work. */
const EVENTS: [event: string, state: "on" | "off", since: string][] = [
  ["UserPromptSubmit", "on", "0"], ["PostToolUse", "on", "0"], ["Stop", "off", "0"], ["SessionEnd", "off", "0"],
  // Claude Code warns about names it doesn't know, so these are added only where they exist: stopping Claude by hand, and an answer that failed.
  ["Interrupt", "off", "2.1.335"], ["StopFailure", "off", "2.1.335"],
];
/** How our own lines are recognized later, wherever the app's data folder is. */
const OURS = /claude-working(\.sh|\.exe)\b/;

export const settingsPath = (env: NodeJS.ProcessEnv = process.env) => path.join(env.CLAUDE_CONFIG_DIR?.trim() || path.join(homedir(), ".claude"), "settings.json");

/** The command Claude Code runs. On Windows it starts the program directly, because the two shells it might use there quote things differently. */
export function command(helper: string, state: "on" | "off", platform = process.platform): Command {
  return platform === "win32" ? { type: "command", command: helper, args: [state], timeout: 10 } : { type: "command", command: `'${helper.replace(/'/g, `'\\''`)}' ${state}`, timeout: 10 };
}
export const atLeast = (version: string, want: string) => { const a = version.split(".").map(Number), b = want.split(".").map(Number); for (let i = 0; i < 3; i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0); return true; };

const isOurs = (h: any) => typeof h?.command === "string" && OURS.test(h.command);
function without(settings: Record<string, any>): Record<string, any> {
  const all = settings.hooks; if (!all || typeof all !== "object" || Array.isArray(all)) return settings;
  const hooks: Record<string, unknown> = {};
  for (const [event, groups] of Object.entries(all)) {
    if (!Array.isArray(groups) || !groups.some((g: Group) => Array.isArray(g?.hooks) && g.hooks.some(isOurs))) { hooks[event] = groups; continue; }
    const left = groups.map((g: Group) => (Array.isArray(g?.hooks) && g.hooks.some(isOurs) ? { ...g, hooks: g.hooks.filter((h) => !isOurs(h)) } : g)).filter((g: Group) => !Array.isArray(g?.hooks) || g.hooks.length);
    if (left.length) hooks[event] = left;
  }
  const out = { ...settings, hooks }; if (!Object.keys(hooks).length) delete (out as any).hooks;
  return out;
}
/** The same settings with our lines added. `version` is Claude Code's, or empty when it isn't known. */
export function withHooks(settings: Record<string, any>, helper: string, version: string, platform = process.platform): Record<string, any> {
  const clean = without(settings), hooks = { ...(clean.hooks ?? {}) };
  for (const [event, state, since] of EVENTS) if (since === "0" || (version && atLeast(version, since))) hooks[event] = [...(Array.isArray(hooks[event]) ? hooks[event] : []), { hooks: [command(helper, state, platform)] }];
  return { ...clean, hooks };
}
export const withoutHooks = without;

export class SettingsFile {
  readonly file: string;
  constructor(file = settingsPath()) { this.file = file; }
  read(): Record<string, any> {
    if (!existsSync(this.file)) return {};
    const text = readFileSync(this.file, "utf8").replace(/^\uFEFF/, ""); if (!text.trim()) return {};
    let x: unknown; try { x = JSON.parse(text); } catch { throw new Error(`Claude Code's settings file has a mistake in it, so it was left alone. The file is ${this.file}`); }
    if (!x || typeof x !== "object" || Array.isArray(x) || ("hooks" in x && (typeof x.hooks !== "object" || !x.hooks || Array.isArray(x.hooks)))) throw new Error(`Claude Code's settings file isn't laid out as expected, so it was left alone. The file is ${this.file}`);
    return x as Record<string, any>;
  }
  /** Keeps a copy of the file as it was before the first change, and never leaves half a file behind. */
  private write(x: Record<string, any>) {
    mkdirSync(path.dirname(this.file), { recursive: true });
    const real = existsSync(this.file) ? realpathSync(this.file) : this.file, mode = existsSync(real) ? statSync(real).mode & 0o777 : 0o600, copy = `${this.file}.before-keep-awake`;
    if (existsSync(real) && !existsSync(copy)) copyFileSync(real, copy);
    const tmp = `${real}.${process.pid}.tmp`; writeFileSync(tmp, `${JSON.stringify(x, null, 2)}\n`, { mode });
    for (let tries = 0; ; tries++) try { renameSync(tmp, real); return; } catch (e) { if (process.platform !== "win32" || tries > 20) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15); }
  }
  add(helper: string, version: string) { const now = this.read(), next = withHooks(now, helper, version); if (JSON.stringify(now) !== JSON.stringify(next)) this.write(next); }
  remove() { const now = this.read(), next = without(now); if (JSON.stringify(now) !== JSON.stringify(next)) this.write(next); }
  /** "off" means the person has switched all of Claude Code's hooks off. */
  state(helper: string): "ok" | "missing" | "off" | "unreadable" {
    let x; try { x = this.read(); } catch { return "unreadable"; }
    if (x.disableAllHooks === true) return "off";
    const has = (event: string) => (Array.isArray(x.hooks?.[event]) ? x.hooks[event] : []).some((g: Group) => Array.isArray(g?.hooks) && g.hooks.some((h: any) => isOurs(h) && h.command.includes(process.platform === "win32" ? helper : helper.replace(/'/g, `'\\''`))));
    return has("UserPromptSubmit") && has("Stop") ? "ok" : "missing";
  }
}
