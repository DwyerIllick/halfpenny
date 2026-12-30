import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import path from "node:path";
import { runClaude, type RunEvent, type RunOptions } from "@suite/engine";
import { JsonFile } from "./files.ts";

export interface Version { id: string; request: string; when: number; appVersion: string }
interface State { active: string | null; versions: Version[] }
export type CustomizeEvent =
  | { type: "progress"; label: string }
  | { type: "ready"; draft: string; summary: string }
  | { type: "failed"; message: string };

const SYSTEM = `You change the interface of a small desktop app for its owner, who described what they want in plain words. The app's interface is the folder you are in. Read CUSTOMIZE.md first; it explains the files and the calls you may use.

Rules:
- Do what was asked and leave everything else alone. Keep the existing visual style unless the request is about style.
- There is no build step. Write plain JavaScript modules and CSS that run as they are. No new packages and no web addresses, because the interface can't reach the internet.
- Keep Settings and Customize reachable. The owner needs them to undo your change.
- You can't run the app. Re-read each file you changed and check names, imports and brackets.
- If part of the request isn't possible from the interface, do the possible part and say what you left out.

Finish with one to three plain sentences, addressed to the owner, saying what changed and where to find it.`;

/** Keeps the original interface untouched. Every accepted change is a separate full copy, so any of them can be undone. */
export class Customizer {
  private readonly state: JsonFile<State>;
  private readonly dir: string;
  private readonly original: string;
  private readonly appVersion: string;
  constructor(dir: string, original: string, appVersion: string) {
    this.dir = dir; this.original = original; this.appVersion = appVersion;
    this.state = new JsonFile(path.join(dir, "versions.json"), () => ({ active: null, versions: [] }));
  }
  private folder(id: string) { return path.join(this.dir, id); }
  activeFolder(): string {
    const { active } = this.state.read();
    return active && existsSync(path.join(this.folder(active), "index.html")) ? this.folder(active) : this.original;
  }
  draftFolder(id: string): string | null { return /^v\d+$/.test(id) && existsSync(this.folder(id)) ? this.folder(id) : null; }
  list() { return this.state.read(); }

  /** `probe` opens the draft in a hidden window and returns its error messages, or an empty list if it starts properly. */
  async *make(request: string, probe: (draft: string) => Promise<string[]>, signal: AbortSignal, run: (o: RunOptions) => AsyncIterable<RunEvent> = runClaude): AsyncGenerator<CustomizeEvent> {
    const id = `v${Date.now()}`, folder = this.folder(id);
    mkdirSync(this.dir, { recursive: true });
    cpSync(this.activeFolder(), folder, { recursive: true });
    let prompt = `<request>\n${request}\n</request>`, summary = "";
    for (let round = 0; round < 3; round++) {
      let failed: string | null = null;
      for await (const e of run({ prompt, system: SYSTEM, editFolder: folder, model: "sonnet", effort: "medium", timeoutMs: 600_000, signal })) {
        if (e.type === "edit") yield { type: "progress", label: `Changing ${e.file}` };
        else if (e.type === "done") summary = round ? summary : e.text;
        else if (e.type === "error") failed = e.message;
      }
      if (failed) { this.discard(id); yield { type: "failed", message: failed }; return; }
      yield { type: "progress", label: "Checking that the app still opens" };
      const problems = await probe(id);
      if (!problems.length) { yield { type: "ready", draft: id, summary }; return; }
      yield { type: "progress", label: "Fixing a problem it found" };
      prompt = `<request>\n${request}\n</request>\nYou already made this change, but the app now fails to start with these errors. Fix them.\n<errors>\n${problems.join("\n").slice(0, 4000)}\n</errors>`;
    }
    this.discard(id);
    yield { type: "failed", message: "The change kept the app from opening, so it was thrown away. Your app is as it was. Try describing the change differently or in smaller steps." };
  }
  keep(id: string, request: string) {
    if (!this.draftFolder(id)) throw new Error("That version no longer exists.");
    const s = this.state.read();
    if (!s.versions.some((v) => v.id === id)) s.versions.push({ id, request, when: Date.now(), appVersion: this.appVersion });
    this.state.write({ ...s, active: id });
  }
  discard(id: string) {
    if (this.draftFolder(id) && !this.state.read().versions.some((v) => v.id === id)) rmSync(this.folder(id), { recursive: true, force: true });
  }
  /** null goes back to the original app. Saved versions stay available. */
  use(id: string | null) {
    const s = this.state.read();
    if (id !== null && !s.versions.some((v) => v.id === id)) throw new Error("That version no longer exists.");
    this.state.write({ ...s, active: id });
  }
  /** Drafts left over from a crash. */
  sweep() {
    if (!existsSync(this.dir)) return;
    const kept = new Set(this.state.read().versions.map((v) => v.id));
    for (const n of readdirSync(this.dir)) if (/^v\d+$/.test(n) && !kept.has(n)) rmSync(this.folder(n), { recursive: true, force: true });
  }
}
