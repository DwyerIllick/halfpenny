// What happens from the moment a key is held until the text is in place. It knows nothing about windows or files, so it can be tested alone.
import { isTerminal, kindOf, type Front } from "./apps.ts";
import type { Answer, Run, StartRun } from "./claude.ts";
import { cleanHeard, dictionary, dress, fillSnippets, formatLocal, lists, oneLine, takeSnippets } from "./format.ts";
import type { Helper, Json } from "./helper.ts";
import { CANNOT, cleanPrompt, commandPrompt } from "./prompts.ts";
import type { Entry, Settings, Snippet, Word } from "./types.ts";
import { drift } from "./verify.ts";

export type Indicator = { state: "hidden" } | { state: "listening"; free: boolean; what: Entry["what"]; /** When it began and when it ends by itself, on this Mac's clock. */ from: number; until: number } | { state: "working" } | { state: "note"; text: string; wrong: boolean };
export interface Deps {
  helper: Helper; settings(): Settings; words(): Word[]; snippets(): Snippet[];
  /** Why dictation can't start yet, or null. */
  notReady(): string | null;
  startRun: StartRun; counted(): void; show(i: Indicator): void; save(e: Entry): void;
  /** True while the practice box is what the person is looking at, so nothing should be pasted. */
  practicing?(): boolean; practiced?(p: Practice): void; /** A short tap in the practice box that wasn't followed by a second one. */ tapped?(): void; audioPath(id: string): string | null;
  /** Milliseconds to wait for the text, besides the time spoken. */ longestWait?: number;
}
/** What one try in the practice box gives back. It is shown and then forgotten. */
export interface Practice { raw: string; text: string; local: string; by: Entry["by"]; note?: string; tookMs: number; /** It was a long recording, started with two quick presses. */ long: boolean }
/** Shorter than this is a tap, which only counts as the first half of a double tap. */
const TAP = 350, SECOND_TAP = 600, THIRD_TAP = 450, OTHER_KEY = 1000, LONGEST_HOLD = 10 * 60_000;
/** A long recording ends by itself here, so one that was forgotten doesn't go on all day. The helper keeps a little more than this. */
export const LONGEST = 30 * 60_000;
const WIN = process.platform === "win32", PASTE = WIN ? "Ctrl and V" : "Command-V", CORNER = WIN ? "the menu of the app's icon beside the clock" : "the menu bar";
const COPIED = `Copied. Press ${PASTE} to paste it.`;

/** From this many words on, the text is checked in parts of about a hundred words. */
const LONG = 220, PART = 100, mark = (i: number) => `⟦p${i}⟧`;
/** Cuts at the ends of sentences only. */
export function inParts(s: string, size = PART): string[] {
  const out: string[] = []; let now = "";
  for (const x of s.split(/(?<=[.!?])\s+/)) { now += `${now ? " " : ""}${x}`; if (now.split(/\s+/).length >= size) { out.push(now); now = ""; } }
  if (now) { if (out.length && now.split(/\s+/).length < size / 4) out[out.length - 1] += ` ${now}`; else out.push(now); }
  return out;
}

