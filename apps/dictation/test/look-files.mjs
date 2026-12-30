// Drops real files on the real app, with a throwaway data folder and a real speech model, and takes pictures.
// The first five files should be good ones. Usage: look-files.mjs <pictures folder> <folder with speech models> <local|claude> <packaged program or -> <file> [more files]
import { dockEnv, WIN, showOnWindows } from "../../../scripts/testing.mjs";
import { _electron } from "playwright-core"; import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"; import { tmpdir } from "node:os"; import path from "node:path";
const [, , out, models, cleanup, packaged, ...files] = process.argv, dir = mkdtempSync(path.join(tmpdir(), "suite-look-")), m = WIN ? "ggml-small.en-q5_1.bin" : "ggml-large-v3-turbo-q5_0.bin"; mkdirSync(out, { recursive: true });
mkdirSync(path.join(dir, "models")); copyFileSync(path.join(models, m), path.join(dir, "models", m)); writeFileSync(path.join(dir, "settings.json"), JSON.stringify({ cleanup, learned: true, model: WIN ? "fast" : "accurate" }));
const app = await _electron.launch(packaged !== "-" ? { executablePath: packaged, env: dockEnv({ SUITE_QUIET: "force", SUITE_DATA_DIR: dir }) } : { args: ["apps/dictation"], env: { ...process.env, SUITE_QUIET: "1", SUITE_DATA_DIR: dir } });
process.on("uncaughtException", (e) => { console.log("FAILED", e.message); app.process().kill(); process.exit(1); });
setTimeout(() => { console.log("TIMED OUT"); app.process().kill(); process.exit(9); }, WIN ? 200_000 : 110_000).unref();
await showOnWindows(app); await app.firstWindow(); let p; while (!p) { p = app.windows().find((w) => w.url() === "suite://app/"); await new Promise((r) => setTimeout(r, 50)); }
p.on("pageerror", (e) => console.log("PAGE ERROR", e.message)); p.on("console", (x) => ["error", "warning"].includes(x.type()) && console.log("CONSOLE", x.text().slice(0, 300)));
p.setDefaultTimeout(8000); const wait = (ms) => p.waitForTimeout(ms), shot = (n) => p.screenshot({ path: path.join(out, `${n}.png`) }), status = () => p.evaluate(() => suite.status()), cdp = await p.context().newCDPSession(p);
const drag = (type, at, list) => cdp.send("Input.dispatchDragEvent", { type, x: at[0], y: at[1], data: { items: [], files: list, dragOperationsMask: 1 } }), drop = async (at, list) => { await drag("dragEnter", at, list); await drag("dragOver", at, list); await wait(80); await drag("drop", at, list); };
const idle = async () => { for (;;) { const s = await status(); if (s.files.every((f) => ["done", "failed"].includes(f.state))) return s; await wait(40); } };
await drop([500, 500], files.slice(0, 1)); await p.locator(".toast").waitFor(); console.log("before setup is finished: refused,", (await status()).files.length, "files");
await app.evaluate(() => globalThis.dictation.allow({ mic: "granted", keys: true, watching: true })); await p.waitForFunction(() => suite.status().then((s) => s.loaded)); await p.locator(".spot").waitFor(); await wait(200); await shot("1-home");
await drag("dragEnter", [900, 400], files.slice(0, 1)); await drag("dragOver", [900, 400], files.slice(0, 1)); await wait(150); await shot("2-over"); await wait(600); console.log("cover leaves by itself:", await p.locator(".cover[open]").count() === 0);
// The top bar, the practice box, the drop spot, another page, and over Settings.
const box = await p.locator(".try textarea").boundingBox(), spot = await p.locator(".spot").boundingBox(), mid = (b) => [b.x + b.width / 2, b.y + b.height / 2], places = { "the top bar": [600, 20], "the practice box": mid(box), "the drop spot": mid(spot), "the Styles page": [700, 500], "over Settings": [700, 400] };
let shown = 0;
for (const [i, [name, at]] of Object.entries(places).entries()) {
  const f = files[i % files.length]; if (name === "the Styles page") await p.getByRole("tab", { name: "Styles" }).click(); if (name === "over Settings") await p.locator("#settings").click(); await wait(100);
  const n = (await p.evaluate(() => suite.history(""))).length, t = Date.now(); await drop(at, [f]); if (!shown++) { await p.locator(".jobs").waitFor(); await shot("3-working"); }
  await p.locator(".entry .from b").waitFor({ timeout: 90_000 });
  const open = await p.locator(".entry .from b").innerText(), on = await p.locator(".lists li.on small").innerText(); console.log(`dropped on ${name}: ${path.basename(f)}, ${Date.now() - t} ms, opened ${open}, row "${on}"`);
}
await wait(200); await shot("4-text"); console.log("text:", (await p.locator(".finished").innerText()).slice(0, 160)); console.log(await p.locator(".about").innerText());
await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((x) => x.webContents.getURL() === "suite://app/").setSize(880, 600)); await wait(200); await shot("4-text-small"); await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((x) => x.webContents.getURL() === "suite://app/").setSize(1440, 900));
const before = (await p.evaluate(() => suite.history(""))).length, t = Date.now(); await drop([700, 500], files); await wait(400); await shot("5-several"); const s = await idle(); await wait(300); await shot("6-after");
console.log(`all ${files.length} at once: ${Date.now() - t} ms, ${(await p.evaluate(() => suite.history(""))).length - before} written down`); for (const f of s.files) console.log("  not done:", f.name, f.why);
for (const f of s.files) await p.evaluate((id) => suite.removeFile(id), f.id);
await p.evaluate(() => suite.saveSettings({ keep: false })); await drop([700, 500], files.slice(0, 1)); await idle(); await p.locator(".entry .from b").waitFor(); await shot("7-not-kept"); await p.getByRole("button", { name: /^Dismiss/ }).click(); await wait(150); console.log("with history off: shown, then gone:", await p.locator(".entry").count(), (await status()).files.length);
console.log("a made-up path is refused:", await p.evaluate(async () => { await suite.addFiles([new File(["x"], "passwords.txt")]); const f = (await suite.status()).files[0]; return f.why; }));
await app.close(); rmSync(dir, { recursive: true, force: true }); process.exit(0);
