// Runs Microsoft's C++ compiler, which only answers inside the environment that its own script sets up.
import { execFileSync } from "node:child_process"; import { existsSync, mkdtempSync, writeFileSync } from "node:fs"; import { tmpdir } from "node:os"; import path from "node:path";
export function visualStudio() {
  const where = path.join(process.env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)", "Microsoft Visual Studio", "Installer", "vswhere.exe"); if (!existsSync(where)) throw new Error("This needs Microsoft's C++ build tools.");
  return execFileSync(where, ["-latest", "-products", "*", "-requires", "Microsoft.VisualStudio.Component.VC.Tools.x86.x64", "-property", "installationPath"]).toString().trim();
}
export function cl(args, cwd) {
  const bat = path.join(mkdtempSync(path.join(tmpdir(), "cl-")), "build.bat"), q = (s) => (/[\s&()]/.test(s) ? `"${s}"` : s);
  writeFileSync(bat, `@echo off\r\ncall "${path.join(visualStudio(), "VC", "Auxiliary", "Build", "vcvars64.bat")}" >nul || exit /b 1\r\ncl ${args.map(q).join(" ")}\r\n`);
  execFileSync("cmd.exe", ["/d", "/c", bat], { cwd, stdio: "inherit" });
}
