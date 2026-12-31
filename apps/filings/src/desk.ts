// What one answer has at hand: the reports of its conversation, each known by a letter, and the reader's window.
import type { Filing } from "./forms.ts";
import type { Library } from "./library.ts";
import { titleOf, type Loaded } from "./packet.ts";
import type { Finders } from "./quotes.ts";
import type { Company } from "./sec.ts";
import type { Answer, Doc, Mark, Thread } from "./types.ts";

/** The reports of a conversation by letter: c is the one it is about, e the one from a year earlier, and the rest were opened along the way. */
export function docsOf(t: Thread): Record<string, Doc> {
  const a = t.about, of = (filing: Filing, doc = filing.doc): Doc => ({ filing, doc, company: a!.company, title: titleOf({ filing, doc }) });
  return { ...(a ? { c: of(a.filing, a.doc), ...(a.earlier ? { e: of(a.earlier) } : {}) } : {}), ...t.docs };
}
const LETTERS = "abdfghijklmnopqrstuvwxyz", same = (a: Filing, x: string, b: Filing, y: string) => a.accession === b.accession && (x || a.doc) === (y || b.doc);

/** What the window answers when it is asked to show something. */
export interface Shown { shown: boolean; /** Why not, or what is different from what was asked. */ why?: string }
export interface DeskOptions { lib: Library; thread: Thread; answer: Answer; perform(name: string, args: object): Promise<any>; save(c: Company): void }
export class Desk {
  readonly o: DeskOptions;
  readonly loaded = new Map<string, Loaded>();
  /** The letter of the report used last. */
  last = "";
  /** The answer changed what the reader sees, which usually is what was asked. */
  acted = false;
  constructor(o: DeskOptions) { this.o = o; if (o.thread.about) this.last = "c"; }
  docs() { return docsOf(this.o.thread); }
  /** Gives a report its letter, which it keeps for the whole conversation. */
  letter(d: Loaded): string {
    const t = this.o.thread, had = Object.entries(this.docs()).find(([, x]) => same(x.filing, x.doc, d.filing, d.doc))?.[0]; if (had) { this.loaded.set(had, d); return had; }
    const docs = (t.docs ??= {}); let k = [...LETTERS].find((l) => !docs[l]); if (!k) { k = LETTERS[0]!; } // more than two dozen reports in one conversation: the first one makes room
    docs[k] = { filing: d.filing, doc: d.doc, company: d.company, title: titleOf(d) }; this.loaded.set(k, d); return k;
  }
  async get(letter: string): Promise<Loaded> {
    const had = this.loaded.get(letter); if (had) return had;
    const x = this.docs()[letter]; if (!x) throw new Error(`No report has the letter ${letter}. ${Object.keys(this.docs()).length ? `The reports at hand are ${Object.entries(this.docs()).map(([k, d]) => `${k} (${d.company}, ${d.title})`).join("; ")}.` : "Open one with open_report first."}`);
    const d = await this.o.lib.document(x.filing, x.company, x.doc); this.loaded.set(letter, d); return d;
  }
  finders(): Finders { return Object.fromEntries([...this.loaded].map(([k, d]) => [k, d.finder])); }
  /** Opens the reports an answer quotes from an earlier turn. */
  async need(letters: string[]): Promise<void> {
    const docs = this.docs(), want = letters.filter((l) => !this.loaded.has(l) && docs[l]); if (!want.length) return;
    await Promise.race([Promise.allSettled(want.map((l) => this.get(l))), new Promise((r) => setTimeout(r, 15_000))]);
  }
  /** Has the window show something. The reader may have moved on, and then nothing happens on screen. */
  async show(name: string, args: object, signal: AbortSignal): Promise<Shown> {
    if (signal.aborted) throw new Error("Stopped.");
    let r: any; try { r = await this.o.perform(name, { thread: this.o.thread.id, ...args }); } catch (e) { r = { shown: false, why: (e as Error).message }; }
    const shown = r?.shown === true; if (shown) this.acted = true; return { shown, ...(typeof r?.why === "string" && r.why ? { why: r.why.slice(0, 300) } : {}) };
  }
  /** This answer's marks, gathered by report, with the report of `side` first. */
  groups(side: string) {
    const docs = this.docs(), all = this.o.answer.marks ?? [], sides = [...new Set([side, ...all.map((m) => m.side)])].filter((s) => docs[s]);
    return sides.map((s) => ({ filing: docs[s]!.filing, doc: docs[s]!.doc, marks: all.filter((m) => m.side === s) }));
  }
  mark(m: Mark): number {
    const all = (this.o.answer.marks ??= []), at = all.findIndex((x) => x.side === m.side && x.from === m.from && x.to === m.to && x.text === m.text);
    if (at >= 0) { all[at] = m; return at; } all.push(m); return all.length - 1;
  }
  read(side: string, block: number, title: string) {
    const a = this.o.answer, list = (a.read ??= []), name = (Object.keys(this.docs()).length > 1 ? `${this.docs()[side]?.company}, ${this.docs()[side]?.filing.period.slice(0, 4)}: ${title}` : title);
    if (list.length < 14 && !list.some((r) => r.side === side && r.title === name)) list.push({ side, block, title: name });
  }
}
