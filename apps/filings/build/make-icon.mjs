// Draws the app icon: a page of text with one passage highlighted. Usage, from the top folder: node apps/filings/build/make-icon.mjs apps/filings/build/icon.png
import { chromium } from "playwright-core";
const line = (y, w, x = 322) => `<rect x="${x}" y="${y}" width="${w}" height="26" rx="4" fill="#8d7684"/>`;
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024"><rect x="100" y="100" width="824" height="824" rx="186" fill="#483744"/><path d="M262 212h390l110 110v490H262z" fill="#f6eef2"/><path d="M652 212l110 110H652z" fill="#cdb8c5"/>${line(312, 250)}${line(376, 380)}<rect x="226" y="446" width="572" height="150" fill="#ebbd78"/><rect x="322" y="478" width="380" height="26" rx="4" fill="#33261f"/><rect x="322" y="540" width="270" height="26" rx="4" fill="#33261f"/>${line(640, 380)}${line(704, 300)}</svg>`;
const b = await chromium.launch({ channel: "chrome" }), p = await b.newPage({ viewport: { width: 1024, height: 1024 } });
await p.setContent(`<style>body{margin:0}</style>${svg}`); await p.screenshot({ path: process.argv[2], omitBackground: true }); await b.close();
