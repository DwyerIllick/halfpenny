// The translator for real: downloads it into the throwaway folder, then joins a server on the newest Minecraft (offline mode)
// and does a small job there: node apps/minecraft/test/translator.mjs <pictures> <port>
import { rmSync } from "node:fs"; import path from "node:path"; import { running as processes } from "../../../scripts/testing.mjs"; import { check, failures, open, PORT, until, wait } from "./server.mjs";
setTimeout(() => { console.log("TIMED OUT"); process.exit(9); }, 100_000).unref();
const { app, p, dir, shot, now, wake } = await open({ packaged: process.argv[4] === "packaged", env: { SUITE_TEST_PORTS: String(PORT) } }), running = () => processes(path.basename(dir)).filter((x) => /ViaProxy/.test(x[2])).length;
await wake(); check("asks for the translator", await until(async () => (await now()).status.trouble?.fix === "translator"), JSON.stringify((await now()).status.trouble)); await wait(300); { const skip = p.getByText("Continue without Claude"); if (await skip.isVisible()) await skip.click(); } await wait(300); await shot("t1-asks");
const get = p.locator(".setup button", { hasText: "Get the translator" }); await get.click(); await until(async () => (await now()).translator.bytes > 5e6, 30_000); await shot("t2-downloading");
await p.evaluate(() => suite.stopTranslator()); check("pauses and keeps what came", await until(async () => (await now()).translator.bytes === null)); await wait(300); await get.click(); const t0 = Date.now();
check("installs, then joins by itself", await until(async () => (await now()).status.phase === "awake", 70_000), `${Date.now() - t0} ms ${JSON.stringify((await now()).status)}`);
check("one translator running", running() === 1, String(running())); check("sees the world", await p.locator(".sight img").waitFor({ timeout: 15_000 }).then(() => true, () => false)); await wait(1500); await shot("t3-awake");
console.log((await p.evaluate(() => suite.report())).split("\n").slice(0, 14).join("\n"));
await p.evaluate(() => suite.sleep()); check("translator stops with the companion", await until(() => running() === 0, 5000)); await wake(); check("second time is quick", await until(async () => (await now()).status.phase === "awake", 25_000));
await app.close(); check("nothing left running", await until(() => running() === 0, 5000)); rmSync(path.join(dir, "translator"), { recursive: true, force: true }); process.exit(failures() ? 1 : 0);
