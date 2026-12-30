// Lets the companion join worlds newer than the versions it speaks. ViaProxy, a separate free program (GPL-3.0), stands between
// the two and translates. Nothing of it is part of this app: it is fetched from its makers' own release page when the user asks.
import { download, have, type Download } from "@suite/desktop/download";
import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { promisify } from "node:util";
import { bareEnv } from "./companion.ts";
import type { Translator } from "./types.ts";
import { Problem, TRANSLATES } from "./world.ts";

const PROXY: Download = { file: "ViaProxy-3.5.1.jar", size: 52766347, sha256: "d2e5a69bea90e3b5d9e1c8be182070f9af22b008d1ba2ddae998bd3961be660c", url: "https://github.com/ViaVersion/ViaProxy/releases/download/v3.5.1/ViaProxy-3.5.1.jar" };
/** Asks this app to prove the account, so the translator never has to be given it. */
const HANDOVER: Download = { file: "ViaProxyOpenAuthMod-1.0.2.jar", size: 20420, sha256: "95085aac381ae92fc45d476732958b826254be4fbe2876f2d8b619b2373898fe", url: "https://github.com/ViaVersionAddons/ViaProxyOpenAuthMod/releases/download/v1.0.2/ViaProxyOpenAuthMod-1.0.2.jar" };
const WIN = process.platform === "win32";
const JAVA: Download = WIN ? { file: "java-25.0.5.1.zip", size: 58599439, sha256: "3260a1b9899f30ac80d737daafc053042c525249f52d066101fbf81d78d73f25", url: "https://github.com/adoptium/temurin25-binaries/releases/download/jdk-25.0.5.1%2B2/OpenJDK25U-jre_x64_windows_hotspot_25.0.5.1_2.zip" } : { file: "java-25.0.5.1.tar.gz", size: 56303568, sha256: "70adbb3ce5cf924c8b60dd84272fdd5fba6d021014aa0c1f5cf66a198bd270c5", url: "https://github.com/adoptium/temurin25-binaries/releases/download/jdk-25.0.5.1%2B2/OpenJDK25U-jre_aarch64_mac_hotspot_25.0.5.1_2.tar.gz" };
const PARTS = [PROXY, HANDOVER, JAVA], SIZE = PARTS.reduce((n, p) => n + p.size, 0), HOME = WIN ? "jdk-25.0.5.1+2-jre" : "jdk-25.0.5.1+2-jre/Contents/Home";
const quote = (s: string) => `"${s.replace(/[\\"]/g, "\\$&")}"`;

export interface Running { port: number; output: readonly string[]; stop(): void }

/** What macOS lets the translator do: read and write its own folder, start nothing but its own Java, and use the network. */
export const translatorProfile = (dir: string) => `(version 1)
(allow default)
(deny process-exec*)
(allow process-exec* (subpath ${quote(path.join(dir, "java"))}))
(deny file-write*)
(allow file-write* (subpath ${quote(dir)}) (literal "/dev/null") (literal "/dev/dtracehelper") (literal "/dev/tty"))
(deny file-read-data (subpath "/Users") (subpath "/Volumes") (subpath "/private/var/folders") (subpath "/private/tmp") (subpath "/Library/Keychains"))
(allow file-read-data (subpath ${quote(dir)}))
(deny appleevent-send)
(deny lsopen)
(deny mach-lookup (global-name "com.apple.SecurityServer") (global-name "com.apple.securityd.xpc") (global-name "com.apple.pasteboard.1") (global-name "com.apple.windowserver.active"))
`;

export class TranslatorParts {
  readonly offered = (process.platform === "darwin" && process.arch === "arm64") || (WIN && process.arch === "x64");
  private stopping: AbortController | null = null;
  private bytes: number | null = null;
  private readonly dir: string;
  private readonly changed: (t: Translator) => void;
  constructor(dir: string, changed: (t: Translator) => void) { this.dir = dir; this.changed = changed; }
  private get java() { return path.join(this.dir, "java", HOME, "bin", WIN ? "java.exe" : "java"); }
  get installed() { return existsSync(this.java) && have(this.dir, PROXY) && have(this.dir, HANDOVER); }
  status(): Translator { return { offered: this.offered, installed: this.installed, bytes: this.bytes, size: SIZE, reach: TRANSLATES.name }; }
  private say(bytes: number | null) { this.bytes = bytes; this.changed(this.status()); }

