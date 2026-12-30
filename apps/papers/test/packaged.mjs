// Opens the packaged app as a new user would, with only the short PATH that Dock apps get. No Claude calls.
import { dockEnv, packaged, showOnWindows } from "../../../scripts/testing.mjs";
import { _electron } from "playwright-core"; import { mkdtempSync } from "node:fs"; import { tmpdir } from "node:os"; import path from "node:path";
setTimeout(() => { console.log("TIMED OUT"); process.exit(9); }, 55_000).unref();
const app = await _electron.launch({ executablePath: packaged("papers", "Halfpenny Papers"), env: dockEnv({ SUITE_QUIET: "force", SUITE_DATA_DIR: mkdtempSync(path.join(tmpdir(), "suite-pack-")) }) });
await showOnWindows(app); const p = await app.firstWindow(); p.on("pageerror", (e) => console.log("PAGE ERROR", e.message));
await p.waitForSelector(".home h1"); console.log("home:", await p.locator(".home h1").innerText(), "| packaged:", await app.evaluate(({ app }) => app.isPackaged)); console.log("claude:", await p.evaluate(() => suite.claude()));
console.log("bad key:", await p.evaluate(() => suite.saveKey("nope").catch((e) => e.message))); console.log("empty question:", await p.evaluate(() => suite.ask(null, " ").catch((e) => e.message)), "| missing thread:", await p.evaluate(() => suite.exportTable("x", "csv").catch((e) => e.message)));
await p.screenshot({ path: path.join(process.argv[2], "packaged.png") }); await app.close();
