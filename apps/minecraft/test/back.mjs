// Worlds that come back: a server that takes a while to restart, a world opened again before the companion noticed that it
// was gone, and one that was entered by its address and has another port now. No Claude calls. node test/back.mjs <folder> <port>
import dgram from "node:dgram"; import net from "node:net"; import { networkInterfaces } from "node:os";
import { check, failures, open, player, PORT, until, wait } from "./server.mjs";
setTimeout(() => { console.log("TIMED OUT"); process.exit(9); }, 230_000).unref();
const here = Object.values(networkInterfaces()).flat().find((i) => i.family === "IPv4" && !i.internal)?.address ?? "127.0.0.1", DELAY = 120;
// stands between the app and the test server, on this computer's network address, and makes the connection bad
let frozen = false; const live = new Set();
const late = (from, to) => { from.on("data", (d) => { if (!frozen) setTimeout(() => !to.destroyed && !frozen && to.write(d), DELAY); }); from.on("error", () => {}); from.on("close", () => setTimeout(() => to.destroy(), DELAY)); };
async function between(port) { const all = []; for (const host of new Set([here, "127.0.0.1"])) { const s = net.createServer((a) => { const b = net.connect(PORT, "127.0.0.1"); live.add(a); a.on("close", () => live.delete(a)); late(a, b); late(b, a); }); await new Promise((r, no) => s.once("error", no).listen(port, host, r)); all.push(s); } return { close() { for (const s of all) s.close(); this.drop(); }, drop() { for (const a of live) a.destroy(); } }; }
const { app, p, now, shot } = await open(), status = async () => (await now()).status, awake = (ms) => until(async () => (await status()).phase === "awake", ms), left = (ms) => until(async () => (await status()).phase !== "awake", ms);
const udp = dgram.createSocket("udp4"); let open_ = 0; const say = setInterval(() => open_ && udp.send(`[MOTD]Bea - Back again[/MOTD][AD]${open_}[/AD]`, 4445, "224.0.2.60"), 1000);
const bea = await player("Bea"); let t = Date.now(); const took = () => `${((Date.now() - t) / 1000).toFixed(1)} s`, go = (place) => p.evaluate((x) => suite.wake(x), place), at = async () => (await status()).place.port;
let far = await between(25761); void go({ kind: "server", host: "localhost", port: 25761 }); check("joins a server by its address", await awake(40_000)); await wait(1500);
t = Date.now(); far.close(); check("the server goes down", await left(8000), took()); await wait(9000); check("keeps trying while it is down", (await status()).phase !== "asleep", (await status()).trouble?.title); far = await between(25761); check("and is back after the restart", await awake(40_000), took()); await wait(1500);
far.close(); await left(8000); far = await between(25762); open_ = 25762; t = Date.now(); check("finds it at another port", await awake(40_000) && await at() === 25762, `${took()}, port ${await at()}`);
void go({ kind: "lan", name: "Bea - Back again", host: "127.0.0.1", port: 25762 }); await left(5000); check("joins it from the list", await awake(40_000)); await wait(1500);
t = Date.now(); frozen = true; const old = far; far = await between(25763); open_ = 25763; check("a silent world is noticed", await left(50_000), took()); old.close(); frozen = false; t = Date.now(); check("goes to where it was opened meanwhile", await awake(60_000) && await at() === 25763, `${took()}, port ${await at()}`);
await p.evaluate(() => suite.sleep()); await wait(10_000); check("stays away when told to leave", (await status()).phase === "asleep");
clearInterval(say); udp.close(); far.close(); bea.quit(); await app.close(); process.exit(failures() ? 1 : 0);
