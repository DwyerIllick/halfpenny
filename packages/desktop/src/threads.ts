import { plainError, runClaude, type RunEvent, type RunOptions, type Usage } from "@suite/engine";
import { JsonFile } from "./files.ts";

export interface QuestionItem { type: "question"; text: string }
export interface AnswerItem { type: "answer"; phase: string; text: string; status: "working" | "done" | "stopped" | "error"; activity: string[]; error?: string; /** When work on it began. */ since?: number }
export type BaseItem = QuestionItem | AnswerItem;
export interface BaseThread { id: string; title: string; when: number; busy: boolean; /** The reader pressed Stop, and the work is winding down. */ stopping?: boolean; items: BaseItem[] }

export const newAnswer = (phase: string): AnswerItem => ({ type: "answer", phase, text: "", status: "working", activity: [], since: Date.now() });
export const titleFrom = (s: string, max = 60) => { const t = s.replace(/\s+/g, " ").trim(); return t.length > max ? `${t.slice(0, max - 3)}…` : t; };
const site = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return "a page"; } };

/** A remark before a step is shorter than this. */
const PASSAGE = 220;

/** Saved conversations. Each one is stored whole, and the interface is sent the whole thread whenever it changes. */
export class ThreadStore<T extends BaseThread> {
  private readonly file: JsonFile<T[]>;
  private readonly send: (channel: string, x: unknown) => void;
  private readonly noteUsage: (u: Usage) => void;
  private threads: T[];
  private readonly running = new Map<string, AbortController>();
  private readonly pending = new Map<string, NodeJS.Timeout>();
  private saving: NodeJS.Timeout | null = null;
  /** What the interface gets of a thread. An app can leave out large parts that are never shown. */
  view: (t: T) => unknown = (t) => t;
  /** When the plan limit resets, in unix seconds, as last reported by Claude Code. */
  resetsAt: number | null = null;
  constructor(file: string, send: (channel: string, x: unknown) => void, noteUsage: (u: Usage) => void) {
    this.file = new JsonFile<T[]>(file, () => []); this.send = send; this.noteUsage = (u) => { this.resetsAt = u.resetsAt ?? this.resetsAt; noteUsage(u); };
    const saved: unknown = this.file.read();
    this.threads = (Array.isArray(saved) ? saved : []).filter((t: any): t is T => typeof t?.id === "string" && Array.isArray(t.items));
    for (const t of this.threads) if (t.busy) { t.busy = false; delete t.stopping; this.settle(t); } // the app closed while it was answering
  }
  private settle(t: T) { for (const i of t.items) if (i.type === "answer" && i.status === "working") i.status = "stopped"; }
  list(): readonly T[] { return this.threads; }
  find(id: unknown): T | undefined { return this.threads.find((t) => t.id === id); }
  /** Saves soon. Several answers finishing together cause one write, and a long history doesn't hold up the window. */
  save(wait = 300) {
    // A full disk must not bring the app down. The conversation stays in memory, and saving is tried again.
    this.saving ??= setTimeout(() => { try { this.flush(); } catch (e) { console.error(e); this.save(20_000); } }, wait);
  }
  /** Saves now, for when the app is about to close. */
  flush() { if (!this.saving) return; clearTimeout(this.saving); this.saving = null; this.file.write(this.threads); }
  get busy() { return this.running.size; }
  remove(id: unknown) { this.stop(id); this.threads = this.threads.filter((t) => t.id !== id); this.save(); }
  stop(id: unknown) { const c = this.running.get(id as string), t = this.find(id); if (!c) return; if (t) { t.stopping = true; this.push(t, true); } c.abort(); }
  stopAll() { for (const c of this.running.values()) c.abort(); }

  /** Marks a thread as working, adding it to the list if it is new. Pair with finish(). Throws if it is already working. */
  begin(t: T): AbortSignal {
    if (this.running.has(t.id)) throw new Error("Wait for the current answer to finish, or stop it first.");
    if (!this.threads.includes(t)) this.threads.unshift(t);
    const c = new AbortController(); this.running.set(t.id, c); t.busy = true; this.save();
    return c.signal;
  }
  /** Tells the interface. Text arrives many times a second, so updates are limited to about 12 a second. */
  push(t: T, now = false) {
    if (now) { clearTimeout(this.pending.get(t.id)); this.pending.delete(t.id); this.send("thread", this.view(t)); }
    else if (!this.pending.has(t.id)) this.pending.set(t.id, setTimeout(() => { this.pending.delete(t.id); this.send("thread", this.view(t)); }, 100));
  }
  finish(t: T) {
    this.settle(t); t.busy = false; delete t.stopping; this.running.delete(t.id);
    if (this.threads.includes(t)) { this.save(); this.push(t, true); }
  }
  /** Runs Claude and writes what it says into `a`. Text before a search is dropped, because it is only "let me look". */
  async stream(t: T, a: AnswerItem, o: RunOptions, run: (o: RunOptions) => AsyncIterable<RunEvent> = runClaude): Promise<void> {
    // Words before Claude does something in the app are usually "let me open that", but a longer passage is part of the answer.
    let earlier = "", kept = "";
    for await (const e of run(o)) {
      if (e.type === "waiting") a.activity.push("Waiting for other answers to finish");
      else if (e.type === "text") a.text += e.text;
      else if (e.type === "search") { a.text = kept; a.activity.push(`Searching for “${e.query}”`); }
      else if (e.type === "read") { a.text = kept; a.activity.push(`Reading ${site(e.url)}`); }
      else if (e.type === "action") { const fresh = a.text.slice(kept.length); if (fresh.trim()) earlier = fresh; if (fresh.trim().length > PASSAGE) kept = `${a.text.trimEnd()}\n\n`; a.text = kept; if (e.text) a.activity.push(e.text); }
      else if (e.type === "usage") this.noteUsage(e.usage);
      else if (e.type === "done") { a.status = "done"; a.text = a.text.trim() ? a.text.trimEnd() : e.text.trim() ? e.text : earlier; }
      else if (e.type === "error") { a.status = e.kind === "stopped" ? "stopped" : "error"; a.error = plainError(e.kind, e.message, this.resetsAt); }
      this.push(t);
    }
  }
}

export interface Turn { who: "reader" | "you"; text: string }
/** The conversation so far as text for a prompt. Keeps the opening, which holds the facts, and the most recent turns. */
export function transcript(items: BaseItem[], keepFirst = 3, keepLast = 10): string {
  const all = items.filter((x) => x.text).map((x): Turn => ({ who: x.type === "question" ? "reader" : "you", text: x.text }));
  const turns = all.length > keepFirst + keepLast + 1 ? [...all.slice(0, keepFirst), ...all.slice(-keepLast)] : all;
  return turns.map((t) => `<${t.who}>\n${t.text}\n</${t.who}>`).join("\n");
}
