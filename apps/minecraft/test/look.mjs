// Uses the real app on a test server without asking Claude, and takes pictures.
import dgram from "node:dgram"; import { check, failures, open, player, until, wait } from "./server.mjs";
setTimeout(() => { console.log("TIMED OUT"); process.exit(9); }, 100_000).unref();
const port = Number(process.argv[3] ?? 25610), { app, p, shot, size, now, save } = await open({ env: { SUITE_TEST_PORTS: String(port) } }), pid = app.process().pid;
const inner = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getBounds());
{ // A new person: Claude is missing, then found, then the companion signs in or picks a name
  const b = await inner(); check("starts small", b.width === 700 && b.height === 620, JSON.stringify(b));
}
check("finds the world on this Mac by itself", await p.getByRole("heading", { name: "Your world is open" }).waitFor({ timeout: 9000 }).then(() => true, () => false)); await shot("1-found");
await p.getByRole("button", { name: "Join a server" }).click(); await wait(150); await shot("1-server"); await p.getByRole("button", { name: "Join a Realm" }).click(); await wait(150); await shot("1-realm"); await p.getByRole("button", { name: "Use a world I open myself" }).click();
await p.getByRole("button", { name: "Use another account" }).click(); await wait(150); await shot("1-name"); await p.getByLabel("Offline player name").fill("a!"); await p.getByRole("button", { name: "Use this name" }).click(); check("bad name refused", await p.locator(".error").waitFor({ timeout: 3000 }).then(() => true, () => false));
await p.getByRole("button", { name: "Use a Microsoft account instead" }).click(); await wait(150); await shot("1-account"); await p.getByRole("button", { name: "Keep Pip" }).click();
await p.locator(".foot .link").click(); await wait(600); check("pages open in the normal window", (await inner()).width > 1000); await shot("1-pages"); await p.getByRole("tab", { name: "Back to setup" }).click(); await wait(600); check("and back", (await inner()).width === 700);
const ck = await p.evaluate((port) => suite.check({ kind: "server", host: `127.0.0.1:${port}` }), port); check("connection check", ck.steps.some((s) => /1\.21\.6/.test(s.text)) && (await now()).status.phase === "asleep", JSON.stringify(ck.trouble));
const udp = dgram.createSocket("udp4"), say = setInterval(() => udp.send(`[MOTD]Ann - Test world[/MOTD][AD]${port}[/AD]`, 4445, "224.0.2.60"), 1000);
check("world on the network found", await until(async () => (await now()).worlds.some((w) => w.name === "Ann - Test world" && w.port === port), 6000)); await wait(200); check("a world found twice is shown once, with its own name", (await p.locator(".found li").allInnerTexts()).join().split("Ann - Test world").length === 2 && (await p.locator(".found li").count()) === 1); await shot("1b-lan"); clearInterval(say); udp.close();
const ann = await player("Ann"), bob = await player("Bob");
await p.locator(".help summary").first().click(); await wait(100); await shot("1-help"); await size(560, 520); await wait(200); await shot("1-help-tiny"); await size(700, 620); await p.getByLabel("Port", { exact: true }).fill("1"); await p.locator(".help").getByRole("button", { name: "Send Pip in" }).click();
await p.getByRole("button", { name: "Try again" }).waitFor(); const rep = await p.evaluate(() => suite.report()); check("report has the reason and no home folder", /refused/.test(rep) && !rep.includes(process.env.HOME)); await shot("1-trouble"); check("closed port explained", /No world is open|isn't running/.test(await p.locator("[role=alert]").first().innerText()));
await p.getByRole("button", { name: "Choose another world" }).click(); await p.locator(".found li", { hasText: `port ${port}` }).getByRole("button").click();
check("awake", await until(async () => (await now()).status.phase === "awake")); await wait(700); check("window grew", (await inner()).width > 1000, JSON.stringify(await inner()));
await wait(300); check("frame", await p.locator(".sight img").waitFor({ timeout: 15000 }).then(() => true, () => false));
ann.chat("Pip follow me"); check("answers in chat", await until(() => ann.heard.some((t) => /^<Pip>/.test(t))), ann.heard.filter((t) => /Pip/.test(t)).at(-1));
await p.locator(".follow input").fill("get 300 dirt"); await p.getByRole("button", { name: "Tell", exact: true }).click();
check("task shown", await until(async () => (await now()).state?.task), JSON.stringify((await now()).log.slice(-6).map((e) => e.text))); await wait(600); await shot("2-awake");
await size(880, 600); await wait(500); await shot("3-awake-small"); await size(1440, 900);
for (const [t, n] of [["Personality", "4-personality"], ["Permissions", "5-permissions"], ["Skills", "6-skills"]]) { await p.getByRole("tab", { name: t }).click(); await wait(400); if (t === "Permissions") { await p.getByText("Anyone except the people you block").click(); await p.getByRole("button", { name: "Bob", exact: true }).click({ timeout: 4000 }).catch(() => check("players offered", false)); await wait(300); } await shot(n); await size(880, 600); await wait(300); await shot(`${n}-small`); await size(1440, 900); }
await save({ permissions: { who: "blocked", blocked: ["bOB"] } }); await wait(200);
bob.chat("Pip follow me"); check("blocked player ignored", await until(async () => (await now()).log.some((e) => e.who === "Bob" && e.ignored)));
await p.getByRole("tab", { name: "Play" }).click(); await p.getByRole("button", { name: "Expand view" }).click(); await wait(700); await shot("7-big"); await p.getByRole("button", { name: "Shrink view" }).click();
await p.locator("#settings").click(); await wait(300); await shot("8-settings"); await p.keyboard.press("Escape");
await p.getByRole("button", { name: "Leave this world" }).click(); check("asleep", await until(async () => (await now()).status.phase === "asleep")); check("left the world", await until(() => !ann.players.Pip, 5000)); await wait(600); check("small again", (await inner()).width === 700); await shot("9-left");
ann.quit(); bob.quit(); await app.close(); await wait(300);
let alive = true; try { process.kill(pid, 0); } catch { alive = false; } check("app gone", !alive);
process.exit(failures() ? 1 : 0);