  async get(): Promise<void> {
    if (!this.offered) throw new Error("The translator works only on Macs with an Apple chip and on 64-bit Windows for now.");
    if (this.installed) return;
    if (this.stopping) throw new Error("The download is already under way.");
    const { signal } = (this.stopping = new AbortController()); let before = 0; this.say(0);
    try {
      for (const p of PARTS) { if (p !== JAVA || !existsSync(this.java)) await download(this.dir, p, (n) => this.say(before + n), signal, "the translator"); before += p.size; }
      this.say(SIZE);
      if (!existsSync(this.java)) {
        const fresh = path.join(this.dir, "java-new"); rmSync(fresh, { recursive: true, force: true }); mkdirSync(fresh, { recursive: true });
        // Windows has had its own tar, which also opens zip files, since 2018.
        await promisify(execFile)(WIN ? path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "/usr/bin/tar", ["xf", path.join(this.dir, JAVA.file), "-C", fresh]);
        rmSync(path.join(this.dir, "java"), { recursive: true, force: true }); renameSync(fresh, path.join(this.dir, "java")); rmSync(path.join(this.dir, JAVA.file), { force: true });
      }
    } catch (e) { throw signal.aborted ? new Error("Paused. What has arrived is kept.") : e; } finally { this.stopping = null; this.say(null); }
  }
  pause() { this.stopping?.abort(); }
  remove() { this.pause(); rmSync(this.dir, { recursive: true, force: true }); this.say(null); }

  /** Starts it for one world. It listens on this computer only. */
  async start(to: { host: string; port: number }): Promise<Running> {
    for (const p of [PROXY, HANDOVER]) if (createHash("sha256").update(readFileSync(path.join(this.dir, p.file))).digest("hex") !== p.sha256) { rmSync(path.join(this.dir, p.file), { force: true }); this.say(null); throw new Problem("translator-failed", "", `${p.file} was damaged`); }
    const dir = realpathSync(this.dir), work = path.join(dir, "work"), output: string[] = []; mkdirSync(path.join(work, "plugins"), { recursive: true }); mkdirSync(path.join(work, "tmp"), { recursive: true });
    copyFileSync(path.join(dir, HANDOVER.file), path.join(work, "plugins", HANDOVER.file));
    const port = await new Promise<number>((done, no) => { const s = net.createServer(); s.once("error", no); s.listen(0, "127.0.0.1", () => { const p = (s.address() as net.AddressInfo).port; s.close(() => done(p)); }); });
    const java = realpathSync(this.java), args = ["-Xmx512M", "-Djava.awt.headless=true", `-Djava.io.tmpdir=${path.join(work, "tmp")}`, `-Duser.home=${work}`, "-jar", path.join(dir, PROXY.file), "cli", "--bind-address", `127.0.0.1:${port}`, "--backend-address", `${to.host.includes(":") ? `[${to.host}]` : to.host}:${to.port}`, "--auth-method", "OPENAUTHMOD", "--log-ips", "false"];
    const [command, given] = WIN ? [java, args] : ["/usr/bin/sandbox-exec", ["-p", translatorProfile(dir), java, ...args]];
    const child = spawn(command, given, { cwd: work, env: bareEnv(path.join(work, "tmp")), windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    let over = false; const keep = (b: Buffer) => { for (const l of b.toString().replace(/\x1b\[[\d;]*m/g, "").split("\n")) if (l.trim()) output.push(l.slice(0, 400)); if (output.length > 200) output.splice(0, output.length - 200); };
    child.stdout.on("data", keep); child.stderr.on("data", keep); child.on("exit", () => { over = true; }); child.on("error", (e) => { over = true; output.push(e.message); });
    const stop = () => { if (!over) child.kill("SIGKILL"); }, end = Date.now() + 30_000;
    while (!over && Date.now() < end) { if (await new Promise<boolean>((r) => { const s = net.connect(port, "127.0.0.1"); s.once("connect", () => { s.destroy(); r(true); }); s.once("error", () => r(false)); })) return { port, output, stop }; await new Promise((r) => setTimeout(r, 200)); }
    stop(); throw new Problem("translator-failed", "", output.slice(-4).join(" "));
  }
}
