// Builds one of two editions. The public one is the default, so a forgotten setting can never put the owner's edition into other people's hands.
//   node build.mjs                      for everyone: no stock prices, and nothing about Alpaca or Tiingo anywhere in the program
//   SUITE_TIINGO=1 node build.mjs       with stock prices from Tiingo, only for when Tiingo has allowed it in writing (see src/tiingo.ts)
//   SUITE_EDITION=own node build.mjs    for the owner alone: Alpaca too (see src/own.ts)
import { readFileSync, readdirSync } from "node:fs"; import { fileURLToPath } from "node:url"; import path from "node:path";
import { buildApp } from "@suite/desktop/build";
const own = process.env.SUITE_EDITION === "own", tiingo = process.env.SUITE_TIINGO === "1", dist = fileURLToPath(new URL("dist", import.meta.url));
await buildApp(import.meta.url, { define: { OWN_EDITION: String(own), WITH_TIINGO: String(tiingo) } });
const files = readdirSync(dist, { recursive: true, withFileTypes: true }).filter((f) => f.isFile() && /\.(mjs|cjs|js|json|md|html|css|svg|txt)$/.test(f.name)).map((f) => path.join(f.parentPath, f.name));
for (const [name, wanted] of [["Alpaca", own], ["Tiingo", tiingo]]) {
  const found = files.filter((f) => new RegExp(name, "i").test(readFileSync(f, "utf8")));
  if (!wanted && found.length) { console.error(`This edition must not contain ${name}, but these files do: ${found.join(", ")}`); process.exit(1); }
  if (wanted && !found.length) { console.error(`This edition was built without ${name}.`); process.exit(1); }
}
console.log(`Built the ${own ? "owner's edition, with Alpaca. Don't give it to anyone" : "public edition"}${tiingo ? ", with Tiingo. Give it to others only once Tiingo has allowed that in writing" : own ? "" : ", without stock prices"}.`);
