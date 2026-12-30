import { locateClaude } from "./locate.ts";

/**
 * A small script, shown in an ordinary terminal window, that installs Claude Code with Anthropic's own installer if it is missing
 * and then lets Claude Code ask the person to sign in. The app never sees the sign-in; it only asks afterwards whether it worked.
 */
export function connectScript(bin: string | null = locateClaude(), platform = process.platform): { name: string; text: string } {
  if (platform === "win32") {
    return { name: "connect-claude.cmd", text: ["@echo off", "chcp 65001 >nul", "title Connect Claude", "echo.", ...(bin ? [`set "CLAUDE=${bin.replace(/%/g, "%%")}"`] : [
      "echo   Installing Claude Code from Anthropic. This takes a minute or two.", "echo.",
      'powershell -NoProfile -ExecutionPolicy Bypass -Command "irm https://claude.ai/install.ps1 | iex"',
      'set "CLAUDE=%USERPROFILE%\\.local\\bin\\claude.exe"',
'if not exist "%CLAUDE%" ( echo. & echo   The installation did not finish. Check your internet connection, close this window and try again. & echo. & pause & exit /b 1 )']),
      "echo   Your browser opens next, so you can sign in to Claude.", "echo.", '"%CLAUDE%" auth login',
      "echo.", "echo   When you are signed in, you can close this window and go back to the app.", "echo.", "pause", ""].join("\r\n") };
  }
  const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
  return { name: "connect-claude.command", text: ["#!/bin/bash", "clear", "echo", ...(bin ? [`CLAUDE=${q(bin)}`] : [
    'echo "  Installing Claude Code from Anthropic. This takes a minute or two."', "echo",
    "curl -fsSL https://claude.ai/install.sh | bash", 'CLAUDE="$HOME/.local/bin/claude"',
    `if [ ! -x "$CLAUDE" ]; then echo; echo "  The installation didn't finish. Check your internet connection, close this window and try again."; exit 1; fi`]),
    'echo "  Your browser opens next, so you can sign in to Claude."', "echo", '"$CLAUDE" auth login',
    "echo", 'echo "  When you are signed in, you can close this window and go back to the app."', ""].join("\n") };
}
