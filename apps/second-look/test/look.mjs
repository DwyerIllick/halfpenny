// Opens the real app with a throwaway data folder and a stand-in for Claude, uses it, and takes pictures. Costs nothing.
// Usage from the top folder: SUITE_QUIET=1 node apps/second-look/test/look.mjs <pictures folder>
import { withFake } from "../../../scripts/testing.mjs";
import { _electron } from "playwright-core"; import { mkdtempSync, writeFileSync } from "node:fs"; import { tmpdir } from "node:os"; import path from "node:path"; import assert from "node:assert/strict";
import { pdf } from "./pdf.mjs";
setTimeout(() => { console.log("TIMED OUT"); process.exit(9); }, 75_000).unref();
const out = process.argv[2], dir = mkdtempSync(path.join(tmpdir(), "second-look-")), day = 86400000, now = Date.now();
const titles = ["Why some bridges hum in the wind", "Planning a week in Lisbon with two children", "What a mortgage point is", "Fixing a leaking kitchen tap", "How vaccines are tested", "Difference between weather and climate", "A birthday poem for my aunt", "Is it cheaper to repair or replace a boiler?", "The history of the metric system"];
writeFileSync(path.join(dir, "threads.json"), JSON.stringify([...titles.map((title, i) => ({ id: `old-${i}`, title, when: now - i * i * day * 0.7 - day * (i > 1), busy: false, items: [{ type: "question", text: title, research: true, when: 5 }, { type: "answer", phase: "first", text: "A saved answer about resonance.", status: "done", activity: [], skipped: "simple" }] })),
  { id: "long", title: "A long chat about tea", when: now - 1000, busy: false, items: Array.from({ length: 14 }, (_, i) => [{ type: "question", text: `Question ${i + 1} about how tea is grown and made`, research: true, when: 100 + i }, { type: "answer", phase: "first", text: "This is my quick view before looking further. ".repeat(6), status: "done", activity: [] }, { type: "answer", phase: "second", text: "Growers pick the top two leaves and a bud. The leaves then wither, which removes water and softens them.\n\n".repeat(4), status: "done", activity: ["Searching for “tea”", "Reading example.org"], sources: [{ url: "https://example.org/tea", label: "how tea is made", opened: true }], removed: 0 }]).flat() }]));
