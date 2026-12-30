// Fetches whisper.cpp's official prebuilt framework, checks it, and builds the helper into native/out. Needs only Apple's Command Line Tools.
import { execFileSync } from "node:child_process"; import { createHash } from "node:crypto"; import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"; import path from "node:path"; import { fileURLToPath } from "node:url";
if (process.platform === "win32") { await import("./build-helper-windows.mjs"); process.exit(0); }
const BUILD = "b5907", SHA = "2482ad38f3c8f25a0521d284c9ad3e5838aaa812f57c936f32624b9b7b1bc36c", URL_ = `https://github.com/ggml-org/whisper.cpp/releases/download/${BUILD}/whisper-${BUILD}-xcframework.zip`;
const native = fileURLToPath(new URL("../native", import.meta.url)), out = path.join(native, "out"), vendor = path.join(native, "vendor", BUILD), zip = path.join(vendor, "whisper.zip"), framework = path.join(vendor, "whisper.framework");
const run = (c, a) => execFileSync(c, a, { stdio: ["ignore", "inherit", "inherit"] });
if (!existsSync(framework)) {
  mkdirSync(vendor, { recursive: true });
  console.log("Downloading whisper.cpp", BUILD);
  const r = await fetch(URL_, { headers: { "User-Agent": "HalfpennyDictation/0.1" } }); if (!r.ok) throw new Error(`Download failed: ${r.status}`);
  const b = Buffer.from(await r.arrayBuffer()), got = createHash("sha256").update(b).digest("hex");
  if (got !== SHA) throw new Error(`The download doesn't match its checksum: ${got}`);
  writeFileSync(zip, b);
  run("unzip", ["-q", "-o", zip, "build-apple/whisper.xcframework/macos-arm64_x86_64/whisper.framework/*", "-d", vendor]);
  run("ditto", ["--arch", "arm64", path.join(vendor, "build-apple/whisper.xcframework/macos-arm64_x86_64/whisper.framework"), framework]);
  rmSync(path.join(vendor, "build-apple"), { recursive: true }); rmSync(zip);
}
rmSync(out, { recursive: true, force: true }); mkdirSync(out, { recursive: true });
run("swiftc", ["-O", "-swift-version", "5", "-target", "arm64-apple-macos14.0", "-F", vendor, "-framework", "whisper", "-framework", "AppKit", "-framework", "AVFoundation", "-framework", "Carbon", "-Xlinker", "-rpath", "-Xlinker", "@executable_path", "-o", path.join(out, "dictation-helper"), ...["main", "Speech", "Recorder", "SoundFile", "Keys", "Typist"].map((f) => path.join(native, `${f}.swift`))]);
cpSync(framework, path.join(out, "whisper.framework"), { recursive: true, verbatimSymlinks: true });
rmSync(path.join(out, "whisper.framework/Versions/A/Headers"), { recursive: true, force: true }); rmSync(path.join(out, "whisper.framework/Headers"), { force: true }); rmSync(path.join(out, "whisper.framework/Versions/A/Modules"), { recursive: true, force: true }); rmSync(path.join(out, "whisper.framework/Modules"), { force: true });
run("codesign", ["-f", "-s", "-", path.join(out, "whisper.framework")]); run("codesign", ["-f", "-s", "-", "-i", "app.halfpenny.dictation.helper", path.join(out, "dictation-helper")]);
console.log("Helper built in", out);
