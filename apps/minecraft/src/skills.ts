import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { SkillInfo } from "./types.ts";

const NAME = /^[a-z][a-z0-9_]{1,47}$/;

/**
 * The companion's skills, one pair of files each: <name>.json describes it (what it does, its settings, who wrote it
 * and where it came from) and <name>.js holds the code. The companion writes these files too, and rereads them when told.
 */
export class SkillFolder {
  private readonly dir: string;
  constructor(dir: string) { this.dir = dir; mkdirSync(dir, { recursive: true }); }
  private file(name: unknown, ext: string) {
    if (typeof name !== "string" || !NAME.test(name)) throw new Error("There is no such skill.");
    return path.join(this.dir, `${name}.${ext}`);
  }
  private meta(name: string): any { try { return JSON.parse(readFileSync(this.file(name, "json"), "utf8")); } catch { throw new Error("There is no such skill."); } }

  /** Adds the skills that come with the app, except ones that are there already or were deleted. */
  include(from: string) {
    const gone = new Set(this.deleted());
    for (const f of existsSync(from) ? readdirSync(from) : []) {
      const [name, ext] = f.split(".");
      if (!name || gone.has(name) || !ext || existsSync(path.join(this.dir, f))) continue;
      if (ext === "js" && existsSync(path.join(this.dir, `${name}.json`)) && this.meta(name).created_by !== "starter") continue;
      cpSync(path.join(from, f), path.join(this.dir, f));
    }
  }
  private deleted(): string[] { try { return JSON.parse(readFileSync(path.join(this.dir, ".deleted.json"), "utf8")); } catch { return []; } }

  list(): SkillInfo[] {
    const out: SkillInfo[] = [];
    for (const f of readdirSync(this.dir)) {
      const name = f.replace(/\.json$/, "");
      if (!f.endsWith(".json") || !NAME.test(name)) continue;
      try {
        const m = this.meta(name);
        if (m.status === "retired") continue;
        const text = (x: unknown, other: string, max: number) => (typeof x === "string" && x ? x : other).slice(0, max);
        out.push({ name, description: text(m.description, "", 1000), author: text(m.author, "Unknown", 80), origin: text(m.origin, "Unknown", 120), kind: m.kind === "builtin" ? "builtin" : "code", enabled: m.enabled !== false, runs: Number(m.stats?.runs) || 0, worked: Number(m.stats?.successes) || 0, needsWork: m.status === "flagged", changed: text(m.updated_at, "", 40) });
      } catch { /* half written: it is there the next time */ }
    }
    return out.sort((a, b) => Number(a.kind === "builtin") - Number(b.kind === "builtin") || a.name.localeCompare(b.name));
  }
  read(name: unknown) {
    const m = this.meta(String(name)), js = this.file(name, "js");
    const params = Object.entries(m.params?.properties ?? {}).slice(0, 40).map(([k, p]: [string, any]) => ({ name: k, about: String(p?.description ?? "").slice(0, 300), usual: p?.default === undefined ? "" : JSON.stringify(p.default).slice(0, 80) }));
    return { info: this.list().find((s) => s.name === name) ?? null, code: m.kind !== "builtin" && existsSync(js) ? readFileSync(js, "utf8").slice(0, 200_000) : "", params, examples: (Array.isArray(m.examples) ? m.examples : []).slice(0, 8).map((x: unknown) => String(x).slice(0, 200)), effects: String(m.effects ?? "").slice(0, 600), problem: String(m.stats?.last_failure?.reason ?? "").slice(0, 300) };
  }
  turn(name: unknown, on: boolean) {
    const file = this.file(name, "json"), m = this.meta(String(name));
    writeFileSync(`${file}.tmp`, `${JSON.stringify({ ...m, enabled: on }, null, 2)}\n`); renameSync(`${file}.tmp`, file);
  }
  remove(name: unknown) {
    const m = this.meta(String(name));
    if (m.kind === "builtin") throw new Error("This one is part of the app. You can turn it off instead.");
    for (const ext of ["json", "js"]) rmSync(this.file(name, ext), { force: true });
    rmSync(path.join(this.dir, ".versions", String(name)), { recursive: true, force: true });
    writeFileSync(path.join(this.dir, ".deleted.json"), JSON.stringify([...new Set([...this.deleted(), String(name)])]));
  }
}
