import { newAnswer, titleFrom, type ThreadStore } from "@suite/desktop";
import { runClaude, type RunEvent, type RunOptions } from "@suite/engine";
import { prompt, turns, type LoadFile } from "./context.ts";
import { plainError } from "./errors.ts";
import { checkLinks, urlsIn, type Pages } from "./links.ts";
import { MarkerFilter } from "./marker.ts";
import { firstSystem, onlySystem, secondSystem, type Level } from "./prompts.ts";
import type { Answer, Attachment, Question, Source, Thread } from "./types.ts";

type Run = (o: RunOptions) => AsyncIterable<RunEvent>;
export interface Deps { threads: ThreadStore<Thread>; level(): Level; load: LoadFile; /** Runs Claude. Gets the reader's newest message for first answers only. */ claude?(reader?: string): Run }
const TIME: Record<Level, number> = { low: 180_000, medium: 300_000, high: 480_000 };
/** Remarks between searches are shorter than this. Waiting for more keeps them from flashing on screen. */
const REMARK = 220;

/** First answers: takes out the marker. */
async function* withoutMarker(src: AsyncIterable<RunEvent>, m: MarkerFilter): AsyncGenerator<RunEvent> {
  for await (const e of src) {
    if (e.type === "text") { const text = m.push(e.text); if (text) yield { ...e, text }; }
    else if (e.type === "done" || e.type === "error") {
      const text = m.end(); if (text) yield { type: "text", text };
      if (e.type === "done") { const f = new MarkerFilter(), all = f.push(e.text) + f.end(); m.look ??= f.look; yield { ...e, text: all }; } else yield e;
    } else yield e;
  }
}
/** Second answers: notes which pages came up, and holds back short remarks made between searches. */
async function* noting(src: AsyncIterable<RunEvent>, p: Pages): AsyncGenerator<RunEvent> {
  let held = "", open = false;
  for await (const e of src) {
    if (e.type === "text") { held += e.text; if (open || held.length > REMARK) { open = true; yield { type: "text", text: held }; held = ""; } continue; }
    if (e.type === "search" || e.type === "read") { held = ""; open = false; if (e.type === "read") p.opened.push(e.url); }
    else if (e.type === "sources") p.found.push(...e.urls);
    else if ((e.type === "done" || e.type === "error") && held) { yield { type: "text", text: held }; held = ""; }
    yield e;
  }
}

/** Conversations in which each question gets a quick first answer and, when it helps, a researched second one below it. */
export class Chats {
  private readonly d: Deps;
  private readonly claude: (reader?: string) => Run;
  private resetsAt: number | null = null;
  constructor(d: Deps) { this.d = d; this.claude = d.claude ?? (() => runClaude); }

  private must(id: unknown): Thread { const t = this.d.threads.find(id); if (!t) throw new Error("That chat no longer exists."); return t; }
  /** Starts work in the background and returns the thread as it is now. */
  private start(t: Thread, change: () => void, work: (signal: AbortSignal) => Promise<void>): Thread {
    const signal = this.d.threads.begin(t);
    change(); this.d.threads.save(); this.d.threads.push(t, true);
    void work(signal).catch((e) => {
      console.error(e);
      for (const i of t.items) if (i.type === "answer" && i.status === "working") Object.assign(i, { status: "error", error: plainError("failed", ""), errorKind: "failed" });
    }).finally(() => this.d.threads.finish(t));
    return t;
  }

