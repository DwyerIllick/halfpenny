import { execFile } from "node:child_process";
import path from "node:path";
import { ping, type World } from "./world.ts";

export interface LocalWorld { name: string; host: string; port: number; version: string; protocol: number }

/** Ports on which a Java program on this Mac takes connections. Minecraft is one, whichever launcher started it. */
export function javaPorts(run: typeof list = list): Promise<number[]> { return run().then((out) => { const ports = new Set<number>(); let java = false; for (const l of out.split("\n")) { if (l[0] === "c") java = /java|minecraft/i.test(l); else if (java && l[0] === "n") { const p = Number(/:(\d+)$/.exec(l)?.[1]); if (p > 1023) ports.add(p); } } return [...ports].slice(0, 12); }); }
const WIN = process.platform === "win32", tool = (name: string) => path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", name);
const run = (bin: string, args: string[]) => new Promise<string>((done) => { execFile(bin, args, { timeout: 5000, maxBuffer: 4e6, windowsHide: true }, (_, out) => done(out ?? "")); });
/** The same answer from the two programs Windows has for it: which programs are Java, and which ports each program listens on. */
export function windowsPorts(tasks: string, connections: string): number[] {
  const java = new Set([...tasks.matchAll(/^"(?:javaw?|minecraft[^"]*)\.exe","(\d+)"/gim)].map((m) => m[1])), ports = new Set<number>();
  // A listening line ends with a far address of port 0. The word for "listening" depends on the language of Windows.
  for (const m of connections.matchAll(/^\s*TCP\s+\S+:(\d+)\s+\S+:0\s+\S+\s+(\d+)\s*$/gm)) if (java.has(m[2]!)) ports.add(Number(m[1]));
  return [...ports];
}
const list = () => run(process.platform === "darwin" ? "/usr/sbin/lsof" : "lsof", ["-nP", "-iTCP", "-sTCP:LISTEN", "-Fcn"]);
const here = async () => (WIN ? windowsPorts(...(await Promise.all([run(tool("tasklist.exe"), ["/FO", "CSV", "/NH"]), run(tool("NETSTAT.EXE"), ["-ano"])]))) : javaPorts());

/** Finds worlds open on this computer, even when the game's own announcement doesn't get through. It asks each one what it is and doesn't join. */
export async function findHere(agent: string, only = process.env.SUITE_TEST_PORTS): Promise<LocalWorld[]> {
  const ports = only != null ? only.split(",").map(Number).filter(Boolean) : await here();
  const all = await Promise.all(ports.map(async (port): Promise<LocalWorld | null> => { try { const w: World = await ping(agent, "127.0.0.1", port, 1500); return { name: w.motd || "A world on this computer", host: "127.0.0.1", port, version: w.label, protocol: w.protocol }; } catch { return null; } }));
  return all.filter((w): w is LocalWorld => !!w).sort((a, b) => a.name.localeCompare(b.name));
}
