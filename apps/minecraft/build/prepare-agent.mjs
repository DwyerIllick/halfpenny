// Puts what the companion's process needs at runtime into agent-packed/, and writes LICENSES. Run before packaging.
import { cpSync, existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"; import { createRequire } from "node:module"; import path from "node:path"; import { fileURLToPath } from "node:url";
const app = path.join(path.dirname(fileURLToPath(import.meta.url)), ".."), from = path.join(app, "agent"), to = path.join(app, "agent-packed"), lock = JSON.parse(readFileSync(path.join(from, "package-lock.json"), "utf8"));
const OK = /^\(?(MIT|ISC|BSD-[23]-Clause|Apache-2\.0|0BSD|CC0-1\.0|Unlicense|BlueOak-1\.0\.0|Python-2\.0|BSD)( (OR|AND) [\w.-]+)*\)?$/;
// types and a compiler that some packages list but never load
const unused = (p) => /(^|\/)node_modules\/(typescript|@types\/[^/]+)$/.test(p);
const skip = /(^|\/)(\.github|test|tests|__tests__|example|examples|doc|docs|coverage)$|\.(d\.[cm]?ts|map|md|markdown|gif|png|mp4)$/i;
rmSync(to, { recursive: true, force: true });
for (const f of ["src", "knowledge", "starter-skills", "package.json", "LICENSE-mindcraft"]) cpSync(path.join(from, f), path.join(to, f), { recursive: true });
const notices = [], packed = [];
for (const [p, info] of Object.entries(lock.packages)) {
  const dir = path.join(from, p); if (!p || info.dev || unused(p) || !existsSync(dir)) continue;
  const pkg = JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8")), license = String(pkg.license?.type ?? pkg.license ?? pkg.licenses?.[0]?.type ?? "");
  const file = readdirSync(dir).find((f) => /^(licen[cs]e|copying)/i.test(f)), text = file && statSync(path.join(dir, file)).isFile() ? readFileSync(path.join(dir, file), "utf8").trim() : "";
  if (!OK.test(license) && !/MIT|Permission is hereby granted|BSD|Apache/.test(text)) throw new Error(`Check the license of ${p}: ${license || "none given"}`);
  notices.push([pkg.name, pkg.version, license, text, typeof pkg.author === "string" ? pkg.author : pkg.author?.name ?? ""]);
  if (!p.slice(13).includes("node_modules")) packed.push(pkg.name);
  cpSync(dir, path.join(to, p), { recursive: true, filter: (s) => { const r = path.relative(dir, s); return !(r === "node_modules" || skip.test(r) || (pkg.name === "minecraft-data" && /(^|\/)data\/bedrock\/(?!common)/.test(r))); } });
}
const shell = path.join(app, "../../packages/shell-ui");
for (const [name, license, file] of [["Preact", "MIT", "LICENSE-preact"], ["htm", "Apache-2.0", "LICENSE-htm"], ["Barlow fonts", "OFL-1.1", "fonts/LICENSE-barlow"]]) notices.push([name, "", license, readFileSync(path.join(shell, file), "utf8").trim(), ""]);
const seen = new Set(), rule = "-".repeat(72);
const body = notices.filter(([n, v]) => !seen.has(`${n}@${v}`) && seen.add(`${n}@${v}`)).sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([n, v, l, t, a]) => `${rule}\n${n} ${v} (${l || "see below"})\n\n${t || `The package carries no license file. Its description names the license ${l}${a ? ` and the author ${a.replace(/\s*<[^>]*>/, "")}` : ""}.`}`).join("\n\n");
writeFileSync(path.join(app, "LICENSES"), `Halfpenny Companion for Minecraft is not an official Minecraft product. It is not approved by or associated with Mojang or Microsoft.\n\nThe companion's program is based on Mindcraft (https://github.com/mindcraft-bots/mindcraft), changed for this app. Several packages below are also changed: see agent/patches in the source.\n\n${rule}\nMindcraft (MIT)\n\n${readFileSync(path.join(from, "LICENSE-mindcraft"), "utf8").trim()}\n\n${body}\n`);
console.log(`${seen.size} packages, licenses: ${[...new Set(notices.map((n) => n[2]))].join(", ")}`);
// leaving files out must not leave out anything that gets loaded
const load = createRequire(path.join(to, "package.json")); for (const name of packed) try { load(name); } catch (e) { if (/Cannot find module '\.|Cannot find module '\//.test(e.message)) throw e; }
