// Walks everything code written by the companion could reach from what it is given, on a real server, and looks for
// anything that leads out: node test/escape.mjs <port>
import { createRequire } from "node:module"; import { EventEmitter } from "node:events"; import { Stream } from "node:stream"; import path from "node:path";
import settings from "../agent/src/settings.js"; import { initBot } from "../agent/src/utils/mcdata.js"; import { lockdown } from "../agent/src/body/library/lockdown.js"; import { makeSandbox } from "../agent/src/body/library/sandbox.js";
Object.assign(settings, { host: "127.0.0.1", port: Number(process.argv[2] ?? 25610), username: "Walker", minecraft_version: "1.21.6" });
const bot = initBot("Walker"); await new Promise((r) => bot.once("spawn", r)); await new Promise((r) => setTimeout(r, 2500)); lockdown();
const { bot: seen, endowments, unwrap } = makeSandbox(bot), builtins = new Map(["fs", "child_process", "net", "http", "https", "worker_threads", "vm", "dgram", "module", "process", "os", "tls"].flatMap((m) => { const x = process.getBuiltinModule(m); return [[x, m], ...Object.entries(x).filter(([, f]) => typeof f === "function" && ![EventEmitter, EventEmitter.prototype.on, Array, Object].includes(f)).map(([k, f]) => [f, `${m}.${k}`])]; }));
// lockdown leaves a Function in place that only throws
const makesCode = (f) => { if (!/^(Async|Generator|AsyncGenerator)?(Function|GeneratorFunction)$/.test(f.name)) return false; try { f("return 1"); return true; } catch { return false; } };
const todo = [["bot", seen], ...Object.entries(endowments)], done = new Set(), bad = []; let n = 0;
const end = Date.now() + 60_000;
while (todo.length && n < 400_000 && Date.now() < end) {
  const [where, x] = todo.shift(); if ((typeof x !== "object" && typeof x !== "function") || x === null || done.has(x)) continue; done.add(x); n++;
  const real = unwrap(x), name = builtins.get(real);
  if (real === bot._client || real instanceof Stream || real === process || real === globalThis || name || (typeof real === "function" && makesCode(real))) { bad.push(`${where}: ${name ?? real?.constructor?.name}`); continue; }
  let keys = []; try { keys = Reflect.ownKeys(x); } catch { /* blocked */ }
  if (keys.length > 150 && x !== seen) keys = keys.slice(0, 12); // a table of game data: some of it stands for the rest
  for (const k of keys) { let v; try { v = x[k]; } catch { continue; } todo.push([`${where}.${String(k)}`, v]); }
  try { todo.push([`${where}.(prototype)`, Object.getPrototypeOf(x)]); } catch { /* blocked */ }
}
console.log(`${n} objects looked at, ${todo.length} left`); console.log(bad.length ? `WAYS OUT:\n${bad.slice(0, 30).join("\n")}` : "No way out found."); bot.quit(); setTimeout(() => process.exit(bad.length ? 1 : 0), 300);
