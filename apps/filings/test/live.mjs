// Real runs with Claude on saved reports, using the owner's plan. Usage, from the top folder: live.mjs <pictures folder> <passage|changes|report|chat>
// passage makes 3 Claude calls, changes 2, report 2, chat 1.
// live.mjs <pictures folder> ask "a request" ["a follow-up" ...] types requests into the general chat, with a stand-in for SEC. Put "report:" before one to type it under Microsoft's report instead.
import { _electron } from "playwright-core"; import { copyFileSync } from "node:fs"; import path from "node:path"; import { seed, standIn } from "./seed.mjs";
const [, , out, what] = process.argv, operate = what === "ask", dir = operate ? seed({ contact: "reader@site.test" }, false) : seed(), t0 = Date.now(); let mark = t0; const log = (...a) => console.log(`${((Date.now() - mark) / 1000).toFixed(1)}s`, ...a);
setTimeout(() => { log("TIMED OUT"); process.exit(9); }, 560_000).unref();
const app = await _electron.launch({ args: ["apps/filings"], env: { ...process.env, SUITE_QUIET: "1", SUITE_DATA_DIR: dir } }), p = await app.firstWindow(); p.on("pageerror", (e) => log("PAGE ERROR", e.message));
if (operate) await standIn(app, "ok", process.env.PLANTED);
const shot = (n) => p.screenshot({ path: path.join(out, `${n}.png`) }), wait = (ms) => p.waitForTimeout(ms);
const open = async (q, name, date) => { await p.locator(".find input").fill(q); await p.locator(".pick", { hasText: name }).first().click(); await p.locator(".company .pick").filter({ hasText: date }).first().click(); await p.locator(".doc [data-i]").first().waitFor(); };
// Follows the newest thread until it is finished, noting when each answer started and ended.
async function follow() {
  mark = Date.now(); const seen = new Set();
  for (;;) {
    const t = await p.evaluate(async () => { const l = await suite.threads(); return l[0] ? suite.thread(l[0].id) : null; });
    for (const [n, i] of (t?.items ?? []).entries()) { if (i.type !== "answer") continue; for (const [k, yes] of [["started", i.text], ["ended", i.status !== "working"]]) if (yes && !seen.has(n + k)) { seen.add(n + k); if (!i.old) log(`answer ${n} (${i.phase}) ${k}`, k === "ended" ? `${i.status} ${i.error ?? ""}` : ""); } }
    if (t && !t.busy) return t; await wait(250);
  }
}
const show = (t, from = 0) => { for (const i of t.items.slice(from)) if (i.type === "answer") { console.log(`\n--- ${i.phase}, ${i.text.split(/\s+/).length} words\n${i.text}\nquotes: ${(i.cites ?? []).map((c) => `${c.id}${c.ok ? "" : " NOT FOUND: " + c.quote}`).join(" | ")}`); } };
const button = (name) => p.getByRole("button", { name, exact: true });
let t;
if (what === "passage") {
  await open("microsoft", "Microsoft", "Jun 30, 2025");
  await p.evaluate(() => { const e = [...document.querySelectorAll(".doc [data-i]")].find((x) => x.textContent.includes("84 trillion signals")); e.scrollIntoView({ block: "center" }); const r = document.createRange(); r.selectNodeContents(e); getSelection().removeAllRanges(); getSelection().addRange(r); document.querySelector(".doc").dispatchEvent(new PointerEvent("pointerup", { bubbles: true })); });
  await button("Explain this passage").click(); t = await follow(); show(t); await wait(300); await shot("live-passage");
  const link = p.locator('.reader a[href*="filing.invalid"]').last(); console.log("\ncitation:", await link.innerText()); await link.click(); await wait(500); await shot("live-citation");
  const n = t.items.length; await p.locator(".follow textarea, .follow input").first().fill("Why would a company put a number like signals per day in this section?"); await p.keyboard.press("Enter"); await wait(500); t = await follow(); show(t, n); await wait(300); await shot("live-follow");
} else if (what === "changes") {
  await open("microsoft", "Microsoft", "Jun 30, 2025"); await p.getByRole("tab", { name: "What changed" }).click(); await p.locator(".changes-tools select").selectOption({ label: "Item 1C. Cybersecurity" }); await p.waitForFunction(() => /1C/.test(document.querySelector(".changes h2")?.textContent)); await wait(300);
  await button("Explain these changes").click(); t = await follow(); show(t); await wait(300); await shot("live-changes");
  const link = p.locator('.reader a[href*="filing.invalid/e/"]').first(); if (await link.count()) { await link.click(); await wait(1200); await shot("live-earlier"); } else console.log("no quote from the earlier report");
} else if (what === "report") {
  await open("apple", "Apple", "Sep 28, 2024"); await p.locator(".ask input").fill("How much does Apple owe, and when does it have to pay it back?"); await button("Ask").click(); t = await follow(); show(t); await wait(300); await shot("live-report");
} else if (operate) {
  await button("Ask a general question").click(); let k = 0;
  for (const q of process.argv.slice(4)) {
    const n = t?.items.length ?? 0, old = t?.id; console.log(`\n===== ${q}`); if (q.startsWith("report:")) { await open("microsoft", "Microsoft", "Jun 30, 2025"); await p.locator(".ask input").fill(q.slice(7)); await p.locator(".ask .button.main").click(); } else { await p.locator(".follow textarea").fill(q); await p.keyboard.press("Enter"); } await wait(400);
    const began = Date.now(), seen = new Set(); let words = 0; for (;;) { t = await p.evaluate(async () => { const l = await suite.threads(); return l[0] ? suite.thread(l[0].id) : null; }); const a = t.items.at(-1).phase === "more" ? t.items.at(-2) : t.items.at(-1), s = ((Date.now() - began) / 1000).toFixed(1); for (const x of a.activity ?? []) if (!seen.has(x)) { seen.add(x); console.log(`  ${s}s ${x}`); } if (a.text && !words) { words = 1; console.log(`  ${s}s first words`); await shot(`ask-${++k}-early`); } if (!t.busy) { console.log(`  ${s}s finished ${t.items.at(-1).status} ${t.items.at(-1).error ?? ""}`); break; } await wait(200); }
    show(t, t.id === old ? n : 0); for (const m of t.items.at(-1).marks ?? []) console.log(`  marked ${m.side}${m.from}: “${m.text ?? "(whole paragraph)"}” because ${m.why}`); console.log("  on screen:", await p.locator(".doc-title").innerText().then((x) => x.replace(/\n/g, ", "), () => "nothing"), "|", await p.locator(".mark-bar p").innerText().catch(() => "")); await wait(300); await shot(`ask-${k}`);
  }
} else { await button("Ask a general question").click(); await wait(200); await p.locator(".follow textarea").first().fill("What is the difference between profit and cash flow?"); await p.keyboard.press("Enter"); await wait(300); t = await follow(); show(t); await wait(300); await shot("live-chat"); }
copyFileSync(path.join(dir, "threads.json"), path.join(out, `threads-${what}.json`)); await app.close();
