// Fetches a large file once. The address names an exact version, and the file is used only if its SHA-256 (a fingerprint of the
// whole file) matches the published one.
import { createHash } from "node:crypto";
import { closeSync, createReadStream, existsSync, mkdirSync, openSync, renameSync, rmSync, statfsSync, statSync, writeSync } from "node:fs";
import path from "node:path";
export interface Download { file: string; size: number; sha256: string; url: string }
export const have = (dir: string, m: Download) => { try { return statSync(path.join(dir, m.file)).size === m.size; } catch { return false; } };

/** Downloads into a .part file, so stopping or losing the connection keeps what has arrived. The finished name appears only after the check. */
export async function download(dir: string, m: Download, progress: (bytes: number) => void, signal?: AbortSignal, what = "this file"): Promise<string> {
  const done = path.join(dir, m.file), part = `${done}.part`;
  if (have(dir, m)) return done;
  mkdirSync(dir, { recursive: true });
  let at = existsSync(part) ? statSync(part).size : 0; if (at > m.size) { rmSync(part); at = 0; }
  const disk = statfsSync(dir); if (disk.bavail * disk.bsize < m.size - at + 200e6) throw new Error(`There isn't enough free space on this computer for ${what}.`);
  let hash = createHash("sha256"); if (at) for await (const b of createReadStream(part)) hash.update(b as Buffer);
  if (at < m.size) {
    const res = await fetch(m.url, { headers: { "User-Agent": "Halfpenny/0.1", ...(at ? { Range: `bytes=${at}-` } : {}) }, ...(signal ? { signal } : {}) }).catch((e) => { throw signal?.aborted ? e : new Error("The download couldn't start. Check your internet connection and try again."); });
    if (!res.ok || !res.body) throw new Error(`The download was refused (code ${res.status}). Try again in a few minutes.`);
    if (at && res.status !== 206) { at = 0; hash = createHash("sha256"); }
    const f = openSync(part, at ? "a" : "w"); let last = 0;
    try { for await (const b of res.body as unknown as AsyncIterable<Uint8Array>) { writeSync(f, b); hash.update(b); at += b.length; if (at > m.size) break; if (Date.now() - last > 200) { last = Date.now(); progress(at); } } }
    catch (e) { throw signal?.aborted ? e : new Error("The connection was lost. Your download is kept, and will continue from here."); }
    finally { closeSync(f); }
  }
  progress(at);
  if (at < m.size) throw new Error("The connection was lost. Your download is kept, and will continue from here.");
  if (at !== m.size || hash.digest("hex") !== m.sha256) { rmSync(part, { force: true }); throw new Error("The downloaded file didn't match its published checksum, so it was thrown away. Try again."); }
  renameSync(part, done); return done;
}
