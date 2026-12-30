// Builds one app of the suite into its dist folder. Use from an app's build.mjs: await buildApp(import.meta.url)
import { build } from "esbuild";
import { cpSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
export async function buildApp(from, { external = [], define = {} } = {}) {
  const at = (p) => fileURLToPath(new URL(p, from)), shell = fileURLToPath(new URL("../shell-ui", import.meta.url));
  rmSync(at("dist"), { recursive: true, force: true });
  // Some bundled packages still call require(), which a module file doesn't have.
  const banner = { js: 'import { createRequire as __cr } from "node:module"; const require = __cr(import.meta.url);' };
  const common = { bundle: true, platform: "node", target: "node22", external: ["electron", ...external], logLevel: "warning", define };
  await build({ ...common, entryPoints: [at("src/main.ts")], outfile: at("dist/main.mjs"), format: "esm", banner });
  await build({ ...common, entryPoints: [at("src/preload.ts")], outfile: at("dist/preload.cjs"), format: "cjs" });
  // The interface is copied as it is, with no build step, so Customize can edit a copy of it.
  cpSync(at("ui"), at("dist/ui"), { recursive: true });
  cpSync(shell, at("dist/ui/shell"), { recursive: true, filter: (f) => !f.endsWith("package.json") });
}
