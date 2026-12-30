// Draws the app icon: a short first answer, and a longer second one below it. Usage from the top folder: node apps/second-look/test/make-icon.mjs apps/second-look/build/icon.png
import { chromium } from "playwright-core";
const bar = (x, y, w, c) => `<rect x="${x}" y="${y}" width="${w}" height="58" rx="10" fill="${c}"/>`;
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024"><rect x="100" y="100" width="824" height="824" rx="186" fill="#242c44"/>${bar(262, 288, 380, "#f0f1f6")}<rect x="262" y="424" width="500" height="10" rx="5" fill="#506088"/>${bar(262, 512, 500, "#f2a98c")}${bar(262, 602, 500, "#f2a98c")}${bar(262, 692, 300, "#f2a98c")}</svg>`;
const b = await chromium.launch({ channel: "chrome" }), p = await b.newPage({ viewport: { width: 1024, height: 1024 } }); await p.setContent(`<style>body{margin:0}</style>${svg}`); await p.screenshot({ path: process.argv[2], omitBackground: true }); await b.close();
