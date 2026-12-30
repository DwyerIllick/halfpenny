// Draws the moon once and saves it for the app icon, the Dock, the menu bar and the window: node make-icons.mjs
import { writeFileSync } from "node:fs"; import path from "node:path"; import { chromium } from "playwright-core";
const at = (p) => path.join(import.meta.dirname, "..", p), OUTER = [512, 532, 236], CUT = [645, 450, 236];
/** The outline of a crescent: a circle with another one cut out of it. */
function crescent([x, y, r], [cx, cy]) { const d = Math.hypot(cx - x, cy - y), h = Math.sqrt(r * r - (d / 2) ** 2), mx = (x + cx) / 2, my = (y + cy) / 2, ux = -(cy - y) / d, uy = (cx - x) / d, a = [mx + ux * h, my + uy * h], b = [mx - ux * h, my - uy * h], n = (v) => v.map((z) => z.toFixed(1)).join(" "); return `M${n(a)}A${r} ${r} 0 1 1 ${n(b)}A${r} ${r} 0 0 0 ${n(a)}Z`; }
const moon = crescent(OUTER, CUT), stars = [[717, 266, 16], [635, 369, 10], [799, 461, 12], [307, 225, 11]].map(([x, y, r]) => `<circle cx="${x}" cy="${y}" r="${r}"/>`).join("");
export const tile = (on) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024"><defs><linearGradient id="n" x2="0" y2="1"><stop stop-color="${on ? "#34327a" : "#56546a"}"/><stop offset="1" stop-color="${on ? "#12112e" : "#302f3d"}"/></linearGradient><filter id="g" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="34"/></filter></defs><rect x="100" y="100" width="824" height="824" rx="186" fill="url(#n)"/>${on ? `<path d="${moon}" fill="#ffd75e" filter="url(#g)" opacity=".75"/><path d="${moon}" fill="#ffe07a"/><g fill="#fff">${stars}</g>` : `<path d="${moon}" fill="#9c9aae"/>`}</svg>`;
const flat = (on, color) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="230 250 560 560">${on ? `<path d="${moon}" fill="${color}"/><g fill="${color}"><circle cx="690" cy="360" r="38"/><circle cx="620" cy="480" r="26"/></g>` : `<path d="${moon}" fill="none" stroke="${color}" stroke-width="46" stroke-linejoin="round"/>`}</svg>`;
const b = await chromium.launch({ channel: "chrome" }), p = await b.newPage();
const save = async (svg, size, file) => { await p.setViewportSize({ width: size, height: size }); await p.setContent(`<style>body{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`); await p.screenshot({ path: at(file), omitBackground: true }); };
await save(tile(true), 1024, "build/icon.png"); for (const [on, n] of [[true, "awake"], [false, "asleep"]]) {
  await save(tile(on), 512, `ui/${n}.png`); writeFileSync(at(`ui/${n}.svg`), tile(on).replace('viewBox="0 0 1024 1024"', 'viewBox="100 100 824 824"'));
  await save(flat(on, "#000"), 18, `ui/${n}Template.png`); await save(flat(on, "#000"), 36, `ui/${n}Template@2x.png`);
  await save(flat(on, on ? "#ffe07a" : "#c9c7d6"), 16, `ui/tray-${n}.png`); await save(flat(on, on ? "#ffe07a" : "#c9c7d6"), 32, `ui/tray-${n}@2x.png`); }
await b.close();
