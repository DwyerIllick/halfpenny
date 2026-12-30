import { rmSync } from "node:fs";
import { JsonFile } from "@suite/desktop";
import type { Entry } from "./types.ts";
/** Past dictations, newest first. Nothing is written while the "keep nothing" setting is on. */
export class History {
  private readonly file: JsonFile<Entry[]>; private items: Entry[]; private readonly audio: (id: string) => string;
  constructor(file: string, audio: (id: string) => string) { this.file = new JsonFile<Entry[]>(file, () => []); this.items = this.file.read(); this.audio = audio; }
  list(q = ""): Entry[] { const w = q.toLowerCase().split(/\s+/).filter(Boolean); return this.items.filter((e) => { const t = `${e.text} ${e.raw} ${e.app} ${e.file ?? ""}`.toLowerCase(); return w.every((x) => t.includes(x)); }); }
  find(id: unknown) { return this.items.find((e) => e.id === id); }
  add(e: Entry) { this.items.unshift(e); for (const old of this.items.splice(1000)) if (old.audio) rmSync(this.audio(old.id), { force: true }); this.file.write(this.items); }
  remove(id: unknown) { const e = this.find(id); if (!e) return; if (e.audio) rmSync(this.audio(e.id), { force: true }); this.items = this.items.filter((x) => x !== e); this.file.write(this.items); }
  clear() { for (const e of this.items) if (e.audio) rmSync(this.audio(e.id), { force: true }); this.items = []; this.file.write([]); }
}
