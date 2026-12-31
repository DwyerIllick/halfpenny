// Each cause Claude found, laid out in order and joined to its moment on the chart above.
import { html, useLayoutEffect, useRef, useState } from "./shell/preact.js";
import { Markdown } from "./shell/markdown.js";
import { when } from "./format.js";
export function causes(findings) {
  // A cause with only a date sits at midday in New York, so its pin lands on that day and not the evening before.
  return (findings?.causes ?? []).map((c) => { // Midnight in UTC is how a date without a time is often written.
    const day = /^\d{4}-\d{2}-\d{2}(T00:00(:00(\.0+)?)?(Z|\+00:00)?)?$/.test(c.publishedAt); return { ...c, day, t: Date.parse(day ? c.publishedAt.slice(0, 10) : c.publishedAt) / 1000 + (day ? 17 * 3600 : 0) }; }).filter((c) => Number.isFinite(c.t)).sort((a, b) => a.t - b.t).map((c, i) => ({ ...c, id: String(i + 1) }));
}
const site = (u) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return ""; } };
export function Timeline({ items, chart, tick, hot, setHot, tall, busy, hasMove }) {
  const box = useRef(), [paths, setPaths] = useState([]);
  useLayoutEffect(() => {
    const b = box.current; if (!b || tall || !chart.current) return setPaths([]);
    const left = b.getBoundingClientRect().left;
    setPaths([...b.querySelectorAll(".cause")].map((n, i) => { const c = items[i], to = n.getBoundingClientRect().left - left + b.scrollLeft + 5; const x = Math.max(3, Math.min(chart.current.width(), chart.current.x(c.t))) + b.scrollLeft; return { id: c.id, d: `M${x} 0 V7 H${to} V18` }; }));
  }, [items, tick, tall]);
  if (!items.length) return html`<p class="empty soft">${busy ? "Causes will appear here as the investigation finishes, each joined to its moment on the chart." : hasMove ? "No dated causes were found for this move." : "After you explain a move, its possible causes appear here, each joined to its moment on the chart."}</p>`;
  return html`<div class="causes ${tall ? "tall" : ""}" ref=${box} style=${{ "--n": items.length }}>
    ${!tall && html`<svg aria-hidden="true">${paths.map((p) => html`<path d=${p.d} class=${hot === p.id ? "on" : ""} />`)}</svg>`}
    ${items.map((c) => html`<article class="cause ${hot === c.id ? "on" : ""} ${c.problem ? "doubt" : ""}" key=${c.id} onMouseEnter=${() => setHot(c.id)} onMouseLeave=${() => setHot(null)}>
      <time>${c.id}. ${c.day ? when(c.t, 86400) : when(c.t)}</time><h3>${c.title}</h3>${c.detail && html`<${Markdown} text=${c.detail} />`}
      ${c.problem && html`<p class="soft">${c.problem}.</p>`}${site(c.source) && html`<a href=${c.source} target="_blank" rel="noopener">${site(c.source)}</a>`}</article>`)}</div>`;
}
