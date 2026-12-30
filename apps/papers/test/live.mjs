// Real run with Claude in the real app: a question, a column, a follow-up that needs new papers, and a PDF. About 9 small runs.
// Usage: live.mjs <pictures folder> <pdf> [question or saved threads.json]
import { _electron } from "playwright-core"; import { copyFileSync, mkdtempSync } from "node:fs"; import { tmpdir } from "node:os"; import path from "node:path";
const [, , out, pdf, question = "Does raising the minimum wage reduce employment?"] = process.argv, dir = mkdtempSync(path.join(tmpdir(), "suite-live-")), t0 = Date.now(), log = (...a) => console.log(`${((Date.now() - t0) / 1000).toFixed(0)}s`, ...a);
setTimeout(() => { log("TIMED OUT"); process.exit(9); }, 560_000).unref();
const saved = question.endsWith(".json"); if (saved) copyFileSync(question, path.join(dir, "threads.json"));
const app = await _electron.launch({ args: ["apps/papers"], env: { ...process.env, SUITE_DATA_DIR: dir, SUITE_QUIET: "1" } }), p = await app.firstWindow(); p.on("pageerror", (e) => log("PAGE ERROR", e.message)); p.on("console", (m) => m.type() === "error" && log("CONSOLE", m.text()));
const shot = (n) => p.screenshot({ path: path.join(out, `${n}.png`) }), thread = () => p.evaluate(async () => suite.thread((await suite.threads())[0].id)), idle = async (ms) => { for (const end = Date.now() + ms; Date.now() < end; await p.waitForTimeout(500)) if (!(await thread()).busy) return; throw new Error("Still working"); };
const rows = (t, col) => t.papers.map((x) => `${x.id} ${x.read} ${x.retracted ? "RETRACTED " : ""}${x.title.slice(0, 50)} | ${x.cells[col] === undefined ? "UNREAD" : x.cells[col]?.value ?? "-"}`).join("\n   ");
const save = () => copyFileSync(path.join(dir, "threads.json"), path.join(out, "threads.json"));
await p.waitForFunction(() => suite.claude().then((c) => c.state === "ready"), null, { timeout: 20000 });
let t;
if (saved) { await p.locator(".pick").first().click(); t = await thread(); } else {
await p.locator(".home textarea").fill(question); await p.keyboard.press("Enter"); await p.waitForTimeout(1500); await shot("live-1-searching");
await p.waitForFunction(() => document.querySelector(".answer .prose"), null, { timeout: 60000 }); log("first words"); await p.waitForFunction(() => document.querySelectorAll("tbody .cell.supports, tbody .cell.opposes, tbody .cell.mixed").length > 1, null, { timeout: 120000 }); log("rows filling"); await shot("live-2-filling");
await idle(240000); save(); t = await thread(); log("finished", t.strength, "\n   " + rows(t, "stance")); await shot("live-3-done");
}
if (process.env.SHORT) { log(t.items.map((i) => `${i.phase ?? "question"}: ${i.text}`).join("\n\n")); await app.close(); process.exit(0); } // the question alone, about 5 runs
await p.evaluate((id) => suite.addColumn(id, "Country or place the data come from"), t.id); await idle(120000); save(); t = await thread(); log("column", t.problem ?? "", "\n   " + rows(t, "c1")); await shot("live-4-column");
await p.locator(".follow textarea").fill(process.argv[5] ?? "What happened to jobs in Germany after its 2015 national minimum wage? Look for studies on that."); await p.keyboard.press("Enter"); await p.waitForTimeout(1000); await idle(240000); save(); t = await thread(); log("follow-up", t.items.at(-1).activity, "\n", t.items.at(-1).error ?? t.items.at(-1).text, "\n   " + rows(t, "stance")); await shot("live-5-followup");
if (pdf) { await app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] }); }, path.resolve(pdf)); await p.evaluate((id) => suite.addPdf(id), t.id); await idle(120000); save(); t = await thread(); const own = t.papers.find((x) => x.own); log("pdf", t.problem ?? "", own?.own, own?.title, own?.sources, Object.entries(own?.cells ?? {}).map(([k, v]) => `${k}: ${v?.value ?? "-"} (${v?.quotes[0]?.from ?? ""} ${v?.quotes[0]?.section ?? ""})`)); await shot("live-6-pdf"); }
await app.close();