  ask(id: string | null, text: string, research: boolean, files: Attachment[] = []): Thread {
    const t: Thread = id ? this.must(id) : { id: crypto.randomUUID(), title: titleFrom(text), when: Date.now(), busy: false, items: [] };
    const q: Question = { type: "question", text, research, when: Date.now(), ...(files.length ? { files } : {}) };
    return this.start(t, () => { t.when = q.when; t.items.push(q); }, (s) => this.answer(t, q, s));
  }
  /** Asks the last question again, with new words or the same ones. Its old answers are replaced. */
  resend(id: string, text: string): Thread {
    const t = this.must(id), at = t.items.findLastIndex((i) => i.type === "question"), old = t.items[at] as Question | undefined;
    if (!old) throw new Error("There is no question to send again.");
    const q: Question = { ...old, text, when: Date.now() };
    return this.start(t, () => { if (at === 0 && t.title === titleFrom(old.text)) t.title = titleFrom(text); t.when = q.when; t.items.splice(at, t.items.length - at, q); }, (s) => this.answer(t, q, s));
  }
  /** Writes the second answer for the question that asked at `when`, or writes it again. */
  deepen(id: string, when: number): Thread {
    const t = this.must(id), turn = turns(t.items).find((x) => x.question.when === when), first = turn?.answers.find((a) => a.phase === "first");
    if (!turn || first?.status !== "done") throw new Error("There is no finished first answer to build on.");
    return this.start(t, () => { t.items = t.items.filter((i) => !(turn.answers.includes(i as Answer) && (i as Answer).phase === "second")); }, (s) => this.second(t, turn.question, first, s));
  }
  rename(id: string, title: string) { const t = this.must(id); t.title = titleFrom(title, 100); this.d.threads.save(); this.d.threads.push(t); }
  /** Chats that contain every word of the search, in the title or anywhere in the text. */
  find(query: string): { id: string; snippet: string }[] {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean); if (!words.length) return [];
    return this.d.threads.list().flatMap((t) => {
      const title = t.title.toLowerCase(), body = t.items.map((i) => i.text).join("\n").replace(/\]\([^)\s]*\)/g, "]").replace(/[*_#`\[\]|]/g, "").replace(/\s+/g, " "), low = body.toLowerCase();
      if (!words.every((w) => title.includes(w) || low.includes(w))) return [];
      const w = words.find((x) => !title.includes(x)), k = w ? low.indexOf(w) : -1;
      return [{ id: t.id, snippet: k < 0 ? "" : `${k > 24 ? "…" : ""}${body.slice(Math.max(0, k - 24), k + 70).trim()}` }];
    });
  }

  private add(t: Thread, phase: Answer["phase"], after: Question | Answer): Answer {
    const a = newAnswer(phase) as Answer; t.items.splice(t.items.indexOf(after) + 1, 0, a); this.d.threads.push(t, true);
    return a;
  }
  private async stream(t: Thread, a: Answer, o: RunOptions, wrap: (s: AsyncIterable<RunEvent>) => AsyncIterable<RunEvent>, reader?: string) {
    const { threads } = this.d, run = this.claude(reader), note = (at: number | null) => { this.resetsAt = at; }, resetsAt = () => this.resetsAt;
    async function* plain(x: RunOptions): AsyncGenerator<RunEvent> {
      for await (const e of wrap(run(x))) {
        if (e.type === "usage") note(e.usage.resetsAt);
        if (e.type === "error") { a.errorKind = e.kind; yield { ...e, message: e.kind === "stopped" ? e.message : plainError(e.kind, e.message, resetsAt()) }; } else yield e;
      }
    }
    await threads.stream(t, a, o, plain);
    if (a.status === "done" && !a.text.trim()) Object.assign(a, { status: "error", errorKind: "failed", error: "Claude finished without writing an answer. Try again." });
  }
  private async answer(t: Thread, q: Question, signal: AbortSignal) {
    const a = this.add(t, "first", q), m = new MarkerFilter(), before = t.items.slice(0, t.items.indexOf(q));
    await this.stream(t, a, { system: q.research ? firstSystem() : onlySystem(), prompt: prompt(before, q, this.d.load), model: "sonnet", effort: "low", timeoutMs: 90_000, signal }, (s) => withoutMarker(s, m), q.text);
    if (a.status !== "done") return;
    // Without a marker nothing was decided, and looking is the safer choice.
    if (!q.research) a.skipped = "off"; else if (m.look === false) a.skipped = "simple";
    this.d.threads.save();
    if (!a.skipped && !signal.aborted) await this.second(t, q, a, signal);
  }
  private async second(t: Thread, q: Question, first: Answer, signal: AbortSignal) {
    const a = this.add(t, "second", first), level = this.d.level(), before = t.items.slice(0, t.items.indexOf(q));
    const earlier = before.flatMap((i): Source[] => (i.type === "answer" ? i.sources ?? [] : [])), pages: Pages = { opened: [], found: [], earlier, given: urlsIn(q.text) };
    await this.stream(t, a, { system: secondSystem(level), prompt: prompt(before, q, this.d.load, first.text), model: "sonnet", effort: level, web: true, timeoutMs: TIME[level], signal }, (s) => noting(s, pages));
    Object.assign(a, checkLinks(a.text, pages));
  }
}
