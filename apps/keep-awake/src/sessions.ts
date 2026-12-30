// Which Claude Code sessions are working. The helper keeps one empty file for each of them, named after the session.
import { mkdirSync, readdirSync, rmSync, statSync } from "node:fs"; import { uptime } from "node:os"; import path from "node:path";
/** A session that shows no sign of life for this long has crashed or been left waiting for an answer. */
export const TOO_OLD = 12 * 60 * 60 * 1000;
/** Sessions from before the computer was last started are over as well. */
export function working(dir: string, now = Date.now(), started = now - uptime() * 1000): number {
  mkdirSync(dir, { recursive: true, mode: 0o700 }); const oldest = Math.max(now - TOO_OLD, started); let n = 0;
  for (const name of readdirSync(dir)) {
    if (!name.endsWith(".session")) continue; const file = path.join(dir, name);
    try { if (statSync(file).mtimeMs > oldest) n++; else rmSync(file, { force: true }); } catch { /* it just finished */ }
  }
  return n;
}
/** Once Claude Code no longer reports to this app, nobody would say that these have finished. */
export function forget(dir: string) { for (const name of readdirSync(dir)) if (name.endsWith(".session")) rmSync(path.join(dir, name), { force: true }); }
