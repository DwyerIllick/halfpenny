import dgram from "node:dgram";
import { networkInterfaces } from "node:os";

export interface LanWorld { name: string; host: string; port: number; here: boolean; seen: number }
const GROUP = "224.0.2.60", PORT = 4445, GONE_AFTER = 8000;

/** Minecraft announces an open world as "[MOTD]Alex - New World[/MOTD][AD]51234[/AD]". */
export function parseAnnouncement(text: string): { name: string; port: number } | null {
  const port = Number(/\[AD\](?:[^[\]]*:)?(\d{2,5})\[\/AD\]/.exec(text)?.[1]);
  if (!port || port > 65535) return null;
  const name = (/\[MOTD\]([\s\S]*?)\[\/MOTD\]/.exec(text)?.[1] ?? "").replace(/§./g, "").replace(/[\p{Cc}]/gu, "").trim().slice(0, 80);
  return { name: name || "A world on this network", port };
}

const own = () => new Set(Object.values(networkInterfaces()).flat().map((i) => i?.address).filter(Boolean));

/** Listens for worlds opened to the local network, on this computer or another one. */
export class LanListener {
  private socket: dgram.Socket | null = null;
  private timer: NodeJS.Timeout | null = null;
  private readonly worlds = new Map<string, LanWorld>();
  private last = "";
  private readonly onChange: (worlds: LanWorld[]) => void;
  problem = "";
  constructor(onChange: (worlds: LanWorld[]) => void) { this.onChange = onChange; }

  list(now = Date.now()) {
    for (const [k, w] of this.worlds) if (now - w.seen > GONE_AFTER) this.worlds.delete(k);
    return [...this.worlds.values()].sort((a, b) => Number(b.here) - Number(a.here) || a.name.localeCompare(b.name));
  }
  heard(text: string, from: string, now = Date.now()) {
    const w = parseAnnouncement(text);
    if (!w) return;
    const here = own().has(from), host = here ? "127.0.0.1" : from;
    // the same world can be heard through several network connections
    this.worlds.set(`${host}:${w.port}`, { ...w, host, here, seen: now });
    this.tell(now);
  }
  private tell(now = Date.now()) {
    const list = this.list(now), key = JSON.stringify(list.map((w) => [w.name, w.host, w.port]));
    if (key !== this.last) { this.last = key; this.onChange(list); }
  }
  start(port = PORT) {
    if (this.socket) return;
    const s = (this.socket = dgram.createSocket({ type: "udp4", reuseAddr: true }));
    s.on("message", (m, from) => this.heard(m.toString("utf8"), from.address));
    // another program can hold the port for a while, and a network can go away: it is tried again
    s.on("error", (e) => { this.problem = e.message; this.stop(); this.again = setTimeout(() => this.start(port), 15_000); this.again.unref?.(); });
    s.bind(port, () => {
      this.join(s);
    });
    let round = 0;
    // a Wi-Fi network joined later has to be listened to as well
    this.timer = setInterval(() => { this.tell(); if (++round % 10 === 0 && this.socket === s) this.join(s); }, 2000);
  }
  private readonly on = new Set<string>();
  private join(s: dgram.Socket) {
    const now = Object.values(networkInterfaces()).flat().filter((i) => i?.family === "IPv4").map((i) => i!.address);
    for (const a of this.on) if (a && !now.includes(a)) this.on.delete(a);
    for (const address of [undefined, ...now]) if (!this.on.has(address ?? "")) try { s.addMembership(GROUP, address); this.on.add(address ?? ""); } catch { /* that connection has no multicast, or it is on already */ }
    this.problem = this.on.size ? "" : "This computer isn't on a network that can be listened to.";
  }
  private again: NodeJS.Timeout | undefined;
  stop() { clearTimeout(this.again); this.on.clear(); if (this.timer) clearInterval(this.timer); this.timer = null; try { this.socket?.close(); } catch { /* closed already */ } this.socket = null; }
}
