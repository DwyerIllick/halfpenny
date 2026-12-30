/** A tiny PDF with one line of text per page. */
export function pdf(pages) {
  const o = ["<< /Type /Catalog /Pages 2 0 R >>", `<< /Type /Pages /Kids [${pages.map((_, i) => `${4 + i * 2} 0 R`).join(" ")}] /Count ${pages.length} >>`, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
  pages.forEach((t, i) => { const s = `BT /F1 18 Tf 72 700 Td (${t}) Tj ET`; o.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${5 + i * 2} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`, `<< /Length ${s.length} >>\nstream\n${s}\nendstream`); });
  let out = "%PDF-1.4\n"; const at = o.map((x, i) => { const p = out.length; out += `${i + 1} 0 obj\n${x}\nendobj\n`; return p; }), start = out.length;
  out += `xref\n0 ${o.length + 1}\n0000000000 65535 f \n${at.map((x) => `${String(x).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${o.length + 1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF`;
  return new TextEncoder().encode(out);
}
