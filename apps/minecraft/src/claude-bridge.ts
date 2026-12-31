import { runClaude, type RunEvent, type RunOptions, type Usage } from "@suite/engine";
import type { ClaudeUse } from "./types.ts";
import { mayRead, scrub, searchSystem, SEARCHES_AN_HOUR } from "./web.ts";

export interface Question { purpose: string; model: string; effort: string; limitMs: number; system: string; prompt: string; /** Program-read answers go without the user's preferences. */ plain?: boolean; /** Only for a search: see search(). */ web?: boolean }
export interface Refusal { kind: string; message: string; until?: number }
interface Options {
  /** 0 means no limit. */
  hourly(): number;
  /** How hard Claude thinks when planning: the "thinking" setting. */
  thinking(): "low" | "medium" | "high";
  onUsage(u: Usage): void;
  onChange(use: ClaudeUse): void;
  run?: (o: RunOptions) => AsyncIterable<RunEvent>;
  now?: () => number;
}

const HOUR = 3_600_000, MINUTE = 60_000, AT_ONCE = 3, A_MINUTE = 20, LONGEST_WAIT = 80_000;
const refuse = (kind: string, message: string, until?: number): Refusal => ({ kind, message, ...(until ? { until } : {}) });

/**
 * Asks Claude for the companion. The questions carry words from strangers in a game, so Claude gets no tools at all
 * (only a search gets the web, and then nothing about the game),
 * and the owner can limit how many are asked: anyone in the world can make the companion think.
 */
export class ClaudeBridge {
  private readonly o: Options;
  private searched: number[] = [];
  private readonly now: () => number;
  private asked: number[] = [];
  private running = 0;
  private waiting = 0;
  private session = 0;
  private day = { date: "", count: 0 };
  private paused: { until: number; why: string } | null = null;
  constructor(o: Options, today?: { date: string; count: number }) {
    this.o = o; this.now = o.now ?? Date.now;
    if (today) this.day = today;
  }
  private date() { return new Date(this.now()).toLocaleDateString("en-CA"); }
  today() { return this.day; }

  use(): ClaudeUse {
    const now = this.now();
    if (this.paused && this.paused.until <= now) this.paused = null;
    return { session: this.session, today: this.day.date === this.date() ? this.day.count : 0, hour: this.asked.filter((t) => now - t < HOUR).length, hourly: this.o.hourly(), waiting: this.waiting + this.running, pausedUntil: this.paused?.until ?? null, why: this.paused?.why ?? "" };
  }
  newSession() { this.session = 0; this.changed(); }
  resume() { this.paused = null; this.changed(); }
  private changed() { this.o.onChange(this.use()); }

  async ask(q: Question, signal: AbortSignal): Promise<string> {
    const began = this.now();
    this.waiting++;
    try {
      for (;;) {
        if (signal.aborted) throw refuse("stopped", "Stopped.");
        const now = this.now();
        if (this.paused && this.paused.until > now) throw refuse("limit", this.paused.why, this.paused.until);
        this.asked = this.asked.filter((t) => now - t < HOUR);
        if (this.o.hourly() && this.asked.length >= this.o.hourly()) throw refuse("limit", "The hourly limit you set for questions to Claude is reached.", this.asked[0]! + HOUR);
        if (this.running < AT_ONCE && this.asked.filter((t) => now - t < MINUTE).length < A_MINUTE) break;
        if (now - began > LONGEST_WAIT) throw refuse("busy", "Too many questions at once.", now + 20_000);
        await new Promise((r) => setTimeout(r, 250));
      }
    } finally { this.waiting--; }
    this.running++; this.session++;
    this.asked.push(this.now());
    if (this.day.date !== this.date()) this.day = { date: this.date(), count: 0 };
    this.day.count++;
    this.changed();
    const off = new AbortController(), both = AbortSignal.any([signal, off.signal]);
    try {
      const model = q.model === "haiku" ? "haiku" : "sonnet", low = model === "haiku" || q.effort === "low";
      for await (const e of (this.o.run ?? runClaude)({ prompt: q.prompt, system: q.system, model, plain: q.plain, ...(q.web ? { web: "search" as const } : {}), effort: low ? "low" : this.o.thinking(), timeoutMs: Math.min(Math.max(q.limitMs, 10_000), 240_000), signal: both })) {
        // a page can try to send it to the owner's router or another device at home
        if (q.web && e.type === "read" && !mayRead(e.url)) { off.abort(); throw refuse("failed", "The search led to an address on the local network, so it was stopped."); }
        if (e.type === "usage") { this.noteReset(e.usage.resetsAt); this.o.onUsage(e.usage); }
        else if (e.type === "done") return e.text;
        else if (e.type === "error") {
          if (e.kind === "limit") this.pause();
          if (e.kind === "signed-out") { this.paused = { until: this.now() + 5 * MINUTE, why: "Claude Code isn't signed in on this computer." }; throw refuse("signed-out", this.paused.why, this.paused.until); }
          throw refuse(e.kind, e.kind === "limit" && this.paused ? this.paused.why : e.message, this.paused?.until);
        }
      }
      throw refuse("failed", "Claude closed before answering.");
    } finally { this.running--; this.changed(); }
  }

  /** A search is a question of its own, in a run that knows nothing about the game or its people. See web.ts. */
  async search(question: string, version: string, hide: string[], signal: AbortSignal): Promise<string> {
    const now = this.now(), q = scrub(question, hide);
    if (q.length < 3) throw refuse("failed", "There is nothing left to search for.");
    this.searched = this.searched.filter((t) => now - t < HOUR);
    if (this.searched.length >= SEARCHES_AN_HOUR) throw refuse("web-limit", "The companion has searched the web often enough this hour.", this.searched[0]! + HOUR);
    this.searched.push(now);
    return this.ask({ purpose: "search", model: "sonnet", effort: "low", limitMs: 90_000, system: searchSystem(version), prompt: `<question>\n${q}\n</question>`, plain: true, web: true }, signal);
  }

  private resetsAt: number | null = null;
  /** The plan says when its limit ends. Kept, so a pause lasts exactly that long. */
  private noteReset(seconds: number | null | undefined) { if (seconds && seconds * 1000 > this.now()) this.resetsAt = seconds * 1000; }
  private pause() {
    const until = this.resetsAt && this.resetsAt > this.now() ? this.resetsAt : this.now() + 30 * MINUTE;
    this.paused = { until, why: "Your Claude plan's limit is reached. The companion can still stop, come, follow, fight and fetch things." };
  }
}
