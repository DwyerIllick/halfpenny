// Opens the packaged app as a new user would, joins a test server and plays without asking Claude.
import { running } from "../../../scripts/testing.mjs"; import { check, failures, open, player, until, wait } from "./server.mjs";
setTimeout(() => { console.log("TIMED OUT"); process.exit(9); }, 80_000).unref();
const { app, p, shot, now, wake } = await open({ packaged: true }), main = await app.evaluate(() => process.pid), left = () => running("agent/src/start.js").filter((x) => x[2].includes("Halfpenny Companion for Minecraft"));
console.log("claude:", await p.evaluate(() => suite.claude())); check("skills included", (await p.evaluate(() => suite.skills())).length > 35);
await wake(); check("awake", await until(async () => (await now()).status.phase === "awake"), JSON.stringify((await now()).status)); const ann = await player("Ann");
check("live view", await p.locator(".sight img").waitFor({ timeout: 15_000 }).then(() => true, () => false)); ann.chat("Pip get 1 dirt"); check("does what it's asked", await until(() => ann.heard.some((t) => /^<Pip> (?:done|got 1 dirt|i already had \d+ dirt)/.test(t)), 40_000)); await wait(600); await shot("packaged");
check("agent process running", left().length === 1); ann.quit(); await app.close(); check("no processes left", await until(() => !left().length, 5000)); let on = true; try { process.kill(main, 0); } catch { on = false; } check("app gone", !on); process.exit(failures() ? 1 : 0);