/** Everything after the sound has become words: rules first, then Claude if it is on and quick enough. Exported for the accuracy test. */
export async function compose(heard: string, front: Front, d: Pick<Deps, "settings" | "words" | "snippets" | "counted">, run: Run | null, patience = 1): Promise<{ text: string; local: string; by: Entry["by"]; note?: string; failed?: Answer }> {
  const s = d.settings(), kind = kindOf(front), style = s.styles[kind], words = d.words(), snippets = d.snippets(), one = isTerminal(front);
  const { text: said, alone } = takeSnippets(heard, snippets), done = (t: string) => { const x = fillSnippets(t, snippets); return one ? oneLine(x) : x; };
  if (alone != null) { run?.stop(); return { text: done(said), local: done(said), by: "local" }; }
  const local = formatLocal(said, { style, kind, tidy: s.tidy, words, snippets }), count = said.split(/\s+/).length;
  // A few words have nothing for Claude to improve, so they don't use the plan.
  if (!run || !s.tidy || !local || count < 5) { run?.stop(); return { text: done(local), local: done(local), by: "local" }; }
  d.counted();
  const parts = count > LONG ? inParts(said) : [said];
  const a = await run.ask(cleanPrompt(parts.map((p, i) => (i ? `${mark(i)} ${p}` : p)).join(" "), kind, style, words).prompt, Math.min(75_000, 3500 + count * 14) * patience);
  if (!a.ok) return { text: done(local), local: done(local), by: "local", failed: a, note: a.kind === "timeout" ? "Claude took too long" : a.kind === "limit" ? "Your Claude plan has reached its limit" : a.kind === "signed-out" ? "Claude Code is not signed in" : "Claude couldn't be reached" };
  if (parts.length > 1) {
    // Each part is checked alone, so one doubtful sentence doesn't cost the whole recording.
    const back = a.text.trim().split(/⟦p\d+⟧/), kept = [...a.text.matchAll(/⟦p(\d+)⟧/g)].map((m) => Number(m[1]));
    if (kept.length === parts.length - 1 && kept.every((n, i) => n === i + 1)) {
      let mine = 0, all = "";
      parts.forEach((p, i) => { const l = formatLocal(p, { style: "full", kind: "other", tidy: true, words, snippets }), c = back[i]!.trim(), bad = drift(p, l, dictionary(c, words), words); if (bad) mine++; all += `${i ? (/\n\s*$/.test(back[i - 1]!) || /^\s*\n/.test(back[i]!) ? "\n\n" : " ") : ""}${bad ? l : c}`; });
      const text = dress(dictionary(style === "plain" ? all : lists(all), words), style, kind);
      if (mine < parts.length) return { text: done(text), local: done(local), by: "claude", ...(mine ? { note: `${mine} of ${parts.length} parts looked different from what you said` } : {}) };
    }
    a.text = a.text.replace(/\s*⟦p\d+⟧\s*/g, " ");
  }
  const reply = a.text.trim(), text = dress(dictionary(style === "plain" ? reply : lists(reply), words), style, kind), wrong = drift(said, local, text, words);
  return wrong ? { text: done(local), local: done(local), by: "local", note: `Claude's version was not used because ${wrong}` } : { text: done(text), local: done(local), by: "claude" };
}

export class Session {
  private state: "idle" | "listening" | "working" = "idle";
  private what: Entry["what"] = "dictation"; private free = false; private since = 0; private tapped = -1e9; private turn = 0;
  private run: Run | null = null; private showing: NodeJS.Timeout | undefined; private limit: NodeJS.Timeout | undefined; private hiding: NodeJS.Timeout | undefined; private patience: NodeJS.Timeout | undefined;
  private practice = false; private began = 0; private single: NodeJS.Timeout | undefined;
  private enter = false; private slow = 0; restUntil = 0; restWhy = "";
  /** The latest text, held only in memory, so it can be copied again even when no history is kept. */
  lastText = "";
  private readonly d: Deps;
  constructor(d: Deps) { this.d = d; }
  get busy() { return this.state !== "idle"; }
  get phase() { return this.state; }

  key(e: { key: string; down?: boolean; t: number }) {
    if (e.key === "escape") { if (this.busy) this.cancel(); return; }
    // Return means "write it down and send it". It is pressed for the person once the text is in place.
    if (e.key === "return") { if (this.state === "listening" && this.free) { this.enter = true; void this.finish(); } else if (this.state === "working") this.enter = true; return; }
    if (this.state === "working") return;
    if (e.key === "space") { if (this.state === "listening" && !this.free) { this.free = true; this.endBy(LONGEST); this.listen(); } return; }
    if (e.key === "other") {
      // Another key straight after ours means an ordinary shortcut or an accented letter, not a dictation.
      if (this.state === "listening" && !this.free && e.t - this.since < OTHER_KEY) this.cancel(); this.tapped = -1e9; return;
    }
    const what = e.key === "command" ? "command" : "dictation";
    if (e.down) {
      if (this.state === "listening") { if (!this.free || what !== this.what) return; if (e.t - this.since < THIRD_TAP) this.cancel(); else void this.finish(); return; }
      this.begin(what, what === "dictation" && e.t - this.tapped < SECOND_TAP, e.t);
    } else if (this.state === "listening" && !this.free && what === this.what) {
      if (e.t - this.since < TAP) { this.cancel(); if (what === "dictation") { this.tapped = e.t; if (this.d.practicing?.()) this.single = setTimeout(() => this.d.tapped?.(), SECOND_TAP + 50); } } else void this.finish();
    }
  }
  /** Starts or ends a long recording from the menu bar. */
  toggle(t = Date.now()) { if (this.state === "listening") void this.finish(); else if (this.state === "idle") this.begin("dictation", true, t); }
  /** Ends a try in the practice box and leaves a real dictation alone. */
  cancelTry() { if (this.practice) this.cancel(); }
  interrupted() { if (this.state === "listening") void this.finish(); }

