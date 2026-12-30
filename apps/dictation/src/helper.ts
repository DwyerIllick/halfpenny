import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createInterface } from "node:readline";
export type Json = Record<string, any>;
/** What the rest of the app needs from the helper. Tests use a stand-in. */
export interface Helper { call(cmd: string, x?: Json): Promise<Json>; tell(cmd: string, x?: Json): void }

/** Runs the helper beside the app and restarts it if it ever stops. */
export class HelperProcess implements Helper {
  private child: ChildProcessWithoutNullStreams | null = null; private n = 0; private ended = false; private starts: number[] = [];
  private readonly waiting = new Map<number, (x: Json) => void>();
  private readonly bin: string; private readonly args: string[]; private readonly on: (e: Json) => void;
  constructor(bin: string, args: string[], on: (e: Json) => void) { this.bin = bin; this.args = args; this.on = on; }
  start() {
    const child = (this.child = spawn(this.bin, this.args, { stdio: ["pipe", "pipe", "pipe"], windowsHide: true })); this.starts.push(Date.now());
    child.stdin.on("error", () => {}); child.stderr.resume(); child.on("error", () => {});
    createInterface({ input: child.stdout }).on("line", (l) => {
      let x: Json; try { x = JSON.parse(l); } catch { return; }
      if (x.ev === "reply") { this.waiting.get(x.id)?.(x); this.waiting.delete(x.id); } else this.on(x);
    });
    child.on("close", () => {
      if (this.child !== child) return; this.child = null;
      for (const f of this.waiting.values()) f({ ok: false, why: "stopped" }); this.waiting.clear();
      if (this.ended) return;
      const often = this.starts.filter((t) => Date.now() - t < 60_000).length;
      this.on({ ev: "stopped", often }); if (often < 5) setTimeout(() => !this.ended && this.start(), 400 * often);
    });
  }
  call(cmd: string, x: Json = {}) { return new Promise<Json>((r) => { if (!this.child) return r({ ok: false, why: "stopped" }); const id = ++this.n; this.waiting.set(id, r); this.child.stdin.write(`${JSON.stringify({ ...x, cmd, id })}\n`); }); }
  tell(cmd: string, x: Json = {}) { this.child?.stdin.write(`${JSON.stringify({ ...x, cmd })}\n`); }
  stop() { this.ended = true; const c = this.child; c?.stdin.end(); setTimeout(() => c?.kill(), 1000).unref(); }
}
