// Speaks test/sentences.json into sound files with the Mac's own voices, once clean and once with background noise. Usage: make-audio.mjs <folder>
import { execFileSync } from "node:child_process"; import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"; import path from "node:path";
const out = process.argv[2], voices = ["Samantha", "Daniel", "Karen", "Rishi", "Moira", "Tessa"], list = ["sentences", "held-out"].flatMap((n) => JSON.parse(readFileSync(new URL(`./${n}.json`, import.meta.url))));
mkdirSync(out, { recursive: true });
const wav = (b) => { const h = Buffer.alloc(44); h.write("RIFF", 0); h.writeUInt32LE(36 + b.length, 4); h.write("WAVEfmt ", 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(22050, 24); h.writeUInt32LE(44100, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write("data", 36); h.writeUInt32LE(b.length, 40); return Buffer.concat([h, b]); };
let seed = 7; const rand = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) * 2 - 1;
if (process.platform === "win32") { // Windows brings two English voices, which one script can use for everything
  const job = path.join(out, "say.json"), ps = path.join(out, "say.ps1"); writeFileSync(job, JSON.stringify(list.map((s, i) => ({ say: s.say, to: path.resolve(out, `${s.id}.clean.wav`), voice: i % 2 ? "Microsoft Zira Desktop" : "Microsoft David Desktop" }))));
  writeFileSync(ps, 'Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; $f = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(22050, 16, 1); foreach ($x in (Get-Content -Raw -Encoding UTF8 $args[0] | ConvertFrom-Json)) { $s.SelectVoice($x.voice); $s.SetOutputToWaveFile($x.to, $f); $s.Speak($x.say); $s.SetOutputToNull() }'); execFileSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", ps, job]);
}
list.forEach((s, i) => {
  const f = path.join(out, `${s.id}.clean.wav`), voice = voices[i % voices.length];
  if (process.platform !== "win32") execFileSync("say", ["-v", voice, "-o", f, "--data-format=LEI16@22050", s.say]);
  const raw = readFileSync(f), at = raw.indexOf("data") + 8, d = new Int16Array(raw.buffer.slice(raw.byteOffset + at, raw.byteOffset + at + ((raw.length - at) & ~1)));
  const power = Math.sqrt(d.reduce((a, x) => a + x * x, 0) / d.length), level = power / 10 ** (12 / 20); // speech 12 dB above the noise
  // Low rumble plus hiss, with silence before and after as when a person holds a key.
  let low = 0; const pad = 11025, n = new Int16Array(d.length + pad * 2);
  for (let k = 0; k < n.length; k++) { low = low * 0.97 + rand() * 0.25; n[k] = Math.max(-32768, Math.min(32767, (d[k - pad] ?? 0) + (low * 1.1 + rand() * 0.5) * 1.4 * level)); }
  writeFileSync(path.join(out, `${s.id}.noisy.wav`), wav(Buffer.from(n.buffer)));
});
rmSync(path.join(out, "silence.wav"), { force: true }); writeFileSync(path.join(out, "silence.wav"), wav(Buffer.from(new Int16Array(44100).map(() => rand() * 25).buffer)));
console.log(`${list.length} sentences, two versions each, in ${out}`);
