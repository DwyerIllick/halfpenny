// What the tests that play for real share: the app in a throwaway folder, and extra players. They need an offline-mode
// test server on this computer: node test/look.mjs <folder for pictures> <port>
import { dockEnv, packaged as program, withFake, showOnWindows } from "../../../scripts/testing.mjs";
import { _electron } from "playwright-core"; import { mkdtempSync, writeFileSync } from "node:fs"; import { createRequire } from "node:module"; import { tmpdir } from "node:os"; import path from "node:path";
export const PORT = Number(process.argv[3] ?? 25610), out = process.argv[2] ?? tmpdir(), wait = (ms) => new Promise((r) => setTimeout(r, ms));
const mineflayer = createRequire(path.resolve("apps/minecraft/agent/package.json"))("mineflayer");
let bad = 0;
export const check = (name, ok, more = "") => { if (!ok) bad++; console.log(ok ? "ok  " : "FAIL", name, more); };
export const failures = () => bad;
export async function until(f, ms = 20_000) { const end = Date.now() + ms; while (Date.now() < end) { const v = await f(); if (v) return v; await wait(150); } return null; }
export async function player(name) {
  const b = mineflayer.createBot({ host: "127.0.0.1", port: PORT, username: name, version: "1.21.6", auth: "offline" }); b.heard = []; b.on("messagestr", (t) => b.heard.push(t)); b.on("error", () => {});
  await new Promise((r, no) => { b.once("spawn", r); b.once("kicked", (k) => no(new Error(JSON.stringify(k)))); }); return b;
}
export async function open({ packaged = false, settings = {}, env = {} } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), "suite-companion-")); writeFileSync(path.join(dir, "settings.json"), JSON.stringify({ account: "offline", ...settings }));
  const app = await _electron.launch(packaged ? { executablePath: program("minecraft", "Halfpenny Companion for Minecraft"), env: dockEnv({ SUITE_QUIET: "force", SUITE_DATA_DIR: dir, ...env }) } : { args: ["apps/minecraft"], env: { ...withFake("scripts/fake-claude"), SUITE_QUIET: "1", SUITE_DATA_DIR: dir, ...env } });
  await showOnWindows(app); const p = await app.firstWindow(); p.on("pageerror", (e) => console.log("PAGE ERROR", e.message)); p.on("console", (m) => ["error", "warning"].includes(m.type()) && console.log("CONSOLE", m.text().slice(0, 300)));
  await p.locator(".setup h1").waitFor();
  return { app, p, dir, shot: (n) => p.screenshot({ path: path.join(out, `${n}.png`) }), size: (w, h) => app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setContentSize(w, h), [w, h]), now: () => p.evaluate(() => suite.now()), save: (x) => p.evaluate((x) => suite.saveSettings(x), x), wake: async (at = { kind: "server", host: "127.0.0.1", port: PORT }) => { await p.evaluate((at) => suite.wake(at), at); } };
}
