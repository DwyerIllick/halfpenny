// Runs code the way the companion runs a skill it wrote, with a stand-in for the bot, and prints what came of it.
// A process of its own, because setting up the sandbox freezes JavaScript's own objects.
import { SkillRunner } from "../agent/src/mind/skills/runner.js";
const bot = { version: "1.21.6", interrupt_code: false, output: "", _client: { write() {}, socket: { fd: 1 } }, entity: { position: { x: 1 } }, chat(t) { this.said = t; }, on() {}, inventory: { slots: [] } };
bot.inner = { back: bot, raw: bot._client };
const runner = new SkillRunner({ bot }, {}), results = [];
for (const code of JSON.parse(process.argv[2])) {
  const { fn, error } = await runner.compile(code);
  if (error) { results.push(`refused: ${error}`); continue; }
  const sb = runner._sandbox();
  results.push(await Promise.race([fn(sb.bot, sb.wrap({}), sb.wrap({}), sb.wrap(() => {})).then((v) => `returned: ${String(v)}`, (e) => `threw: ${e?.message}`), new Promise((r) => setTimeout(() => r("still going"), 6000))]));
}
console.log(`RESULT${JSON.stringify(results)}`); process.exit(0);