  private listen() { clearTimeout(this.showing); this.d.show({ state: "listening", free: this.free, what: this.what, from: this.began, until: this.ends }); }
  private ends = 0;
  private endBy(ms: number) { clearTimeout(this.limit); this.ends = this.began + ms; this.limit = setTimeout(() => void this.finish(), Math.max(0, this.ends - Date.now())); }
  private useClaude() { return this.d.settings().cleanup === "claude" && Date.now() >= this.restUntil; }
  private begin(what: Entry["what"], free: boolean, t: number) {
    const s = this.d.settings(), no = this.d.notReady() ?? (what === "command" && s.cleanup !== "claude" ? "Changing text by voice uses Claude, which is turned off in Settings." : null);
    this.tapped = -1e9; this.since = t; clearTimeout(this.single); if (no) return this.note(no, true);
    clearTimeout(this.hiding); this.state = "listening"; this.enter = false; this.what = what; this.free = free; this.practice = what === "dictation" && !!this.d.practicing?.(); this.began = Date.now(); this.endBy(free ? LONGEST : LONGEST_HOLD); const turn = ++this.turn;
    this.d.helper.tell("active", { on: true });
    // A quick tap or a shortcut shouldn't flash anything on screen.
    if (free) this.listen(); else this.showing = setTimeout(() => this.listen(), 160);
    void this.d.helper.call("start").then((r) => {
      if (r.ok || turn !== this.turn) return; this.reset();
      this.note(({ permission: "Allow the microphone first. Open Halfpenny Dictation to do that.", "no-microphone": "No microphone was found." } as Json)[r.why] ?? "The microphone couldn't be started. Try again.", true);
    });
    if (what === "dictation" && s.tidy && this.useClaude()) this.run = this.d.startRun(cleanPrompt("", "other", "full", []).system);
    if (what === "command") this.run = this.d.startRun(commandPrompt("", "", "other", []).system);
  }
  private reset() {
    this.turn++; this.state = "idle"; this.free = false; this.practice = false; clearTimeout(this.showing); clearTimeout(this.limit); clearTimeout(this.patience); this.run?.stop(); this.run = null; this.d.helper.tell("active", { on: false });
  }
  cancel() { if (!this.busy) return; this.reset(); void this.d.helper.call("cancel"); this.d.show({ state: "hidden" }); }
  private note(text: string, wrong: boolean) { this.d.show({ state: "note", text, wrong }); clearTimeout(this.hiding); this.hiding = setTimeout(() => { if (!this.busy) this.d.show({ state: "hidden" }); }, Math.max(3000, text.length * 65)); }

