import { afterEach, describe, expect, it, vi } from "vitest";
import type { Answer } from "../src/claude.ts";
import { Files, UNREADABLE, type Converted } from "../src/files.ts";
import type { Entry, Settings } from "../src/types.ts";

type Reply = Record<string, unknown>;
const said = (text: string, x: Reply = {}): Reply => ({ ok: true, parts: [{ text, noSpeech: 0 }], audioMs: 61_000, damaged: false, ...x });
function make(o: { listen?: (path: string) => Reply | Promise<Reply>; s?: Partial<Settings>; answer?: (p: string) => Promise<Answer>; keep?: boolean; resting?: string; convert?: (() => Promise<Converted | null>)[]; check?: (p: string) => string | null } = {}) {
  const log: string[] = [], saved: Entry[] = [], finished: Entry[] = [], prompts: string[] = [], learned: Answer[] = []; let stopped = 0, open = 0, most = 0;
  const files = new Files({
    helper: { call: async (_c, x) => { log.push(x!.path); return (o.listen ?? (() => said("um, let's meet at 2, actually 3, by the station.")))(x!.path); }, tell: (c) => { log.push(c); } },
    settings: () => ({ cleanup: "claude", tidy: true, styles: { other: "full" }, ...o.s }) as Settings, words: () => [], snippets: () => [], counted: () => {}, changed: () => {}, resting: () => o.resting ?? null, learn: (a) => learned.push(a),
    startRun: () => ({ ask: async (p) => { prompts.push(p); most = Math.max(most, ++open); await new Promise((r) => setTimeout(r, 2)); open--; return o.answer ? o.answer(p) : { ok: true, text: p.match(/<dictation>\n([^]*)\n<\/dictation>/)![1]! }; }, stop: () => { stopped++; } }),
    check: o.check ?? (() => null), convert: o.convert ?? [], save: (e) => { if (o.keep === false) return false; saved.push(e); return true; }, finished: (e) => finished.push(e),
  });
  const idle = () => vi.waitFor(() => { if (files.busy || files.jobs.some((j) => j.state === "waiting")) throw new Error("busy"); }, { timeout: 3000, interval: 2 });
  return { files, log, saved, finished, prompts, learned, idle, get stopped() { return stopped; }, get most() { return most; } };
}
const add = (x: ReturnType<typeof make>, ...n: string[]) => x.files.add(n.map((name) => ({ name, path: `/x/${name}` })));
afterEach(() => vi.restoreAllMocks());

