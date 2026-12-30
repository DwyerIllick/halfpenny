import { accessSync, constants } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

/** Apps opened from the Dock don't get the terminal's PATH, so the usual install folders are checked too. */
export function candidatePaths(env: NodeJS.ProcessEnv = process.env, platform = process.platform, home = homedir()): string[] {
  const win = platform === "win32";
  const p = win ? path.win32 : path.posix;
  const names = win ? ["claude.exe"] : ["claude"];
  const dirs = [
    ...(env.PATH ?? env.Path ?? "").split(win ? ";" : ":").filter(Boolean),
    p.join(home, ".local", "bin"),
    p.join(home, ".claude", "local"),
    ...(win
      ? [env.LOCALAPPDATA && p.join(env.LOCALAPPDATA, "Microsoft", "WinGet", "Links"), env.APPDATA && p.join(env.APPDATA, "npm", "node_modules", "@anthropic-ai", "claude-code", "bin")].filter((d): d is string => !!d)
      : ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"]),
  ];
  return [...new Set(dirs.flatMap((d) => names.map((n) => p.join(d, n))))];
}

/** Finds the copy of Claude Code the user installed themselves. We never bundle or modify it. */
export function locateClaude(paths = candidatePaths()): string | null {
  if (process.env.SUITE_NO_CLAUDE) return null; // lets a test see the app as somebody without Claude does
  for (const p of paths) {
    try {
      accessSync(p, constants.X_OK);
      return p;
    } catch {
      /* not here */
    }
  }
  return null;
}

const BILLED_ELSEWHERE = /^(ANTHROPIC_(API_KEY|AUTH_TOKEN|BASE_URL)|CLAUDE_CODE_USE_(?!POWERSHELL_TOOL).+)$/i;

/** Settings on this computer that would make Claude Code bill something other than the user's plan. */
export function billingOverrides(env: NodeJS.ProcessEnv = process.env): string[] {
  return Object.keys(env).filter((k) => BILLED_ELSEWHERE.test(k) && env[k]?.trim());
}

/** "plan" ignores API-key settings so nobody is billed by surprise. "inherit" is for users who choose their own API key. */
export type Billing = "plan" | "inherit";
export function childEnv(billing: Billing, env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const out = { ...env };
  if (billing === "plan") for (const k of billingOverrides(env)) delete out[k];
  // Set when launched from inside another Claude Code session; the child is its own session.
  delete out.CLAUDECODE;
  return out;
}
