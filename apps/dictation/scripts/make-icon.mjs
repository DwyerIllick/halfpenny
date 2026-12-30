// Draws build/icon.png and the small menu bar picture. Usage: make-icon.mjs
import { chromium } from "playwright-core"; import { fileURLToPath } from "node:url";
const at = (p) => fileURLToPath(new URL(p, import.meta.url)), bars = [[232, 160], [340, 330], [448, 480], [556, 250]];
const icon = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024"><rect x="100" y="100" width="824" height="824" rx="186" fill="#3d2a30"/>${bars.map(([x, h]) => `<rect x="${x}" y="${500 - h / 2}" width="62" height="${h}" rx="31" fill="#ffb59a"/>`).join("")}<rect x="722" y="242" width="28" height="516" rx="14" fill="#f8ece8"/></svg>`;
const small = (s) => `<svg xmlns="http://www.w3.org/2000/svg" width="${18 * s}" height="${18 * s}" viewBox="0 0 18 18">${[[1.5, 4], [4.7, 8], [7.9, 13], [11.1, 7], [14.3, 3.5]].map(([x, h]) => `<rect x="${x}" y="${9 - h / 2}" width="2" height="${h}" rx="1" fill="#000"/>`).join("")}</svg>`;
const b = await chromium.launch({ channel: "chrome" });
for (const [svg, size, file] of [[icon, 1024, "../build/icon.png"], [small(1), 18, "../ui/menubarTemplate.png"], [small(2), 36, "../ui/menubarTemplate@2x.png"]]) { const p = await b.newPage({ viewport: { width: size, height: size } }); await p.setContent(`<style>body{margin:0}svg{display:block}</style>${svg}`); await p.screenshot({ path: at(file), omitBackground: true }); await p.close(); }
await b.close();
