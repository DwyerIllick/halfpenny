import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, realpathSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import type { Ending } from "./explain.ts";

const SANDBOX = "/usr/bin/sandbox-exec";
const quote = (s: string) => `"${s.replace(/[\\"]/g, "\\$&")}"`;
const real = (p: string) => { try { return realpathSync.native(p); } catch { return p; } };

/**
 * What macOS itself lets the companion's process do, whatever code runs in it: read its own program and data, write
 * only its data, start no program, and talk to one port on this computer, which leads to the game server.
 */
export function sandboxProfile(o: { program: string; app: string; agent: string; data: string; port: number }): string {
  return `(version 1)
(allow default)
(deny process-exec*)
(allow process-exec* (literal ${quote(real(o.program))}))
(deny process-fork)
(deny file-write*)
(allow file-write* (subpath ${quote(real(o.data))}) (literal "/dev/null") (literal "/dev/dtracehelper"))
(deny file-read-data (subpath "/Users") (subpath "/Volumes") (subpath "/private/var/folders") (subpath "/private/tmp") (subpath "/Library/Keychains"))
(allow file-read-data (subpath ${quote(real(o.app))}) (subpath ${quote(real(o.agent))}) (subpath ${quote(real(o.data))}))
(deny network*)
(allow network-outbound (remote tcp "localhost:${o.port}"))
(deny appleevent-send)
(deny lsopen)
(deny signal)
(allow signal (target self))
(deny mach-lookup (global-name "com.apple.SecurityServer") (global-name "com.apple.securityd.xpc") (global-name "com.apple.pasteboard.1") (global-name "com.apple.tccd") (global-name "com.apple.tccd.system") (global-name "com.apple.windowserver.active"))
`;
}

/**
 * The same idea where there is no macOS sandbox: Node's own limits, which the companion's code can't lift. It may read its own program
 * and data, write only its data, load no machine code and start no program. A thread
 * could shed the limits, so agent/src/start.js lets only the agent's own files run in one. They don't limit the network.
 */
export const nodeLimits = (o: { agent: string; data: string }) => ["--permission", `--allow-fs-read=${path.join(real(o.agent), path.sep)}*`, `--allow-fs-read=${path.join(real(o.data), path.sep)}*`, `--allow-fs-write=${path.join(real(o.data), path.sep)}*`, "--allow-worker", "--disable-warning=SecurityWarning"];
/** What a program needs from Windows to start at all. None of it says who the person is. */
const WINDOWS = ["SystemRoot", "windir", "SystemDrive", "NUMBER_OF_PROCESSORS", "PROCESSOR_ARCHITECTURE"];
export function bareEnv(tmp: string): Record<string, string> {
  if (process.platform !== "win32") return { PATH: "/usr/bin:/bin", LANG: "en_US.UTF-8", TMPDIR: tmp };
  return { ...Object.fromEntries(WINDOWS.flatMap((k) => (process.env[k] ? [[k, process.env[k]!]] : []))), PATH: path.join(process.env.SystemRoot ?? "C:\\Windows", "System32"), TEMP: tmp, TMP: tmp };
}

/** Passes the companion's connection on to the one server it was sent to. */
async function passage(host: string, port: number, onProblem: (e: Error) => void): Promise<{ port: number; close(): void }> {
  const open = new Set<net.Socket>();
  const server = net.createServer((inside) => {
    if (open.size) { inside.destroy(); return; }
    const outside = net.connect(port, host);
    for (const [a, b] of [[inside, outside], [outside, inside]] as const) {
      open.add(a); a.setNoDelay(true); a.pipe(b);
      a.on("close", () => { open.delete(a); b.destroy(); });
    }
    inside.on("error", () => {});
    outside.on("error", onProblem);
  });
  await new Promise<void>((done, fail) => { server.once("error", fail); server.listen(0, "127.0.0.1", done); });
  return { port: (server.address() as net.AddressInfo).port, close() { server.close(); for (const s of open) s.destroy(); } };
}

export interface CompanionOptions {
  /** The program that runs it: this app's own, working as Node. */
  program: string;
  agent: string;
  data: string;
  host: string;
  port: number;
  /** Passed to the companion as they are. See agent/src/settings.js. */
  settings: object;
  onMessage(m: any): void;
  onEnd(e: Ending): void;
  env?: Record<string, string>;
}

