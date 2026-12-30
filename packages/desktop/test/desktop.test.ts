import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, expect, it, vi } from "vitest";
import type { RunEvent, RunOptions } from "@suite/engine";
vi.mock("electron", () => ({ protocol: {}, net: {}, shell: {}, BrowserWindow: class {}, app: {}, session: {} }));
import { Customizer, type CustomizeEvent } from "../src/customize.ts";
import { resolveIn } from "../src/ui-host.ts";

let root: string, original: string, c: Customizer;
beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "suite-test-")); original = path.join(root, "original");
  mkdirSync(original); writeFileSync(path.join(original, "index.html"), "original");
  c = new Customizer(path.join(root, "custom"), original, "0.1.0");
});
const edit = (text: string, seen: RunOptions[] = []) => async function* (o: RunOptions): AsyncGenerator<RunEvent> {
  seen.push(o); writeFileSync(path.join(o.editFolder!, "index.html"), text);
  yield { type: "done", text: "Changed it." } as RunEvent;
};
const make = async (run: (o: RunOptions) => AsyncIterable<RunEvent>, probe: () => Promise<string[]> = async () => []) => {
  const out: CustomizeEvent[] = [];
  for await (const e of c.make("change it", probe, new AbortController().signal, run)) out.push(e);
  return out.at(-1)!;
};
const page = () => readFileSync(path.join(c.activeFolder(), "index.html"), "utf8");
const drafts = () => readdirSync(path.join(root, "custom")).filter((n) => /^v\d+$/.test(n));

it("changes nothing until a version is kept, and can go back", async () => {
  const e = await make(edit("changed"));
  if (e.type !== "ready") throw new Error("expected ready");
  expect(page()).toBe("original");
  c.keep(e.draft, "change it"); expect(page()).toBe("changed");
  c.use(null); expect(page()).toBe("original");
  c.use(e.draft); expect(page()).toBe("changed");
  expect(readFileSync(path.join(original, "index.html"), "utf8")).toBe("original");
});
it("sends start-up errors back for repair, then gives up cleanly", async () => {
  const seen: RunOptions[] = [], e = await make(edit("broken", seen), async () => ["x is not defined"]);
  expect(e.type).toBe("failed"); expect(seen).toHaveLength(3); expect(seen[1]!.prompt).toContain("x is not defined");
  expect(drafts()).toEqual([]); expect(page()).toBe("original");
});
it("throws the draft away when Claude fails or is stopped", async () => {
  const e = await make(async function* () { yield { type: "error", kind: "stopped", message: "Stopped." } as RunEvent; });
  expect(e).toEqual({ type: "failed", message: "Stopped." }); expect(drafts()).toEqual([]);
});
it("clears unfinished drafts but not kept versions", async () => {
  const e = await make(edit("changed")); if (e.type !== "ready") throw new Error("expected ready");
  c.keep(e.draft, "change it"); mkdirSync(path.join(root, "custom", "v1")); c.sweep();
  expect(drafts()).toEqual([e.draft]);
});
it("refuses draft names that aren't its own", () => {
  expect(c.draftFolder("../original")).toBeNull(); c.discard("../original"); expect(existsSync(original)).toBe(true);
});
it("serves only files inside the interface folder", () => {
  const ui = path.resolve("/a/ui"); expect(resolveIn(ui, "/app.js")).toBe(path.join(ui, "app.js"));
  for (const p of ["/../x", "/%2e%2e/%2e%2e/etc/passwd", "/..%2f..%2fx", "/..%5c..%5cx"]) expect(resolveIn(ui, p)?.startsWith(ui + path.sep) ?? true).toBe(true);
  expect(resolveIn("/a/ui", "/a%00b")).toBeNull(); expect(resolveIn("/a/ui", "/%zz")).toBeNull();
});