  private async finish() {
    const turn = this.turn, { what, d } = { what: this.what, d: this.d }, gone = () => turn !== this.turn, practice = what === "dictation" && !!d.practiced && !!d.practicing?.(), long = this.free, id = crypto.randomUUID(), t0 = Date.now();
    this.state = "working"; clearTimeout(this.limit); clearTimeout(this.showing); d.show({ state: "working" });
    // Writing down takes far less time than speaking did. If the helper hangs, the key must not stay dead.
    this.patience = setTimeout(() => { if (gone()) return; this.reset(); void d.helper.call("cancel"); this.note("That took too long, so it was stopped. Try again.", true); }, (this.d.longestWait ?? 150_000) + 2 * (Date.now() - this.began));
    const end = (say?: string, wrong = true) => { this.reset(); if (say) this.note(say, wrong); else d.show({ state: "hidden" }); };
    try {
      const words = d.words(), hint = words.length ? `Glossary: ${words.map((w) => w.word).join(", ").slice(0, 600)}.` : "", save = what === "dictation" && !practice ? d.audioPath(id) : null;
      const [r, front, sel] = await Promise.all([d.helper.call("stop", { prompt: hint, ...(save ? { save } : {}) }), d.helper.call("front") as Promise<any>, what === "command" ? d.helper.call("selection") : null]);
      if (gone()) return;
      if (!r.ok) return end(r.why === "no-model" ? "The speech model isn't loaded yet. Try again in a moment." : "The recording couldn't be turned into text. Try again.");
      const heard = cleanHeard(String(r.text ?? ""), Number(r.noSpeech) || 0);
      if (!heard) return end("Nothing was heard. Check the microphone if you were speaking.");
      const f: Front = { name: String(front.name ?? ""), bundle: String(front.bundle ?? ""), pid: Number(front.pid) || 0, title: String(front.title ?? "") }, kind = kindOf(f);
      let text = "", by: Entry["by"] = "local", note: string | undefined;
      if (what === "command") {
        if (sel?.why === "secure") return end("That is a password field, so it was left alone.");
        const chosen = String(sel?.text ?? "");
        if (!sel?.ok || !chosen.trim()) return end(sel?.why === "permission" ? "Allow Accessibility first, so the selected text can be read." : "Select some text first, then hold the key and say how to change it.");
        if (chosen.length > 12_000) return end("That is too much text to change at once. Select a shorter part.");
        if (Date.now() < this.restUntil) return end(`${this.restWhy}, so the text was not changed.`);
        d.counted(); const a = await this.run!.ask(commandPrompt(chosen, heard, kind, words).prompt, Math.min(40_000, 10_000 + chosen.length * 5)); if (gone()) return;
        this.learn(a); if (!a.ok) return end(a.kind === "timeout" ? "Claude took too long, so the text was not changed." : a.kind === "limit" ? "Your Claude plan has reached its limit, so the text was not changed." : "Claude couldn't be reached, so the text was not changed.");
        text = a.text.trim(); by = "claude"; if (!text || text.includes(CANNOT)) return end("Claude couldn't apply that request, so the text was not changed.");
        if (isTerminal(f)) text = oneLine(text);
      } else {
        const c = await compose(heard, f, d, this.run); if (gone()) return;
        if (c.failed) this.learn(c.failed); else if (c.by === "claude") this.slow = 0;
        ({ text, by, note } = c); if (!text) return end(practice ? "Nothing was left after tidying. Try a longer sentence." : undefined);
        if (practice) { d.practiced!({ raw: heard, text, local: c.local, by, ...(note ? { note } : {}), tookMs: Date.now() - t0, long }); return end(); }
      }
      this.lastText = text;
      const put = await d.helper.call("insert", { text, pid: f.pid }); if (gone()) return;
      const went = put.result === "inserted" ? "inserted" : put.result === "copied" ? "copied" : "kept";
      if (went === "inserted" && this.enter) void d.helper.call("return", { pid: f.pid });
      d.save({ id, when: Date.now(), what, raw: heard, text, app: f.name, kind, by, ...(note ? { note } : {}), went, seconds: Math.round((Number(r.audioMs) || 0) / 100) / 10, tookMs: Date.now() - t0, ...(save ? { audio: true } : {}) });
      const where = d.settings().keep ? "Your words are in History." : `Choose Copy last text in ${CORNER} to get it back.`;
      end(went === "inserted" ? undefined : put.result === "secure" ? `That is a password field, so nothing was typed. ${where}` : went === "copied" ? (put.why === "moved" ? `You changed apps, so the text was copied. Press ${PASTE} to paste it.` : COPIED) : `The text couldn't be typed. ${where}`, went !== "copied");
    } catch (e) { console.error(e); if (!gone()) end("Something went wrong. Try again."); }
  }
  /** Stops trying Claude for a while when it plainly won't answer, so each dictation doesn't wait for it. */
  learn(a: Answer) {
    if (a.ok || a.kind === "stopped") { this.slow = 0; return; }
    const rest = (min: number, why: string) => { this.restUntil = Date.now() + min * 60_000; this.restWhy = why; this.slow = 0; };
    if (a.kind === "limit") rest(20, "Your Claude plan has reached its limit"); else if (a.kind === "signed-out") rest(5, "Claude Code is not signed in"); else if (++this.slow >= 3) rest(5, "Claude isn't answering");
  }
}
