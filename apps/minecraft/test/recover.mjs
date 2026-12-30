// What happens when the companion's process crashes or hangs, when the app is killed, and when a world closes. No Claude calls.
import { running, WIN } from "../../../scripts/testing.mjs"; import { check, failures, open, until, wait } from "./server.mjs";
setTimeout(() => { console.log("TIMED OUT"); process.exit(9); }, 110_000).unref();
const { app, now, wake } = await open(), main = await app.evaluate(() => process.pid), phase = async () => (await now()).status.phase;
const agent = () => running("agent/src/start.js").find((x) => x[1] === main)?.[0] ?? 0, alive = (p) => { try { process.kill(p, 0); return true; } catch { return false; } };
await wake(); check("awake", await until(async () => (await phase()) === "awake")); const first = agent(); check("runs in its own process", first > 0);
const t = Date.now(); let gone = 0; process.kill(first, "SIGKILL"); const noticed = await until(async () => { if (!gone && !alive(first)) gone = Date.now() - t; return (await phase()) === "waiting"; }, WIN ? 20_000 : 4000); check("crash noticed", noticed, `ended after ${gone} ms, noticed after ${Date.now() - t} ms`); check("back after a crash", await until(async () => (await phase()) === "awake", 20_000)); await wait(500);
const second = agent(); check("a new process", second && second !== first, `${first} ${second}`); 
// A test on Windows has no simple way to freeze a program.
if (!WIN) { process.kill(second, "SIGSTOP"); check("hang noticed and ended", await until(() => !alive(second), 25_000)); check("back after a hang", await until(async () => (await phase()) === "awake", 25_000)); await wait(500); }
const third = agent(); process.kill(main, "SIGKILL"); check("gone when the app is killed", third && (await until(() => !alive(third), 6000)));
process.exit(failures() ? 1 : 0);
