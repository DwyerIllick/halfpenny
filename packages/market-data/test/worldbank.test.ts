import { deflateRawSync } from "node:zlib"; import { createServer } from "node:http"; import type { AddressInfo } from "node:net";
import { expect, it } from "vitest";
import { inNewYork, worldBank, WORLD_BANK, type Table } from "../src/index.ts";
import { readTable } from "../src/providers/worldbank.ts";
/** A workbook like the World Bank's, with made-up prices. */
export function workbook(gold = "($/troy oz)", months = 24): Buffer {
  const strings = ["World Bank Commodity Price Data", "Gold", gold, "Crude oil, WTI", "($/bbl)", "…", "Silver &amp; co", ...Array.from({ length: months }, (_, i) => `${2025 + Math.floor(i / 12)}M${String((i % 12) + 1).padStart(2, "0")}`)], s = (r: string, i: number) => `<c r="${r}" s="1" t="s"><v>${i}</v></c>`;
  const rows = [`<row r="1">${s("A1", 0)}</row>`, `<row r="5" spans="1:3"><c r="A5" s="3"/>${s("B5", 3)}${s("C5", 1)}</row>`, `<row r="6">${s("B6", 4)}${s("C6", 2)}</row>`, ...Array.from({ length: months }, (_, i) => `<row r="${i + 7}">${s(`A${i + 7}`, 7 + i)}${i ? `<c r="B${i + 7}"><v>${60 + i}</v></c>` : s("B7", 5)}<c r="C${i + 7}"><v>${2000 + i}</v></c></row>`)];
  const files: [string, string][] = [["xl/workbook.xml", '<sheets><sheet name="Notes" sheetId="1" r:id="rId1"/><sheet name="Monthly Prices" sheetId="24" r:id="rId2"/></sheets>'], ["xl/_rels/workbook.xml.rels", '<Relationship Id="rId2" Type="x" Target="worksheets/sheet2.xml"/>'], ["xl/sharedStrings.xml", `<sst>${strings.map((x) => `<si><t xml:space="preserve">${x}</t></si>`).join("")}</sst>`], ["xl/worksheets/sheet2.xml", `<sheetData>${rows.join("")}</sheetData>`]];
  const parts: Buffer[] = [], dir: Buffer[] = []; let at = 0;
  for (const [n, t] of files) { const d = deflateRawSync(Buffer.from(t)), h = Buffer.alloc(30), c = Buffer.alloc(46); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(n.length, 26); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(8, 10); c.writeUInt32LE(d.length, 20); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(at, 42); parts.push(h, Buffer.from(n), d); dir.push(c, Buffer.from(n)); at += 30 + n.length + d.length; }
  const list = Buffer.concat(dir), end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(at, 16); return Buffer.concat([...parts, list, end]);
}
it("reads the table, skips missing months and refuses a changed unit", () => {
  const t = readTable(workbook(), 1); expect(t.months[0]).toBe("2025-01"); expect(t.prices.gold!.at(-1)).toBe(2023); expect(t.prices.wti![0]).toBeNull(); expect(t.prices.wti![1]).toBe(61); expect(t.prices.copper).toBeUndefined();
  expect(() => readTable(workbook("($/gram)"), 1)).toThrow("has changed"); expect(() => readTable(Buffer.from("<html>no</html>".repeat(9)), 1)).toThrow();
});
it("loads once a day, keeps the table, and works without a connection", async () => {
  let hits = 0, up = true; const book = workbook(), server = createServer((q, r) => { if (!up) return void q.socket.destroy(); hits++; if (q.url === "/page") return void r.end("no link here"); r.end(book); }); await new Promise<void>((ok) => server.listen(0, ok)); const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  let saved: Table | null = null, t = inNewYork("2026-12-30"); const shelf = { read: () => saved, write: (x: Table) => { saved = x; } }, o = { page: `${base}/page`, known: `${base}/file`, now: () => t }, gold = WORLD_BANK[0]!;
  const s = await worldBank(shelf, o).candles(gold, inNewYork("2025-06-01"), t, 1); expect(s.candles.length).toBeGreaterThan(17); expect(s.source.restricted).toBeUndefined(); expect(hits).toBe(2);
  up = false; t += 5 * 86400; expect((await worldBank(shelf, o).candles(gold, 0, t, 1)).candles).toHaveLength(24); saved = null; await expect(worldBank(shelf, o).candles(gold, 0, t, 1)).rejects.toThrow("internet connection");
  saved = { at: t, months: "broken" } as any; await expect(worldBank(shelf, o).candles(gold, 0, t, 1)).rejects.toThrow("internet connection"); server.close();
});
