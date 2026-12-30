// A few yearly figures from SEC's structured data. Each number opens the report it was taken from.
import { html } from "./shell/preact.js";
const SIGN = { USD: "$", EUR: "€", GBP: "£", JPY: "¥", CNY: "CN¥", CAD: "C$" };
const NAME = { USD: "US dollars", EUR: "euros", GBP: "pounds", JPY: "yen", CNY: "Chinese yuan", CAD: "Canadian dollars" };
export function money(v, currency, per, scale) {
  const s = SIGN[currency] ?? "", n = Math.abs(v), body = per ? n.toFixed(2) : scale === 1e9 ? (n / 1e9).toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 }) : (n / 1e6).toLocaleString("en-US", { minimumFractionDigits: n < 1e8 ? 1 : 0, maximumFractionDigits: n < 1e8 ? 1 : 0 });
  return `${v < 0 ? "−" : ""}${s}${body}`;
}
export function FiguresView({ data, loading, error, open, name }) {
  if (loading || error) return html`<div class="changes"><p class=${error ? "error" : "soft"} role="status">${error || "Getting the figures…"}</p></div>`;
  if (!data) return html`<div class="changes"><h2>Key figures</h2><p>SEC doesn’t have usable structured figures for this company. They exist mostly for reports filed since about 2010.</p></div>`;
  const biggest = Math.max(...data.rows.filter((r) => !r.perShare && r.key !== "assets").flatMap((r) => r.values.map((v) => Math.abs(v?.value ?? 0)))), scale = biggest >= 1e10 ? 1e9 : 1e6;
  return html`<div class="changes"><h2>Key figures for ${name}</h2><p>Amounts are in ${scale === 1e9 ? "billions" : "millions"} of ${NAME[data.currency] ?? data.currency}, except earnings per share.</p><p class="soft">They come from the labelled data companies attach to their yearly reports. Choose a number to open the report it came from. If a company later corrected a figure, the corrected one is shown.</p>
    <div class="t"><table class="figures"><thead><tr><th>Year ended</th>${data.ends.map((e) => html`<th>${new Date(`${e}T00:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", year: "numeric" })}</th>`)}</tr></thead>
      <tbody>${data.rows.map((r) => html`<tr><td><b>${r.name}</b><small>${r.about}</small></td>${r.values.map((v) => html`<td>${v ? html`<button class="link" onClick=${() => open(v.accession)}>${money(v.value, data.currency, r.perShare, scale)}</button>` : html`<span class="soft" title="Not given, or not comparable">None</span>`}</td>`)}</tr>`)}</tbody></table></div>
    ${data.rows.some((r) => r.perShare && r.values.some((v) => !v)) && html`<p class="soft">Earnings per share is shown only for the years in the newest report, because older figures may not reflect later stock splits.</p>`}</div>`;
}
