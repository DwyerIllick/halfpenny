// Opens the packaged app as a new user would: no keys, and only the short PATH that Dock apps get. Runs one small Customize.
import { dockEnv, packaged } from "../../../scripts/testing.mjs";
import { _electron } from "playwright-core"; import { mkdtempSync } from "node:fs"; import { tmpdir } from "node:os"; import path from "node:path";
setTimeout(() => { console.log("TIMED OUT"); process.exit(9); }, 85_000).unref();
const out = process.argv[2], app = await _electron.launch({ executablePath: packaged("markets", "Halfpenny Markets"), env: dockEnv({ SUITE_DATA_DIR: mkdtempSync(path.join(tmpdir(), "suite-pack-")) }) });
const p = await app.firstWindow(); p.on("pageerror", (e) => console.log("PAGE ERROR", e.message));
await p.waitForFunction(() => /candles/.test(document.querySelector(".source")?.textContent)); console.log("prices:", await p.locator(".source").innerText()); console.log("claude:", await p.evaluate(() => suite.claude()));
console.log("tabs:", await p.getByRole("tab").allInnerTexts()); await p.getByRole("tab", { name: "Commodities" }).click(); await p.waitForTimeout(700); await p.screenshot({ path: path.join(out, "pack-nokeys.png") }); console.log("bad key:", await p.evaluate(() => suite.saveKeys({ fred: "nope" }).catch((e) => e.message)));
if ((await p.evaluate(() => suite.claude())).state !== "ready") { console.log("Claude isn't signed in here, so Customize was not tried."); await app.close(); process.exit(0); }
await p.locator("#customize").click(); await p.locator(".sheet textarea").fill("Rename the button that says Explain this move to Why did this happen?"); await p.getByRole("button", { name: "Make this change" }).click(); await p.getByRole("button", { name: "Keep this change" }).click({ timeout: 70000 }); await p.waitForTimeout(2000); console.log("button now:", await p.locator(".ask .button").innerText()); await app.close();
