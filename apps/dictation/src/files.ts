// Audio files dropped on the app. They wait in line and are written down one at a time, with the same rules and Claude step as
// a dictation. It knows nothing about windows, so it can be tested alone.
import type { Run } from "./claude.ts";
import { cleanHeard } from "./format.ts";
import type { Helper } from "./helper.ts";
import { compose, inParts } from "./session.ts";
import type { Entry, Settings, Snippet, Word } from "./types.ts";

export interface FileJob { id: string; name: string; state: "waiting" | "listening" | "tidying" | "done" | "failed"; /** How much of this step is finished, from 0 to 1. */ part: number; why?: string }
export interface Converted { path: string; done(): void }
export interface FileDeps {
  helper: Helper; settings(): Settings; words(): Word[]; snippets(): Snippet[]; startRun(): Run; counted(): void; changed(): void;
  /** Why Claude is being left alone for now, or null. */
  resting(): string | null; learn(a: Awaited<ReturnType<Run["ask"]>>): void;
  /** Says what is wrong with a file before any work is done, or null. */
  check(path: string): string | null;
  /** Other ways to open a file that macOS can't read, tried in order. */
  convert: ((path: string, stop: AbortSignal) => Promise<Converted | null>)[];
  /** Returns false when history is off, so the text lives only until the row is dismissed. */
  save(e: Entry): boolean; finished(e: Entry): void;
}
/** Claude gets a long file in sections of about this many words, a few at a time. */
const SECTION = 1200, AT_ONCE = 3;
export const UNREADABLE = "This file's sound couldn't be opened. It may be damaged, protected or in an unusual format. Save it as MP3, M4A or WAV and drop it again.";

export class Files {
  jobs: FileJob[] = []; private readonly d: FileDeps; private readonly paths = new Map<string, string>(); private working = false; private now: { id: string; stop: AbortController } | null = null;
  constructor(d: FileDeps) { this.d = d; }
  get busy() { return this.working; }
  add(files: { name: string; path: string }[]) {
    for (const f of files) {
      const why = f.path ? this.d.check(f.path) : "That app didn't hand over a file. Save it to your desktop first, then drop it here.", id = crypto.randomUUID();
      if (!why) this.paths.set(id, f.path); this.jobs.push({ id, name: f.name, state: why ? "failed" : "waiting", part: 0, ...(why ? { why } : {}) });
    }
    this.d.changed(); void this.next();
  }
  /** From the helper, while it listens. */
  progress(part: number) { const j = this.jobs.find((x) => x.id === this.now?.id); if (j?.state === "listening") { j.part = part; this.d.changed(); } }
  /** Stops a file that is waiting or being written down, or takes a finished one off the list. */
  remove(id: unknown) {
    this.jobs = this.jobs.filter((j) => j.id !== id); this.paths.delete(String(id));
    if (this.now?.id === id) { this.now!.stop.abort(); this.d.helper.tell("stop-listen"); } this.d.changed();
  }
  private async next() {
    if (this.working) return; const job = this.jobs.find((j) => j.state === "waiting"); if (!job) return;
    this.working = true; const stop = new AbortController(), file = this.paths.get(job.id)!; this.now = { id: job.id, stop };
    try { const why = await this.write(job, file, stop.signal); if (why && !stop.signal.aborted) { job.state = "failed"; job.why = why; } }
    catch (e) { console.error(e); job.state = "failed"; job.why = "Something went wrong. Drop the file again."; }
    this.paths.delete(job.id); this.now = null; this.working = false; this.d.changed(); void this.next();
  }
  private async listen(file: string, stop: AbortSignal) {
    const words = this.d.words(), prompt = words.length ? `Glossary: ${words.map((w) => w.word).join(", ").slice(0, 600)}.` : "", go = (path: string) => this.d.helper.call("listen", { path, prompt });
    let r = await go(file);
    for (const convert of this.d.convert) {
      if (r.ok || r.why !== "format" || stop.aborted) break;
      const c = await convert(file, stop).catch(() => null); if (!c) continue;
      try { if (!stop.aborted) r = await go(c.path); } finally { c.done(); }
    }
    return r;
  }
  /** Returns what went wrong, if anything did. */
  private async write(job: FileJob, file: string, stop: AbortSignal): Promise<string | void> {
    const { d } = this, t0 = Date.now(); job.state = "listening"; d.changed();
    const r = await this.listen(file, stop); if (stop.aborted) return;
    if (!r.ok) return r.why === "format" ? UNREADABLE : r.why === "no-model" ? "The speech model isn't loaded. Check it in Settings, then drop the file again." : "The sound couldn't be turned into text. Drop the file again.";
    const heard = (r.parts as { text: string; noSpeech: number }[]).map((p) => cleanHeard(String(p.text ?? ""), Number(p.noSpeech) || 0)).filter(Boolean).join(" ");
    if (!heard) return "No speech was found in this file.";
    job.state = "tidying"; job.part = 0; d.changed();
    const sections = inParts(heard, SECTION), out: Awaited<ReturnType<typeof compose>>[] = []; let begun = 0, ended = 0, rested = "";
    const worker = async () => {
      while (begun < sections.length && !stop.aborted) {
        const i = begun++, s = d.settings(), rest = d.resting(), run = s.cleanup === "claude" && s.tidy && !rest ? d.startRun() : null, quit = () => run?.stop();
        if (rest && s.cleanup === "claude" && s.tidy) rested = rest;
        stop.addEventListener("abort", quit);
        // Nobody is holding a cursor in place, so Claude gets more time than it does for a dictation.
        try { out[i] = await compose(sections[i]!, { name: "", bundle: "", pid: 0, title: "" }, d, run, 4); } finally { stop.removeEventListener("abort", quit); }
        if (stop.aborted) return; if (out[i]!.failed) d.learn(out[i]!.failed!);
        job.part = ++ended / sections.length; d.changed();
      }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, worker)); if (stop.aborted) return;
    const text = out.map((c) => c.text).filter(Boolean).join("\n\n"); if (!text) return "Nothing was left after tidying.";
    const by = out.some((c) => c.by === "claude") ? "claude" : "local", why = out.find((c) => c.by === "local" && c.note)?.note ?? rested, mine = out.filter((c) => c.by === "local").length;
    const note = by === "local" ? why : mine ? `Claude couldn't be used for ${mine} of ${sections.length} sections` : out.some((c) => c.note) ? "Some parts looked different from what was said" : "";
    const e: Entry = { id: job.id, when: Date.now(), what: "file", file: job.name, raw: heard, text, app: "", kind: "other", by, ...(note ? { note } : {}), ...(r.damaged ? { damaged: true } : {}), went: "kept", seconds: Math.round(Number(r.audioMs) / 100) / 10 || 0, tookMs: Date.now() - t0 };
    if (d.save(e)) this.jobs = this.jobs.filter((j) => j !== job); else { job.state = "done"; job.part = 1; }
    d.finished(e);
  }
}