const app = await _electron.launch({ args: ["apps/second-look"], env: { ...withFake("apps/second-look/test/fake"), SUITE_QUIET: "1", SUITE_DATA_DIR: dir } });
const p = await app.firstWindow(); p.setDefaultTimeout(9000); p.on("pageerror", (e) => console.log("PAGE ERROR", e.message)); p.on("console", (m) => ["error", "warning"].includes(m.type()) && console.log("CONSOLE", m.text().slice(0, 300)));
const shot = (n) => p.screenshot({ path: path.join(out, `${n}.png`) }), wait = (ms) => p.waitForTimeout(ms), box = p.getByLabel("Your question", { exact: true });
const size = (w, h) => app.evaluate(({ BrowserWindow }, s) => BrowserWindow.getAllWindows()[0].setContentSize(...s), [w, h]), idle = () => p.waitForFunction(() => document.querySelector(".go")?.textContent === "Send", null, { timeout: 15000 });
const ask = async (q) => { await box.fill(q); await box.press("Enter"); await wait(150); };
await p.evaluate(() => { window.copied = []; navigator.clipboard.writeText = async (t) => { window.copied.push(t); }; }); // leave the real clipboard alone
// The marker must never be drawn, not even for one frame.
await p.evaluate(() => { window.leaks = []; new MutationObserver(() => { const t = document.body.innerText; if (/\[\[|look:|Let me look this up/.test(t)) window.leaks.push(t.match(/.{0,20}(\[\[|look:|Let me look).{0,20}/)[0]); }).observe(document.body, { childList: true, subtree: true, characterData: true }); });
await wait(500); assert.equal(await p.evaluate(() => document.activeElement.tagName), "TEXTAREA"); await shot("1-start");

await ask("Why is the sea salty? Answer slowly."); await p.waitForSelector(".first .prose"); await wait(900); await shot("2-first-streaming");
await p.waitForSelector(".second"); const first = await p.locator(".first .prose").innerText(), top = async () => (await p.locator(".first").boundingBox()).height, tall = await top(); await wait(2200); await shot("3-researching");
await p.waitForSelector(".second .prose"); await wait(600); assert.equal(await p.locator(".first .prose").innerText(), first); assert.equal(await top() >= tall, true);
await p.getByRole("button", { name: "Stop" }).click(); await idle(); console.log("after stop:", await p.locator(".second .trouble").innerText());
await p.getByRole("button", { name: "Edit" }).click(); await p.getByLabel("Edit your question").fill("Why is the sea salty?"); await shot("4-editing"); await p.getByRole("button", { name: "Send again" }).click(); await wait(300); await idle();
assert.equal(await p.locator(".group").count(), 1); await shot("5-done"); await p.locator(".end-mark").scrollIntoViewIfNeeded(); await p.locator(".second .steps summary").click(); await wait(200); await p.locator(".end-mark").scrollIntoViewIfNeeded(); await shot("6-sources"); console.log("sources:", await p.locator(".sources li").allInnerTexts(), "| note:", await p.locator(".aside").allInnerTexts());
await p.locator(".second .act").click(); assert.match((await p.evaluate(() => copied))[0], /^Rivers are only part/);
await ask("hello again"); await idle(); await wait(200); await shot("7-simple"); assert.equal(await p.locator(".group:last-child .second").count(), 0);
await p.getByRole("button", { name: "Look deeper" }).click(); await wait(300); await idle(); assert.equal(await p.locator(".group:last-child .second").count(), 1);
await ask("Show me code that removes repeats"); await idle(); await wait(200); await shot("8-code");
await p.getByRole("switch").click(); assert.equal(await p.locator(".level").count(), 0); await ask("What about lakes?"); await idle(); assert.equal(await p.locator(".group:last-child .second").count(), 0); assert.equal(await p.getByRole("switch").isChecked(), true); console.log("research off:", await p.locator(".group:last-child .acts .soft").innerText());
await ask("Is there a limit to how salty it can get?"); await idle(); await wait(200); console.log("limit on second:", await p.locator(".group:last-child .trouble").innerText()); await shot("9-limit");
await p.getByLabel("Thinking for the second answer").selectOption("high"); await wait(150); assert.equal((await p.evaluate(() => suite.settings())).thinking, "high");

await p.keyboard.press("ControlOrMeta+n"); await wait(150); assert.equal(await p.locator(".empty-chat").count(), 1);
await p.locator("input[type=file]").setInputFiles([{ name: "tide table.pdf", mimeType: "application/pdf", buffer: Buffer.from(pdf(["High water at Dover is at 11:42 on the first of March", "Low water is at 18:05"])) }, { name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("Some notes about the harbour. ".repeat(40)) }, { name: "photo.png", mimeType: "image/png", buffer: Buffer.from([137, 80, 78, 71, 0]) }]);
await p.waitForFunction(() => document.querySelectorAll(".files li").length === 2); await wait(200); await shot("10-files"); console.log("picture refused:", await p.locator(".toast").innerText());
await ask("When is high water?\n\n" + "A long line of background about the harbour and the boats in it. ".repeat(20)); await idle(); await wait(200); await shot("11-file-question");

await p.keyboard.press("ControlOrMeta+k"); await p.keyboard.type("resonance lisbon"); await wait(400); console.log("search:", await p.locator(".lists .pick").allInnerTexts()); await shot("12-search"); await p.keyboard.press("Escape"); await wait(250);
const row = p.locator(".lists li", { hasText: "mortgage" }); await row.hover(); await row.getByLabel(/^Rename/).click(); await p.getByLabel("New name").fill("Mortgage points"); await p.keyboard.press("Enter"); await wait(250); assert.equal(await p.locator(".lists li", { hasText: "Mortgage points" }).count(), 1);
const tap = p.locator(".lists li", { hasText: "kitchen tap" }); await tap.hover(); await tap.getByLabel(/^Delete/).click(); await shot("13-delete"); await p.getByRole("button", { name: "Delete", exact: true }).click(); await wait(250); assert.equal(await p.locator(".lists li", { hasText: "kitchen tap" }).count(), 0);

await p.locator(".pick", { hasText: "tea" }).click(); await wait(300); await shot("14-long"); await p.locator(".talk-scroll").evaluate((e) => { e.scrollTop = 900; }); await wait(300); await shot("15-long-middle"); await p.getByRole("button", { name: "Go to the end" }).click(); await wait(1600); assert.equal(await p.locator(".jump").count(), 0);
const limits = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getMinimumSize()); await size(limits[0], limits[1]); await wait(400); await shot("16-smallest"); await p.locator(".pick", { hasText: "sea salty" }).click(); await wait(300); await shot("17-smallest-table");
const spill = await p.evaluate(() => [...document.querySelectorAll(".app *")].filter((e) => e.getBoundingClientRect().right > innerWidth + 1 && !e.closest(".table, .code pre")).map((e) => `${e.tagName} ${e.className} ${e.textContent.slice(0, 40)}`).slice(0, 5)); assert.deepEqual(spill, []);
await p.getByRole("button", { name: "Minimize chats" }).click(); await wait(200); await shot("18-minimized"); await size(1240, 860); await p.getByRole("button", { name: "Expand chat" }).click(); await wait(300); await shot("19-reading"); await p.getByRole("button", { name: "Shrink chat" }).click();
await p.locator("#settings").click(); await wait(300); await shot("20-settings"); await p.keyboard.press("Escape");
assert.deepEqual(await p.evaluate(() => leaks), []); await app.close(); console.log("ALL GOOD");
