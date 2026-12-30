// Decides whether the computer should stay awake, and keeps it that way.
import type { Lid, Power } from "./power.ts";
export interface Wish { auto: boolean; manual: boolean }
export interface State extends Wish { sessions: number; /** This app wants the computer awake. */ wanted: boolean; lid: Lid }
export interface Blocker { on(): void; off(): void }

export class Keeper {
  private readonly o: { power: Power; blocker: Blocker; wish(): Wish; sessions(): number; changed(s: State): void };
  private line: Promise<unknown> = Promise.resolve(); private claim = false; state: State | null = null;
  constructor(o: Keeper["o"]) { this.o = o; }
  /** Asked for by hand, it also takes over a hold that began elsewhere, so unticking the box really ends it. */
  claimNext() { this.claim = true; }
  /** One at a time, because each step reads what the one before it changed. */
  check(): Promise<State> { const next = this.line.catch(() => {}).then(() => this.once()); this.line = next; return next; }
  run<T>(f: () => Promise<T>): Promise<T> { const next = this.line.catch(() => {}).then(f); this.line = next; return next; }
  private async once(): Promise<State> {
    const { auto, manual } = this.o.wish(), sessions = this.o.sessions(), wanted = manual || (auto && sessions > 0), claim = this.claim && manual; this.claim = false;
    // The blocker keeps an idle computer awake. The other part is about the lid.
    if (wanted) { this.o.blocker.on(); await this.o.power.hold(claim); } else { await this.o.power.release(); this.o.blocker.off(); }
    this.state = { auto, manual, sessions, wanted, lid: await this.o.power.read() }; this.o.changed(this.state); return this.state;
  }
}
