// Fills a throwaway data folder with saved reports, in the app's own download format, so tests never need to ask SEC for one.
import { createHash } from "node:crypto"; import { gunzipSync, gzipSync } from "node:zlib"; import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"; import { tmpdir } from "node:os"; import path from "node:path";
const here = path.join(import.meta.dirname, "samples");
export const sample = (name) => gunzipSync(readFileSync(path.join(here, `${name}.gz`))).toString("utf8");
export const manifest = JSON.parse(readFileSync(path.join(here, "manifest.json"), "utf8"));
export function seed(settings = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), "suite-filings-")), cache = path.join(dir, "downloads"); mkdirSync(cache);
  for (const [url, file] of Object.entries(manifest)) writeFileSync(path.join(cache, `${createHash("sha256").update(url).digest("hex").slice(0, 40)}.gz`), gzipSync(Buffer.concat([Buffer.from(`${JSON.stringify({ url, at: Date.now() })}\n`), gunzipSync(readFileSync(path.join(here, file)))])));
  writeFileSync(path.join(dir, "settings.json"), JSON.stringify(settings)); return dir;
}
