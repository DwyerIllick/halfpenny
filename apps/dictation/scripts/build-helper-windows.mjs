// Fetches whisper.cpp's official Windows files, checks them, and builds the helper into native/out. Needs Microsoft's C++ build tools.
import { execFileSync } from "node:child_process"; import { createHash } from "node:crypto"; import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"; import path from "node:path"; import { cl, visualStudio } from "../../../scripts/msvc.mjs";
const BUILD = "b5907", ZIP = "ecca07b277d943e9b9f4712856a144b857271a6b333104e511e1988e80db582b", RAW = `https://raw.githubusercontent.com/ggml-org/whisper.cpp/${BUILD}/`;
const HEADERS = { "include/whisper.h": "a7d19f7feb5be52426628ff07e0602de28a30dc4312d0d0603e1e536753f76dd", "ggml/include/ggml.h": "bdb0e75be8eeb1fc14a742015025505f5810d8200cbb40bda7e981101413440b", "ggml/include/ggml-cpu.h": "316279e004cdeb8e6ef78599acb602bf79a8abdf897fed9fd1914808c1518c6e", "ggml/include/ggml-backend.h": "34464da4b46314c710cd634626578c6f2a6811431d41eddaf5e8aa77082fea2a", "ggml/include/ggml-alloc.h": "d114067f9099c4a0e2bbc0625c676d4894d9cf0ea27168ee072c7de0e71bb51d" };
const app = path.join(import.meta.dirname, ".."), out = path.join(app, "native", "out"), vendor = path.join(app, "native", "vendor", `${BUILD}-windows`), src = path.join(app, "native-windows");
async function get(url, sha, to) {
  if (existsSync(to) && createHash("sha256").update(readFileSync(to)).digest("hex") === sha) return;
  const r = await fetch(url, { headers: { "User-Agent": "HalfpennyDictation/0.1" } }); if (!r.ok) throw new Error(`Download failed: ${r.status} ${url}`);
  const b = Buffer.from(await r.arrayBuffer()), got = createHash("sha256").update(b).digest("hex"); if (got !== sha) throw new Error(`${url} doesn't match its checksum: ${got}`); writeFileSync(to, b);
}
mkdirSync(vendor, { recursive: true }); const zip = path.join(vendor, "whisper.zip");
await Promise.all([get(`https://github.com/ggml-org/whisper.cpp/releases/download/${BUILD}/whisper-bin-x64.zip`, ZIP, zip), ...Object.entries(HEADERS).map(([p, sha]) => get(RAW + p, sha, path.join(vendor, path.basename(p))))]);
execFileSync(path.join(process.env.SystemRoot, "System32", "tar.exe"), ["-xf", zip, "-C", vendor]);
rmSync(out, { recursive: true, force: true }); mkdirSync(out, { recursive: true });
const libs = ["user32", "ole32", "oleaut32", "uuid", "advapi32", "dwmapi", "version", "uiautomationcore", "mfplat", "mfreadwrite", "mfuuid", "mf", "propsys", "shlwapi"].map((l) => `${l}.lib`);
cl(["/nologo", "/std:c++17", "/O2", "/EHsc", "/MD", "/W3", "/utf-8", "/DUNICODE", "/D_UNICODE", "/D_CRT_SECURE_NO_WARNINGS", "/D_WIN32_WINNT=0x0A00", "/I", vendor, "/Fo..\\native\\out\\", "/Fe..\\native\\out\\dictation-helper.exe", ...readdirSync(src).filter((f) => f.endsWith(".cpp")), "/link", ...libs], src);
for (const f of readdirSync(out)) if (f.endsWith(".obj")) rmSync(path.join(out, f));
const parts = path.join(vendor, "Release"); for (const f of readdirSync(parts)) if (/^(whisper|ggml|ggml-base|ggml-cpu-[a-z0-9]+)\.dll$/.test(f)) cpSync(path.join(parts, f), path.join(out, f));
// Microsoft's own runtime files, which may be handed on with a program, so nothing has to be installed first.
const redist = path.join(visualStudio(), "VC", "Redist", "MSVC"), at = readdirSync(redist).filter((d) => /^\d/.test(d)).sort((a, b) => b.localeCompare(a, "en", { numeric: true })).map((d) => path.join(redist, d, "x64")).find(existsSync);
for (const d of readdirSync(at)) if (/\.(CRT|OpenMP)$/.test(d)) for (const f of readdirSync(path.join(at, d))) if (/^(msvcp140(_1|_2)?|vcruntime140(_1)?|vcomp140|concrt140)\.dll$/.test(f)) cpSync(path.join(at, d, f), path.join(out, f));
console.log("Helper built in", out, readdirSync(out).join(" "));
