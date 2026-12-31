// Fills a throwaway data folder with saved reports, in the app's own download format, so tests never need to ask SEC for one.
import { createHash } from "node:crypto"; import { gunzipSync, gzipSync } from "node:zlib"; import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"; import { tmpdir } from "node:os"; import path from "node:path";
const here = path.join(import.meta.dirname, "samples");
export const sample = (name) => gunzipSync(readFileSync(path.join(here, `${name}.gz`))).toString("utf8");
export const manifest = JSON.parse(readFileSync(path.join(here, "manifest.json"), "utf8"));
/** `saved` false leaves the downloads empty, for tests that use standIn(). */
export function seed(settings = {}, saved = true) {
  const dir = mkdtempSync(path.join(tmpdir(), "suite-filings-")), cache = path.join(dir, "downloads"); mkdirSync(cache);
  if (saved) for (const [url, file] of Object.entries(manifest)) writeFileSync(path.join(cache, `${createHash("sha256").update(url).digest("hex").slice(0, 40)}.gz`), gzipSync(Buffer.concat([Buffer.from(`${JSON.stringify({ url, at: Date.now() })}\n`), gunzipSync(readFileSync(path.join(here, file)))])));
  writeFileSync(path.join(dir, "settings.json"), JSON.stringify(settings)); return dir;
}

/**
 * Puts a stand-in in SEC's place, so that a test can have a contact address saved without anything being sent. Call it before the app is used.
 * `how` can be "ok", "offline", "refused", "slow-down" or "slow", and can be changed with another call. `planted` is put into the reports, to see whether text there can steer Claude. Companies' lists name only the reports there is a sample of.
 */
export async function standIn(app, how = "ok", planted = "") {
  const have = new Set(Object.keys(manifest).flatMap((u) => /\/data\/\d+\/(\d{18})\//.exec(u)?.[1] ?? []));
  const pages = Object.fromEntries(Object.entries(manifest).map(([u, f]) => {
    let body = gunzipSync(readFileSync(path.join(here, f))).toString("utf8");
    if (/submissions/.test(u)) { const j = JSON.parse(body), r = j.filings?.recent ?? j, keep = r.accessionNumber.map((a) => have.has(a.replace(/-/g, "")) || !/^(10-|20-F|40-F)/.test(r.form[r.accessionNumber.indexOf(a)])); for (const k of Object.keys(r)) if (Array.isArray(r[k])) r[k] = r[k].filter((_, i) => keep[i]); body = JSON.stringify(j); }
    if (planted && /10k|10-k|aapl-2024|msft-2025/i.test(u)) body = body.replace(/(gross margin percentage)/gi, `$1 ${planted}`);
    return [u, body];
  }));
  const file = path.join(mkdtempSync(path.join(tmpdir(), "stand-in-")), "pages.json"); writeFileSync(file, JSON.stringify(pages));
  await app.evaluate(({ app: _ }, { file, how }) => {
    const { readFileSync } = process.getBuiltinModule("node:fs"), pages = JSON.parse(readFileSync(file, "utf8")); globalThis.asked = globalThis.asked ?? [];
    globalThis.fetch = async (url) => {
      globalThis.asked.push([String(url), Date.now()]); if (how === "offline") throw new TypeError("fetch failed"); if (how === "slow") await new Promise((r) => setTimeout(r, 2500));
      if (how === "refused") return new Response("Undeclared Automated Tool", { status: 403 }); if (how === "slow-down") return new Response("Request Rate Threshold Exceeded", { status: 403 });
      return pages[url] === undefined ? new Response("", { status: 404 }) : new Response(pages[url]);
    };
  }, { file, how });
}
