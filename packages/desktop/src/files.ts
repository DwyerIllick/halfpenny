import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

/** A small JSON file. Writes go to a temporary file first, so a crash can't leave half a file behind. */
export class JsonFile<T> {
  readonly file: string;
  private readonly fallback: () => T;
  constructor(file: string, fallback: () => T) { this.file = file; this.fallback = fallback; }
  read(): T {
    let text: string;
    try { text = readFileSync(this.file, "utf8"); } catch { return this.fallback(); }
    try { const x = JSON.parse(text) as T; if (x !== null || this.fallback() === null) return x; } catch { /* damaged */ }
    // Set aside instead of being overwritten by the next save, so nothing is lost for good.
    try { if (existsSync(this.file)) renameSync(this.file, `${this.file}.damaged-${Date.now()}`); } catch { /* read-only disk */ }
    return this.fallback();
  }
  write(value: T): void {
    mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(value), { mode: 0o600 });
    // On Windows a virus scanner may hold the old file for a moment.
    for (let tries = 0; ; tries++) try { renameSync(tmp, this.file); return; } catch (e) { if (process.platform !== "win32" || tries > 20) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15); }
  }
}
