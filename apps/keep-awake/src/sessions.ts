// Which Claude Code sessions are working. The helper keeps one small file for each of them, named after the session, with the number of its program inside.
import { mkdirSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs"; import { uptime } from "node:os"; import path from "node:path";
/** A session that shows no sign of life for this long has crashed or been left waiting for an answer. */
export const TOO_OLD = 12 * 60 * 60 * 1000;
/** Whether a program is still running. One that belongs to somebody else answers that we may not ask, which also means that it is there. */
export const alive = (id: number) => { try { process.kill(id, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; } };
/** Sessions from before the computer was last started are over as well, and so are those whose program is gone, for example because its window was closed. */
export function working(dir: string, now = Date.now(), started = now - uptime() * 1000, running = alive): number {
  mkdirSync(dir, { recursive: true, mode: 0o700 }); const oldest = Math.max(now - TOO_OLD, started); let n = 0;
  for (const name of readdirSync(dir)) {
    if (!name.endsWith(".session")) continue; const file = path.join(dir, name);
    try { const id = Number.parseInt(readFileSync(file, "utf8"), 10); if (statSync(file).mtimeMs > oldest && (!(id > 1) || running(id))) n++; else rmSync(file, { force: true }); } catch { /* it just finished */ }
  }
  return n;
}
/** Once Claude Code no longer reports to this app, nobody would say that these have finished. */
export function forget(dir: string) { for (const name of readdirSync(dir)) if (name.endsWith(".session")) rmSync(path.join(dir, name), { force: true }); }
