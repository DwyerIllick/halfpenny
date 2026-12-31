export interface Usage { fiveHour: number | null; sevenDay: number | null; resetsAt: number | null }
export type RunEvent =
  | { type: "text"; text: string }
  | { type: "thinking" }
  /** Other answers are being written, so this one waits its turn. Comes from the app, not from Claude. */
  | { type: "waiting" }
  | { type: "search"; query: string }
  | { type: "read"; url: string }
  | { type: "sources"; urls: string[] }
  | { type: "edit"; file: string }
  /** Claude uses one of the app's own tools. `text` is what to tell the reader, if anything. */
  | { type: "action"; name: string; args: any; text?: string }
  | { type: "usage"; usage: Usage }
  | { type: "done"; text: string; sessionId: string | null; durationMs: number }
  | { type: "error"; kind: ErrorKind; message: string };
export type ErrorKind = "limit" | "signed-out" | "timeout" | "stopped" | "failed";

type Json = Record<string, any>;

/** Turns one line of Claude Code's streaming output into events the apps can show. Unknown lines are ignored. */
export function parseLine(line: string): RunEvent[] {
  let d: Json;
  try { d = JSON.parse(line); } catch { return []; }
  if (!d || typeof d !== "object") return [];
  switch (d.type) {
    case "stream_event": {
      if (d.parent_tool_use_id) return [];
      const e = d.event ?? {};
      if (e.type === "content_block_start" && e.content_block?.type === "thinking") return [{ type: "thinking" }];
      if (e.type === "content_block_delta" && e.delta?.type === "text_delta") return [{ type: "text", text: e.delta.text }];
      return [];
    }
    case "assistant":
      return (d.message?.content ?? []).flatMap((b: Json): RunEvent[] => {
        if (b.type !== "tool_use") return [];
        if (b.name === "WebSearch" && b.input?.query) return [{ type: "search", query: String(b.input.query) }];
        if (b.name === "WebFetch" && b.input?.url) return [{ type: "read", url: String(b.input.url) }];
        if ((b.name === "Edit" || b.name === "Write") && b.input?.file_path) return [{ type: "edit", file: String(b.input.file_path).split(/[\\/]/).pop()! }];
        if (String(b.name).startsWith("mcp__app__")) return [{ type: "action", name: String(b.name).slice(10), args: b.input ?? {} }];
        return [];
      });
    case "user": {
      const urls = (Array.isArray(d.message?.content) ? d.message.content : []).flatMap((b: Json) => {
        const text = typeof b.content === "string" ? b.content : JSON.stringify(b.content ?? "");
        return b.type === "tool_result" ? [...text.matchAll(/"url":\s*"(https?:\/\/[^"\\]+)"/g)].map((m) => m[1] as string) : [];
      });
      return urls.length ? [{ type: "sources", urls: [...new Set<string>(urls)] }] : [];
    }
    case "rate_limit_event": {
      const w = d.rate_limit_info?.unifiedWindows ?? {};
      return [{ type: "usage", usage: { fiveHour: w.five_hour?.utilization ?? null, sevenDay: w.seven_day?.utilization ?? null, resetsAt: d.rate_limit_info?.resetsAt ?? null } }];
    }
    case "result": {
      const text = String(d.result ?? "");
      if (d.is_error || d.subtype !== "success") return [{ type: "error", kind: errorKind(text || String(d.errors ?? d.subtype)), message: text || "Claude stopped before finishing." }];
      return [{ type: "done", text, sessionId: d.session_id ?? null, durationMs: d.duration_ms ?? 0 }];
    }
    default:
      return [];
  }
}

export function errorKind(message: string): ErrorKind {
  if (/\b(usage|rate|session|weekly|5-hour) limit|limit reached|hit your .*limit/i.test(message)) return "limit";
  if (/\/login|not logged in|authenticat|invalid api key|oauth/i.test(message)) return "signed-out";
  return "failed";
}