/** The companion's own process. A crash or an endless loop in there leaves the app alone, and is noticed here. */
export class Companion {
  readonly sandboxed: boolean;
  private readonly child: ChildProcess;
  private readonly way: { close(): void };
  private readonly beat: NodeJS.Timeout;
  private heard = Date.now();
  private joined = false;
  private ended: Ending | null = null;
  private netProblem = "";
  /** The last lines it printed, for problem reports. Kept in memory only. */
  readonly output: string[] = [];

  static async start(o: CompanionOptions): Promise<Companion> {
    mkdirSync(o.data, { recursive: true });
    let problem = "";
    const way = await passage(o.host, o.port, (e) => { problem = `${(e as NodeJS.ErrnoException).code ?? ""} ${e.message}`; });
    return new Companion(o, way, () => problem);
  }

  private constructor(o: CompanionOptions, way: { port: number; close(): void }, problem: () => string) {
    this.way = way;
    const args = ["--max-old-space-size=1600", path.join(o.agent, "src/start.js")];
    this.sandboxed = process.platform === "darwin" && existsSync(SANDBOX) && !process.env.SUITE_NODE_LIMITS;
    // the program sits inside "Name.app", next to the libraries it needs
    const app = /^(.*?\.app)\//.exec(real(o.program))?.[1] ?? path.dirname(path.dirname(real(o.program)));
    const profile = sandboxProfile({ program: o.program, app, agent: o.agent, data: o.data, port: way.port });
    const [command, given] = this.sandboxed ? [SANDBOX, ["-p", profile, real(o.program), ...args]] : [o.program, [...nodeLimits(o), ...args]];
    // nothing of the user's environment goes along
    this.child = spawn(command, given, { cwd: real(o.data), env: { ELECTRON_RUN_AS_NODE: "1", ...bareEnv(real(o.data)), ...o.env }, windowsHide: true, stdio: ["ignore", "pipe", "pipe", "ipc"], serialization: "advanced" });
    const keep = (b: Buffer) => { for (const l of b.toString().split("\n")) if (l.trim()) this.output.push(l.slice(0, 500)); if (this.output.length > 400) this.output.splice(0, this.output.length - 400); };
    this.child.stdout!.on("data", keep); this.child.stderr!.on("data", keep);
    this.child.on("message", (m: any) => {
      this.heard = Date.now();
      if (m?.type === "ready") this.send({ type: "start", settings: { ...o.settings, host: o.host, port: o.port, through: way.port } });
      else if (m?.type === "ended") this.ended ??= { kind: m.kind, reason: String(m.reason ?? ""), joined: !!m.joined };
      else { if (m?.type === "joined") this.joined = true; if (m?.type !== "pong") o.onMessage(m); }
    });
    this.child.on("error", (e) => { this.ended ??= { kind: "crash", reason: e.message, joined: false }; finish(); });
    let over = false;
    const finish = () => {
      if (over) return; over = true;
      clearInterval(this.beat); this.way.close();
      const e = this.ended ?? { kind: "exit", reason: this.output.slice(-3).join(" "), joined: this.joined };
      this.netProblem = problem();
      // the real reason for a closed connection is known on this side of it
      o.onEnd(this.netProblem && ["end", "error"].includes(e.kind) ? { ...e, kind: "error", reason: this.netProblem } : e);
    };
    this.child.on("exit", finish);
    this.beat = setInterval(() => {
      this.send({ type: "ping" });
      if (Date.now() - this.heard > (this.joined ? 15_000 : 60_000)) { this.ended ??= { kind: "hung", reason: "", joined: this.joined }; this.kill(); }
    }, 3000);
  }

  get pid() { return this.child.pid; }
  send(m: object) { if (this.child.connected) this.child.send(m, () => {}); }
  /** Lets it say goodbye to the server, then makes sure. */
  async leave(): Promise<void> {
    if (this.child.exitCode !== null || this.child.signalCode) return;
    this.ended ??= { kind: "left", reason: "", joined: this.joined };
    const gone = new Promise<void>((r) => this.child.once("exit", () => r()));
    this.send({ type: "leave" });
    const timer = setTimeout(() => this.kill(), 2500);
    await gone; clearTimeout(timer);
  }
  kill() { this.child.kill("SIGKILL"); }
}
