// Plays with real questions to Claude: a chat answer, a skill it has to write, and one request from the app. Roughly 6 to 12 questions.
import { check, failures, open, out, player, until, wait } from "./server.mjs";
setTimeout(() => { console.log("TIMED OUT"); process.exit(9); }, 280_000).unref();
const { app, p, shot, now, wake } = await open({ settings: { thinking: "low", hourly: 12 } }), ann = await player("Ann"), said = (from) => ann.heard.slice(from).filter((t) => /^<Pip>/.test(t));
await wake(); check("awake", await until(async () => (await now()).status.phase === "awake")); await wait(1500);
let n = ann.heard.length; ann.chat("Pip which wood burns longer in a furnace, oak or birch?"); check("answers a question", await until(() => said(n).length, 60_000), said(n).join(" | "));
n = ann.heard.length; ann.chat("Pip learn a new trick: jump, turn a quarter to the right, and repeat that four times"); check("finishes a new trick", await until(() => said(n).some((t) => /done|learned/i.test(t)), 170_000), said(n).join(" | ")); await wait(1500);
const skills = await p.evaluate(() => suite.skills()), made = skills.filter((s) => s.kind === "code" && s.origin !== "Included with the app"); check("the skill is saved", made.length > 0, JSON.stringify(made)); if (made[0]) console.log((await p.evaluate((n) => suite.skill(n), made[0].name)).code);
await shot("live-play"); if (made[0]) { await p.getByRole("tab", { name: "Skills" }).click(); await p.locator(".find input").fill(made[0].name.replace(/_/g, " ")); await p.locator(".lists .pick").first().click(); await wait(400); await shot("live-skill"); }
const end = await now(); console.log("questions to Claude:", end.use.session); console.log(end.log.map((e) => `${e.kind}: ${e.who ? `${e.who}: ` : ""}${e.text}`).join("\n")); ann.quit(); await app.close(); process.exit(failures() ? 1 : 0);
