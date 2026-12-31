import { randomBytes, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

/** Something Claude may do in the app while it answers, such as opening a report. It can do nothing that isn't on this list. */
export interface AppTool {
  /** Lower case with underscores, such as "open_report". */
  name: string;
  /** Tells Claude when to use it and what it gives back. */
  description: string;
  /** JSON Schema of the arguments: an object. Check every argument in run() all the same. */
  input: { type: "object"; properties: Record<string, unknown>; required?: string[] };
  /** What the reader sees while it happens, such as "Opening Apple's annual report". Leave it out to show nothing. */
  label?(args: any): string;
  /** Does it and says in words what happened. Throw an Error to tell Claude what went wrong and what to try instead. */
  run(args: any, signal: AbortSignal): Promise<string> | string;
}
export const SERVER = "app", toolName = (name: string) => `mcp__${SERVER}__${name}`;
const LONGEST = 60_000, MOST = 200_000;

/**
 * Offers the tools to one run of Claude Code over MCP (Model Context Protocol, the standard way to give Claude tools), on this
 * computer only and with a password made for that run. close() ends it.
 */
export async function serveTools(tools: AppTool[], signal?: AbortSignal): Promise<{ config: object; close(): void }> {
  const pass = randomBytes(24).toString("hex"), want = Buffer.from(`Bearer ${pass}`), over = new AbortController();
  const stop = () => over.abort(); signal?.addEventListener("abort", stop, { once: true });
  const call = async (p: any) => {
    const tool = tools.find((t) => t.name === p?.name), say = (text: string, isError = false) => ({ content: [{ type: "text", text: text.slice(0, MOST) }], ...(isError ? { isError } : {}) });
    if (!tool) return say("There is no such tool.", true);
    let timer: NodeJS.Timeout | undefined;
    try {
      const args = p.arguments && typeof p.arguments === "object" ? p.arguments : {}, late = new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error("The app took too long to do that.")), LONGEST); over.signal.addEventListener("abort", () => no(new Error("Stopped.")), { once: true }); });
      late.catch(() => {});
      return say(await Promise.race([Promise.resolve().then(() => tool.run(args, over.signal)), late]) || "Done.");
    } catch (e) { return say(e instanceof Error ? e.message : String(e), true); } finally { clearTimeout(timer); }
  };
  const answer = async (m: any) => {
    if (m?.id === undefined || m?.id === null) return null; // a notice, which needs no answer
    const ok = (result: object) => ({ jsonrpc: "2.0", id: m.id, result });
    if (m.method === "initialize") return ok({ protocolVersion: String(m.params?.protocolVersion ?? "2025-06-18"), capabilities: { tools: {} }, serverInfo: { name: SERVER, version: "1" } });
    if (m.method === "ping") return ok({});
    if (m.method === "tools/list") return ok({ tools: tools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.input })) });
    if (m.method === "tools/call") return ok(await call(m.params));
    return { jsonrpc: "2.0", id: m.id, error: { code: -32601, message: "Not available." } };
  };
  const server = createServer((req, res) => {
    const given = Buffer.from(req.headers.authorization ?? "");
    // A web page can't get in: it doesn't know the password, and a browser says where a request comes from.
    if (given.length !== want.length || !timingSafeEqual(given, want) || req.headers.origin) { res.writeHead(403).end(); return; }
    if (req.method !== "POST") { res.writeHead(405).end(); return; }
    let body = ""; req.setEncoding("utf8");
    req.on("data", (d) => { body += d; if (body.length > 1e6) req.destroy(); });
    req.on("end", () => void (async () => {
      let m: any; try { m = JSON.parse(body); } catch { res.writeHead(400).end(); return; }
      const out = Array.isArray(m) ? (await Promise.all(m.map(answer))).filter(Boolean) : await answer(m);
      if (!out || (Array.isArray(out) && !out.length)) { res.writeHead(202).end(); return; }
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(out));
    })().catch(() => { if (!res.headersSent) res.writeHead(500); res.end(); }));
  });
  await new Promise<void>((ok, no) => { server.once("error", no); server.listen(0, "127.0.0.1", ok); });
  server.unref();
  return {
    config: { mcpServers: { [SERVER]: { type: "http", url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`, headers: { Authorization: `Bearer ${pass}` } } } },
    close() { over.abort(); signal?.removeEventListener("abort", stop); server.close(); server.closeAllConnections(); },
  };
}
