// A world on another computer: a slow connection over the network address, a lost and a silent connection, and a world
// that is opened again with another port. No Claude calls. node test/away.mjs <folder for pictures> <port>
import dgram from "node:dgram"; import net from "node:net"; import { networkInterfaces } from "node:os";
import { check, failures, open, player, PORT, until, wait } from "./server.mjs";
setTimeout(() => { console.log("TIMED OUT"); process.exit(9); }, 170_000).unref();
const here = Object.values(networkInterfaces()).flat().find((i) => i.family === "IPv4" && !i.internal)?.address ?? "127.0.0.1", DELAY = 120;
// stands between the app and the test server, on this computer's network address, and makes the connection bad
let frozen = false; const live = new Set();
const late = (from, to) => { from.on("data", (d) => { if (!frozen) setTimeout(() => !to.destroyed && !frozen && to.write(d), DELAY); }); from.on("error", () => {}); from.on("close", () => setTimeout(() => to.destroy(), DELAY)); };
async function between(port) { const all = []; for (const host of new Set([here, "127.0.0.1"])) { const s = net.createServer((a) => { const b = net.connect(PORT, "127.0.0.1"); live.add(a); a.on("close", () => live.delete(a)); late(a, b); late(b, a); }); await new Promise((r, no) => s.once("error", no).listen(port, host, r)); all.push(s); } return { close() { for (const s of all) s.close(); this.drop(); }, drop() { for (const a of live) a.destroy(); } }; }
const { app, p, now, shot } = await open(), status = async () => (await now()).status, awake = (ms) => until(async () => (await status()).phase === "awake", ms), left = (ms) => until(async () => (await status()).phase !== "awake", ms);
const udp = dgram.createSocket("udp4"); let open_ = 25741; const say = setInterval(() => open_ && udp.send(`[MOTD]Ann - Far world[/MOTD][AD]${open_}[/AD]`, 4445, "224.0.2.60"), 1000);
let far = await between(25741); const ann = await player("Ann");
let t = Date.now(); const took = () => `${((Date.now() - t) / 1000).toFixed(1)} s`;
p.evaluate((host) => suite.wake({ kind: "lan", name: "Ann - Far world", host, port: 25741 }), here);
check("joins over the network address on a slow connection", await awake(40_000), took()); await wait(1500);
t = Date.now(); ann.chat("Pip follow me"); check("answers", await until(() => ann.heard.some((x) => /^<Pip>/.test(x)), 8000), took());
t = Date.now(); far.drop(); check("a lost connection is noticed", await left(8000), took()); check("back by itself", await awake(30_000), took()); await wait(1500);
t = Date.now(); frozen = true; check("a connection gone silent is noticed", await left(50_000), took()); far.drop(); frozen = false; check("and it comes back", await awake(40_000), took()); await wait(1500);
t = Date.now(); open_ = 0; far.close(); check("the world is closed", await left(8000), took()); await wait(7000); console.log("     says:", (await status()).trouble?.title, "|", await p.locator("h1, h2").first().innerText()); await shot("away-waiting");
far = await between(25752); open_ = 25752; t = Date.now(); check("goes back in when it is opened with another port", await awake(30_000), took());
check("at the new port", (await status()).place.port === 25752, JSON.stringify((await status()).place));
await p.evaluate(() => suite.sleep()); check("leaves when told", await until(async () => (await status()).phase === "asleep", 8000)); await wait(4000); check("and stays away", (await status()).phase === "asleep");
clearInterval(say); udp.close(); far.close(); ann.quit(); await app.close(); process.exit(failures() ? 1 : 0);
