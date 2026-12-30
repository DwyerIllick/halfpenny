// The first answer starts with [[look:yes]] or [[look:no]], which decides whether a second answer follows.
// The reader must never see it, even for a moment, so half-arrived markers are held back.
const WHOLE = /\[\[\s*look\s*:\s*(yes|no)\s*\]\]/gi;
const PARTIAL = /\[(?:\[\s*(?:l|lo|loo|look\s*(?::\s*(?:y|ye|yes|n|no)?\s*\]?)?)?)?$/i;

export class MarkerFilter {
  /** null until a marker arrives. */
  look: boolean | null = null;
  private held = "";
  private started = false;
  push(text: string): string {
    this.held = (this.held + text).replace(WHOLE, (_, w: string) => { this.look ??= w.toLowerCase() === "yes"; return ""; });
    const cut = this.held.search(PARTIAL), ready = cut < 0 ? this.held : this.held.slice(0, cut);
    this.held = cut < 0 ? "" : this.held.slice(cut);
    return this.begin(ready);
  }
  /** What was held back turned out to be ordinary text, unless it is clearly the start of a marker. */
  end(): string {
    const rest = this.held.length > 2 ? "" : this.held; this.held = "";
    return this.begin(rest);
  }
  private begin(s: string): string {
    if (this.started) return s;
    const t = s.trimStart(); this.started = !!t;
    return t;
  }
}
