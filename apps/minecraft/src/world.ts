import { promises as dns } from "node:dns";
import { createRequire } from "node:module";
import net from "node:net";
import path from "node:path";
import { domainToASCII } from "node:url";

export type Code = "no-address" | "needs-translator" | "translator-failed" | "refused" | "silent" | "unreachable" | "not-minecraft" | "too-new" | "too-old" | "snapshot" | "same-account" | "needs-account" | "realm-needs-account" | "realm-closed"
  | "no-java" | "busy" | "microsoft-down" | "offline" | "no-xbox" | "child" | "region" | "age" | "xbox-banned" | "sign-in-expired" | "code-expired" | "multiplayer-off";
/** Something that went wrong at a known point, so the advice can be exact. `about` fills in the message. */
export class Problem extends Error { readonly code: Code; readonly about: string; constructor(code: Code, about = "", why = "") { super(why || code); this.code = code; this.about = about; } }

export interface World { host: string; port: number; motd: string; label: string; protocol: number; players: number; max: number; names: string[] }
export interface Found extends World { version: string; /** It has to go through the translator, because the world is newer than the companion. */ translate: boolean }

/** "play.example.org", "play.example.org:25570" or "[::1]:25565". */
export function parseAddress(text: string, port?: number): { host: string; port: number } {
  let t = text.trim().replace(/^["'“”‘’]+|["'“”‘’.,;]+$/g, "").replace(/^\w+:\/\//, "").replace(/[/?#].*$/, "").trim();
  // "192.168.1.20 25570", "host : 25570" and "host port 25570" are all meant the same way
  t = t.replace(/\s*[:：]\s*/g, ":").replace(/^(\S+?)(?:\s*,\s*|\s+)(?:port\s*:?\s*)?(\d{1,5})$/i, (_, h, n) => (net.isIPv6(h) ? `[${h}]:${n}` : `${h.replace(/:$/, "")}:${n}`));
  if (/[^\x00-\x7f]/.test(t)) t = t.replace(/^[^:]+/, (h) => domainToASCII(h));
  const m = /^\[([\da-f:.]+)\](?::(\d+))?$/i.exec(t) ?? (net.isIPv6(t) ? [t, t, undefined] : /^([a-z0-9_](?:[a-z0-9_.-]{0,250}[a-z0-9])?)(?::(\d+))?$/i.exec(t));
  if (!m) throw new Error("That doesn't look like a server address. It should be a name such as play.example.org, or numbers such as 192.168.1.20.");
  const n = m[2] ? Number(m[2]) : port ?? 25565;
  if (!Number.isInteger(n) || n < 1 || n > 65535) throw new Error("The port must be a number between 1 and 65535.");
  return { host: m[1]!, port: n };
}
export const isPrivate = (host: string) => /^(localhost$|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|::1$|f[cd][\da-f]{2}:|fe80:)/i.test(host) || /\.(local|lan|home)$/i.test(host);

const loader = (agent: string) => createRequire(path.join(agent, "package.json"));
/** The description can be plain text or nested pieces. */
const words = (d: any): string => (d == null ? "" : typeof d === "string" ? d : Array.isArray(d) ? d.map(words).join("") : `${d.text ?? ""}${words(d.extra)}`);
const tidy = (s: string, max: number) => s.replace(/§./g, "").replace(/[\p{Cc}\s]+/gu, " ").trim().slice(0, max);

/** Asks a server what it is, the way Minecraft's own server list does. Doesn't join. */
export async function ping(agent: string, host: string, port: number, ms = 8000): Promise<World> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error("no answer")), ms); });
  try {
    const info: any = await Promise.race([loader(agent)("minecraft-protocol").ping({ host, port, closeTimeout: ms, noPongTimeout: Math.min(ms, 2000) }), late]);
    if (!info?.version || !Number.isFinite(Number(info.version.protocol))) throw new Error("no version in the answer");
    return { host, port, motd: tidy(words(info.description), 80), label: tidy(String(info.version.name ?? ""), 60), protocol: Number(info.version.protocol), players: Number(info.players?.online) || 0, max: Number(info.players?.max) || 0, names: Array.isArray(info.players?.sample) ? info.players.sample.map((p: any) => String(p?.name ?? "")).slice(0, 100) : [] };
  } finally { clearTimeout(timer); }
}
function reach(host: string, port: number, ms = 6000): Promise<void> {
  return new Promise((done, no) => {
    const s = net.connect(port, host), stop = (e?: Problem) => { s.destroy(); if (e) no(e); else done(); };
    s.setTimeout(ms, () => stop(new Problem("silent", `${host}, port ${port}`)));
    s.once("connect", () => stop());
    s.once("error", (err: any) => { const code = String(err.code ?? err.errors?.[0]?.code ?? ""); stop(new Problem(code === "ECONNREFUSED" ? "refused" : /UNREACH|EHOSTDOWN|EPERM|EACCES|ENETDOWN/.test(code) ? "unreachable" : "silent", `${host}, port ${port}`, `${code} ${err.message}`)); });
  });
}