describe("audio files", () => {
  it("writes one down, saves it under its name and leaves the list empty", async () => {
    const x = make({ answer: async () => ({ ok: true, text: "Let's meet at 3 by the station." }) }); add(x, "talk.mp3"); await x.idle();
    expect(x.saved).toMatchObject([{ what: "file", file: "talk.mp3", by: "claude", text: "Let's meet at 3 by the station.", seconds: 61, went: "kept" }]); expect(x.finished).toEqual(x.saved); expect(x.files.jobs).toEqual([]);
  });
  it("never uses Claude when it is off", async () => { const x = make({ s: { cleanup: "local" } }); add(x, "a.wav"); await x.idle(); expect(x.prompts).toEqual([]); expect(x.saved[0]).toMatchObject({ by: "local", text: "Let's meet at 3 by the station." }); expect(x.saved[0]!.note).toBeUndefined(); });
  it("does several in order, and one bad file doesn't stop the rest", async () => {
    const x = make({ s: { cleanup: "local" }, listen: (p) => (p.includes("bad") ? { ok: false, why: "format" } : p.includes("music") ? said("[Music]") : said(`This is ${p.slice(3, 4)} speaking now.`)) });
    add(x, "a.wav", "bad.txt", "music.mp3", "b.wav"); await x.idle(); expect(x.saved.map((e) => e.file)).toEqual(["a.wav", "b.wav"]); expect(x.files.jobs).toMatchObject([{ name: "bad.txt", state: "failed", why: UNREADABLE }, { name: "music.mp3", state: "failed", why: "No speech was found in this file." }]);
    x.files.remove(x.files.jobs[0]!.id); expect(x.files.jobs).toHaveLength(1);
  });
  it("tries other ways to open a file, and cleans up after them", async () => {
    let done = 0; const x = make({ s: { cleanup: "local" }, listen: (p) => (p === "/tmp/ok.wav" ? said("It worked in the end.") : { ok: false, why: "format" }), convert: [async () => null, async () => { throw new Error("no"); }, async () => ({ path: "/tmp/ok.wav", done: () => { done++; } })] });
    add(x, "a.webm"); await x.idle(); expect(x.saved[0]!.text).toBe("It worked in the end."); expect(done).toBe(1);
  });
  it("refuses folders and drops without a file, saying why", async () => { const x = make({ check: () => "This is a folder." }); x.files.add([{ name: "Music", path: "/x" }, { name: "Memo", path: "" }]); expect(x.files.jobs.map((j) => j.state)).toEqual(["failed", "failed"]); expect(x.files.jobs[1]!.why).toMatch(/didn't hand over/); expect(x.log).toEqual([]); });
  it("sends a long file to Claude in sections, a few at a time, and keeps their order", async () => {
    const all = Array.from({ length: 600 }, (_, i) => `Speaker ${i} walked over to the garden and looked around.`).join(" "), x = make({ listen: () => said(all) }); add(x, "long.m4a"); await x.idle();
    expect(x.prompts.length).toBeGreaterThan(3); expect(x.most).toBeLessThanOrEqual(3); const n = [...x.saved[0]!.text.matchAll(/Speaker (\d+)/g)].map((m) => Number(m[1])); expect(n).toEqual(Array.from({ length: 600 }, (_, i) => i)); expect(x.saved[0]!.by).toBe("claude");
  });
  it("uses this Mac's version when Claude fails, or is resting", async () => {
    const x = make({ answer: async () => ({ ok: false, kind: "limit", message: "" }) as Answer }); add(x, "a.wav"); await x.idle(); expect(x.saved[0]).toMatchObject({ by: "local", note: "Your Claude plan has reached its limit" }); expect(x.learned).toHaveLength(1);
    const y = make({ resting: "Claude isn't answering" }); add(y, "a.wav"); await y.idle(); expect(y.prompts).toEqual([]); expect(y.saved[0]).toMatchObject({ by: "local", note: "Claude isn't answering" });
  });
  it("stops while listening and while tidying, saves nothing, and goes on to the next", async () => {
    let let1!: (r: Reply) => void; const x = make({ s: { cleanup: "local" }, listen: (p) => (p.includes("one") ? new Promise((r) => { let1 = r; }) : said("The second file is here.")) }); add(x, "one.wav", "two.wav"); await new Promise((r) => setTimeout(r, 5));
    x.files.progress(0.4); expect(x.files.jobs[0]).toMatchObject({ state: "listening", part: 0.4 }); x.files.remove(x.files.jobs[0]!.id); expect(x.log).toContain("stop-listen"); let1({ ok: false, why: "cancelled" }); await x.idle(); expect(x.saved.map((e) => e.file)).toEqual(["two.wav"]);
    let hang!: (a: Answer) => void; const y = make({ answer: () => new Promise((r) => { hang = r; }) }); add(y, "a.wav"); await vi.waitFor(() => { if (!hang) throw new Error("not yet"); }); y.files.remove(y.files.jobs[0]!.id); expect(y.stopped).toBeGreaterThan(0); hang({ ok: false, kind: "stopped", message: "" } as Answer); await y.idle(); expect(y.saved).toEqual([]); expect(y.files.jobs).toEqual([]);
  });
  it("keeps the row when history is off, and says when a file broke off", async () => { const x = make({ keep: false, s: { cleanup: "local" }, listen: () => said("This is all there is.", { damaged: true }) }); add(x, "a.wav"); await x.idle(); expect(x.saved).toEqual([]); expect(x.files.jobs).toMatchObject([{ state: "done", id: x.finished[0]!.id }]); expect(x.finished[0]!.damaged).toBe(true); });
});
