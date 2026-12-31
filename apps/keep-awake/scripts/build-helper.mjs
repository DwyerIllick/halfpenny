// Puts the small helper that Claude Code runs into out/: a shell script on a Mac, a tiny program on Windows.
import { chmodSync, cpSync, mkdirSync, rmSync } from "node:fs"; import path from "node:path"; import { fileURLToPath } from "node:url";
const at = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url)); rmSync(at("out"), { recursive: true, force: true }); mkdirSync(at("out"));
if (process.platform === "win32") {
  const { cl } = await import("../../../scripts/msvc.mjs");
  cl(["/nologo", "/O1", "/MT", "/W3", "/WX", `/Fe${path.join(at("out"), "claude-working.exe")}`, `/Fo${path.join(at("out"), "x.obj")}`, at("native-windows/claude-working.c"), "advapi32.lib", "powrprof.lib", "/link", "/SUBSYSTEM:CONSOLE"], at("out")); rmSync(at("out/x.obj"), { force: true });
} else { cpSync(at("src/claude-working.sh"), at("out/claude-working.sh")); chmodSync(at("out/claude-working.sh"), 0o755); }
