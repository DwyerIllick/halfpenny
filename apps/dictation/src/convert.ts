// Opens sound files that macOS can't read itself, such as WebM and OGG on older versions. Each way writes a plain WAV file to a temporary folder.
import { BrowserWindow, session } from "electron";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, openSync, closeSync, readFileSync, rmSync, statSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Converted } from "./files.ts";

const RATE = 16000, MOST = 300e6, STEP = 6 * 1024 * 1024;
function place() { const dir = mkdtempSync(path.join(tmpdir(), "halfpenny-sound-")); return { path: path.join(dir, "sound.wav"), done: () => rmSync(dir, { recursive: true, force: true }) }; }
function header(bytes: number) {
  const h = Buffer.alloc(44); h.write("RIFF", 0); h.writeUInt32LE(36 + bytes, 4); h.write("WAVEfmt ", 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(RATE, 24); h.writeUInt32LE(RATE * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write("data", 36); h.writeUInt32LE(bytes, 40); return h;
}

/** Uses the decoder inside Electron, in an empty window that has no access to anything and is thrown away afterwards. */
export async function withBrowser(file: string, stop: AbortSignal): Promise<Converted | null> {
  if (statSync(file).size > MOST) return null;
  const own = session.fromPartition("sound"); own.webRequest.onBeforeRequest((d, done) => done({ cancel: !/^(about|blob|data):/.test(d.url) }));
  const w = new BrowserWindow({ show: false, width: 100, height: 100, webPreferences: { session: own, sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } }), out = place();
  // If the file is too much for the window's memory, the window goes and the next way is tried.
  const gone = new Promise<never>((_, no) => { const end = () => no(new Error("The decoder stopped.")); w.webContents.once("render-process-gone", end); w.once("closed", end); stop.addEventListener("abort", end, { once: true }); }); gone.catch(() => {});
  const run = (js: string) => Promise.race([w.webContents.executeJavaScript(js), gone]);
  try {
    await Promise.race([w.loadURL("about:blank"), gone]); await run("globalThis.bits = []; 0");
    const bytes = readFileSync(file);
    for (let i = 0; i < bytes.length; i += STEP) await run(`bits.push(Uint8Array.from(atob("${bytes.subarray(i, i + STEP).toString("base64")}"), (c) => c.charCodeAt(0))); 0`);
    const samples: number = await run(`(async () => {
      const all = await new Blob(bits).arrayBuffer(); bits = null;
      const a = await new OfflineAudioContext(1, 1, ${RATE}).decodeAudioData(all), n = a.length, x = (globalThis.pcm = new Int16Array(n)), c = a.numberOfChannels, d = Array.from({ length: c }, (_, i) => a.getChannelData(i));
      for (let i = 0; i < n; i++) { let s = 0; for (let k = 0; k < c; k++) s += d[k][i]; x[i] = Math.max(-1, Math.min(1, s / c)) * 32767; } return n; })()`);
    if (!samples) throw new Error("No sound.");
    const to = openSync(out.path, "w", 0o600);
    try { writeSync(to, header(samples * 2)); for (let i = 0; i < samples; i += STEP) writeSync(to, Buffer.from(await run(`new Uint8Array(pcm.slice(${i}, ${i + STEP}).buffer)`))); } finally { closeSync(to); }
    return out;
  } catch { out.done(); return null; } finally { if (!w.isDestroyed()) w.destroy(); }
}

const FFMPEG = process.platform === "win32" ? [...(process.env.PATH ?? "").split(";").filter(Boolean), path.join(process.env.LOCALAPPDATA ?? "", "Microsoft", "WinGet", "Links")].map((d) => path.join(d, "ffmpeg.exe")) : ["/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg", "/opt/local/bin/ffmpeg"];
/** Uses ffmpeg, a free converter for nearly every format, if the owner has installed it. The app doesn't include it. */
export async function withFfmpeg(file: string, stop: AbortSignal, places = FFMPEG): Promise<Converted | null> {
  const bin = places.find((p) => existsSync(p)); if (!bin) return null;
  const out = place();
  // Only this one file may be read, so a playlist can't make it fetch anything.
  const ok = await new Promise<boolean>((r) => { const c = spawn(bin, ["-nostdin", "-v", "error", "-protocol_whitelist", "file", "-i", `file:${file}`, "-vn", "-map", "0:a:0", "-ac", "1", "-ar", String(RATE), "-c:a", "pcm_s16le", "-rf64", "auto", out.path], { stdio: "ignore", signal: stop, windowsHide: true }); c.on("error", () => r(false)); c.on("close", (code) => r(code === 0)); });
  if (ok) return out; out.done(); return null;
}
