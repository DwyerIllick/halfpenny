import { execFile } from "node:child_process";
import { childEnv, locateClaude } from "./locate.ts";

export type ClaudeStatus =
  | { state: "not-installed" }
  | { state: "signed-out"; path: string }
  | { state: "ready"; path: string; plan: string | null; usesPlan: boolean }
  | { state: "error"; path: string; message: string };

/** Asks Claude Code itself whether it is signed in. The email and organization it returns are deliberately dropped. */
export function claudeStatus(bin: string | null = locateClaude()): Promise<ClaudeStatus> {
  if (!bin) return Promise.resolve({ state: "not-installed" });
  return new Promise((resolve) => {
    execFile(bin, ["auth", "status"], { env: childEnv("plan"), timeout: 15_000, windowsHide: true }, (err, stdout) => {
      try {
        const s = JSON.parse(stdout) as { loggedIn?: boolean; authMethod?: string; subscriptionType?: string };
        if (!s.loggedIn) return resolve({ state: "signed-out", path: bin });
        resolve({ state: "ready", path: bin, plan: s.subscriptionType ?? null, usesPlan: s.authMethod === "claude.ai" });
      } catch {
        resolve({ state: "error", path: bin, message: err?.message ?? "Claude Code gave an unreadable answer." });
      }
    });
  });
}