/** The newest version the translator knows. */
export const TRANSLATES = { name: "26.4.1", protocol: 779 };
export type Step = "address" | "world" | "version";
/** Finds the server behind an address and which version of Minecraft it runs. `at` hears about each finished step. */
export async function lookUp(agent: string, to: { host: string; port: number }, o: { version?: string; translator?: "ready" | "missing"; done?(s: Step, text: string): void } = {}): Promise<Found> {
  let { host, port } = to;
  if (!net.isIP(host) && host !== "localhost") {
    if (port === 25565) { const srv = await dns.resolveSrv(`_minecraft._tcp.${host}`).catch(() => []); const first = srv.sort((a, b) => a.priority - b.priority || b.weight - a.weight).find((s) => s.name && s.name !== "."); if (first) ({ name: host, port } = first); }
    await dns.lookup(host).catch((e) => { throw new Problem("no-address", host, e.code); });
  }
  await reach(host, port); o.done?.("address", `Something answers at ${host}, port ${port}.`);
  const w = await ping(agent, host, port).catch((e: Error) => { throw new Problem("not-minecraft", `${host}, port ${port}`, e.message); });
  o.done?.("world", w.motd ? `It is a Minecraft world called “${w.motd}”.` : "It is a Minecraft world.");
  let version = o.version && versions(agent).includes(o.version) ? o.version : "", translate = false;
  if (!version) try { version = versionFor(loader(agent), w.protocol, w.label); }
  catch (e) {
    if (!(e instanceof Problem && e.code === "too-new") || w.protocol > TRANSLATES.protocol || !o.translator) throw e;
    if (o.translator === "missing") throw new Problem("needs-translator", w.label);
    version = versions(agent).at(-1)!; translate = true;
  }
  o.done?.("version", o.version && version === o.version ? `The companion will use version ${version}, which you chose. The world says it runs ${w.label || "an unnamed version"}.` : translate ? `It runs ${w.label}. The companion plays ${version}, and the translator turns one into the other.` : `It runs ${w.label || version}, which the companion can play.`);
  return { ...w, version, translate };
}

/** Versions the companion's body was tested with, oldest first. */
export function versions(agent: string): string[] { return loader(agent)("mineflayer").testedVersions; }
export function versionFor(load: NodeJS.Require, protocol: number, name: string): string {
  const data = load("minecraft-data"), known: any[] = data.postNettyVersionsByProtocolVersion.pc[protocol] ?? [];
  const tested: string[] = load("mineflayer").testedVersions, label = tidy(name, 60) || "an unknown version";
  const last = data.versionsByMinecraftVersion.pc[tested.at(-1)!]?.version ?? Infinity;
  const usable = known.filter((v) => v.releaseType === "release" || !v.releaseType || known.length === 1).map((v) => v.minecraftVersion).filter((v) => { try { return !!data(v)?.version; } catch { return false; } });
  const pick = usable.find((v) => tested.includes(v)) ?? usable[0];
  if (protocol >= 0x40000000) throw new Problem("snapshot", label);
  if (protocol > last) throw new Problem("too-new", label);
  if (!pick || protocol < 47) throw new Problem("too-old", label);
  return pick;
}
