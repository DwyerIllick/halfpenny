// Opens the packaged app on saved reports, with only the short PATH that Dock apps get. No Claude answers. Usage, from the top folder: packaged.mjs <pictures folder>
import { dockEnv, packaged, showOnWindows } from "../../../scripts/testing.mjs";
import { _electron } from "playwright-core";  import path from "node:path"; import { seed } from "./seed.mjs";
setTimeout(() => { console.log("TIMED OUT"); process.exit(9); }, 60_000).unref();
const app = await _electron.launch({ executablePath: packaged("filings", "Halfpenny Filings"), env: dockEnv({ SUITE_QUIET: "force", SUITE_DATA_DIR: seed() }) });
await showOnWindows(app); const p = await app.firstWindow(); p.on("pageerror", (e) => console.log("PAGE ERROR", e.message)); p.on("console", (m) => m.type() === "error" && console.log("CONSOLE", m.text().slice(0, 300)));
await p.locator(".find input").fill("microsoft"); await p.locator(".pick", { hasText: "Microsoft" }).first().click(); await p.locator(".company .pick", { hasText: "Jun 30, 2025" }).first().click(); await p.locator(".doc [data-i]").first().waitFor();
console.log("report:", await p.locator(".doc-title p").innerText(), await p.locator("[data-i]").count(), "blocks"); const c = await p.evaluate(() => suite.claude()); console.log("Claude found and signed in:", JSON.stringify(c).replace(/[\w.+-]+@[\w.-]+/g, "(address)").slice(0, 200));
await p.getByRole("tab", { name: "What changed" }).click(); await p.locator(".change").first().waitFor(); console.log("comparison:", await p.locator(".changes h2").innerText()); await p.waitForTimeout(300); await p.screenshot({ path: path.join(process.argv[2], "packaged.png") }); await app.close();
