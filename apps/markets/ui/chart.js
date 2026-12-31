// The price chart. Drag to highlight, scroll to zoom, scroll sideways to move, arrow keys to read values.
import { change, date, price, span, when } from "./format.js";
const C = { bg: "#1b3a40", grid: "#2b4f56", soft: "#abc4c3", ink: "#eef4f1", up: "#7fd1b9", down: "#f39a86", sel: "#f1c04f", fill: "rgba(241,192,79,.11)", tag: "#2d565f" };
const RIGHT = 70, BOTTOM = 26, TOP = 16;

export function createChart(el, on) {
  const cv = el.appendChild(document.createElement("canvas")), g = cv.getContext("2d");
  cv.tabIndex = 0; cv.setAttribute("role", "img");
  let s = null, T = [], view = [0, 1], sel = null, pins = [], hot = null, mode = "candles", hover = null, drag = null, anchor = null, W = 0, H = 0, unit = "usd";

  // Stocks close at night, so their candles are spaced evenly and closed hours take no room. Other markets use real time.
  const packed = () => s && (s.instrument.tab === "stocks" || s.instrument.tab === "commodities");
  const pos = (t) => {
    if (!s || !packed() || !T.length) return t / (s?.step ?? 1);
    const n = T.length; if (t < T[0]) return (t - T[0]) / s.step; if (t >= T[n - 1]) return n - 1 + (t - T[n - 1]) / s.step;
    let a = 0, b = n - 1; while (b - a > 1) { const m = (a + b) >> 1; if (T[m] <= t) a = m; else b = m; }
    return a + Math.min(1, (t - T[a]) / s.step);
  };
  const inv = (p) => {
    if (!packed() || !T.length) return p * (s?.step ?? 1);
    const n = T.length, i = Math.floor(p); if (i < 0) return T[0] + p * s.step; if (i >= n - 1) return T[n - 1] + (p - n + 1) * s.step;
    return T[i] + (p - i) * s.step;
  };
  const plot = () => W - RIGHT;
  const X = (t) => { const a = pos(view[0]), b = pos(view[1]); return ((pos(t) - a) / (b - a)) * plot(); };
  const at = (px) => { const a = pos(view[0]), b = pos(view[1]); return inv(a + (px / plot()) * (b - a)); };
  const shown = () => (s ? s.candles.filter((c) => c.t + s.step > view[0] && c.t < view[1]) : []);
  const near = (t) => { let best = null, d = Infinity; for (const c of shown()) { const k = Math.abs(c.t + s.step / 2 - t); if (k < d) { d = k; best = c; } } return best; };

  function ticks() {
    const a = pos(view[0]), b = pos(view[1]), count = Math.max(2, Math.floor(plot() / 110)), out = [], wide = view[1] - view[0]; let last = "";
    if (wide > 3 * 31536000) { // long views are labelled at the start of a year
      const y0 = new Date(view[0] * 1000).getUTCFullYear() + 1, y1 = new Date(view[1] * 1000).getUTCFullYear(), least = (y1 - y0 + 1) / count, every = [1, 2, 5, 10, 20, 50].find((n) => n >= least) ?? 50;
      for (let y = Math.ceil(y0 / every) * every; y <= y1; y += every) out.push([X(Date.UTC(y, 0, 1) / 1000), String(y)]);
      return out;
    }
    for (let i = 0; i <= count; i++) {
      let t = inv(a + ((b - a) * (i + 0.5)) / (count + 1)); const step = wide / count; if (s.step >= 30 * 86400) t += 15 * 86400;
      // Snap to round times so labels don't read 3:47 PM.
      const round = [300, 900, 1800, 3600, 10800, 21600, 43200, 86400].find((r) => r >= step / 3) ?? 86400;
      if (round < 86400) { const h = Math.round(t / round) * round; t = h; }
      const label = wide > 200 * 86400 ? date(t, { month: "short", year: "numeric" }) : wide > 4 * 86400 ? date(t, { month: "short", day: "numeric" }) : date(t, { ...(wide > 86400 * 1.2 ? { weekday: "short" } : {}), hour: "numeric", ...(round < 3600 ? { minute: "2-digit" } : {}) });
      if (label !== last) out.push([X(t), (last = label)]);
    }
    return out;
  }
  function draw() {
    const r = devicePixelRatio || 1; W = el.clientWidth; H = el.clientHeight; if (W < 120 || H < 60) return;
    if (cv.width !== Math.round(W * r) || cv.height !== Math.round(H * r)) { cv.width = Math.round(W * r); cv.height = Math.round(H * r); cv.style.width = `${W}px`; cv.style.height = `${H}px`; }
    g.setTransform(r, 0, 0, r, 0, 0); g.clearRect(0, 0, W, H);
    const v = shown(); if (!v.length) return on.draw?.();
    const top = TOP + (pins.length ? 22 : 0), floor = H - BOTTOM;
    let lo = Infinity, hi = -Infinity; for (const c of v) { lo = Math.min(lo, mode === "line" ? c.c : c.l); hi = Math.max(hi, mode === "line" ? c.c : c.h); }
    const pad = (hi - lo || hi * 0.01 || 1) * 0.06; lo -= pad; hi += pad; if (unit === "probability") { lo = Math.max(0, lo); hi = Math.min(1, hi); }
    const Y = (p) => top + ((hi - p) / (hi - lo)) * (floor - top);
    g.font = "12.5px Barlow"; g.textBaseline = "middle"; g.lineWidth = 1;
    const raw = (hi - lo) / Math.max(2, Math.floor((floor - top) / 60)), mag = 10 ** Math.floor(Math.log10(raw)), gap = [1, 2, 2.5, 5, 10].map((k) => k * mag).find((k) => k >= raw);
    g.textAlign = "left";
    for (let p = Math.ceil(lo / gap) * gap; p < hi; p += gap) { const y = Math.round(Y(p)) + 0.5; g.strokeStyle = C.grid; line(0, y, plot(), y); g.fillStyle = C.soft; g.fillText(price(p, unit), plot() + 8, y); }
    g.textAlign = "center"; g.fillStyle = C.soft; for (const [x, l] of ticks()) if (x > 28 && x < plot() - 24) g.fillText(l, x, H - BOTTOM / 2);
    g.save(); g.beginPath(); g.rect(0, 0, plot(), floor); g.clip();
    if (sel) { const a = X(sel[0]), b = X(sel[1]); g.fillStyle = C.fill; g.fillRect(a, 0, b - a, floor); g.fillStyle = C.sel; g.fillRect(a - 1, 0, 2, floor); g.fillRect(b - 1, 0, 2, floor); }
    const slot = plot() / (pos(view[1]) - pos(view[0])), w = Math.max(1, slot * 0.64), mid = (c) => X(c.t) + slot / 2;
    if (mode === "line" || s.quality === "single") {
      g.strokeStyle = C.ink; g.lineWidth = 1.8; g.lineJoin = "round"; g.beginPath(); let prev = null;
      for (const c of v) { const gapHere = prev && !packed() && c.t - prev.t > s.step * 3; g[prev && !gapHere ? "lineTo" : "moveTo"](mid(c), Y(c.c)); prev = c; } g.stroke(); g.lineWidth = 1;
    } else for (const c of v) { const m = mid(c), a = Y(Math.max(c.o, c.c)), h = Math.max(1, Math.abs(Y(c.o) - Y(c.c))); g.fillStyle = c.c >= c.o ? C.up : C.down; g.fillRect(m - 0.5, Y(c.h), 1, Math.max(1, Y(c.l) - Y(c.h))); g.fillRect(m - w / 2, a, w, h); }
    // Numbered causes, nudged apart when they happened close together.
    let last = -99;
    for (const p of pins) {
      if (p.t < view[0] || p.t > view[1]) continue; const px = X(p.t), c = near(p.t), cx = (last = Math.max(px, last + 25)), active = hot === p.id;
      g.strokeStyle = C.sel; g.globalAlpha = active ? 1 : 0.55; g.setLineDash(active ? [] : [3, 3]); g.beginPath(); g.moveTo(cx, 15); g.lineTo(px, 38); g.lineTo(px, Y(mode === "line" ? c.c : c.h)); g.stroke(); g.setLineDash([]); g.globalAlpha = 1;
      g.fillStyle = active ? C.sel : C.bg; g.lineWidth = 1.5; g.beginPath(); g.arc(cx, 15, 10, 0, 7); g.fill(); g.stroke(); g.lineWidth = 1; g.fillStyle = active ? C.bg : C.sel; g.font = "600 12.5px Barlow"; g.textAlign = "center"; g.fillText(p.id, cx, 15.5);
    }
    if (hover !== null) { const c = near(hover); if (c) { const m = Math.round(mid(c)) + 0.5, y = Y(c.c); g.strokeStyle = C.ink; g.globalAlpha = 0.6; line(m, 0, m, floor); g.globalAlpha = 1; g.fillStyle = C.ink; g.beginPath(); g.arc(m, y, 3.5, 0, 7); g.fill(); tag(c, m); } }
    g.restore(); on.draw?.();
  }
  const line = (a, b, c, d) => { g.beginPath(); g.moveTo(a, b); g.lineTo(c, d); g.stroke(); };
  function tag(c, m) {
    const range = sel && drag !== null && summary(sel), text = range ? [`${change(range.open, range.close, unit)}`, span(range.from, range.to, s.step)] : [price(c.c, unit), when(c.t, s.step)];
    g.font = "600 14px Barlow"; const a = g.measureText(text[0]).width; g.font = "13px Barlow"; const w = Math.max(a, g.measureText(text[1]).width) + 20, x = Math.max(4, Math.min(plot() - w - 4, m - w / 2)), y = H - BOTTOM - 50;
    g.fillStyle = C.tag; g.beginPath(); g.roundRect(x, y, w, 44, 4); g.fill(); g.textAlign = "left"; g.fillStyle = C.ink; g.font = "600 14px Barlow"; g.fillText(text[0], x + 10, y + 14); g.fillStyle = C.soft; g.font = "13px Barlow"; g.fillText(text[1], x + 10, y + 31);
  }
  function summary([a, b]) { const v = s?.candles.filter((c) => c.t >= a - 1 && c.t < b) ?? []; if (!v.length) return null; const before = s.candles[s.candles.indexOf(v[0]) - 1]; // the previous close, so overnight jumps count
    return { from: v[0].t, to: Math.min(b, v.at(-1).t + s.step), open: before?.c ?? v[0].o, close: v.at(-1).c, high: Math.max(...v.map((c) => c.h)), low: Math.min(...v.map((c) => c.l)) }; }
  /** Where a candle ends. Months differ in length, and a week with a change of the clocks is an hour shorter, so the next candle decides. */
  const endOf = (c) => Math.min(c.t + s.step, s.candles[s.candles.indexOf(c) + 1]?.t ?? Infinity);
  function snap(a, b) { if (a > b) [a, b] = [b, a]; const x = near(a), y = near(b); return x && y ? [x.t, endOf(y)] : null; }
  const px = (e) => Math.max(0, Math.min(plot(), e.clientX - cv.getBoundingClientRect().left));
  const read = () => on.hover?.(hover === null ? null : near(hover));

  cv.onpointerdown = (e) => { if (e.button || !s) return; on.touch?.(); cv.setPointerCapture(e.pointerId); drag = at(px(e)); };
  cv.onpointermove = (e) => { hover = at(px(e)); if (drag !== null && Math.abs(X(hover) - X(drag)) > 4) { sel = snap(drag, hover); on.select?.(sel && summary(sel), false); } draw(); read(); };
  cv.onpointerup = (e) => { if (drag === null) return; const moved = Math.abs(px(e) - X(drag)) > 4; drag = null; if (moved) on.select?.(sel && summary(sel), true); draw(); };
  cv.onpointercancel = () => { drag = null; };
  cv.onpointerleave = () => { if (drag === null) { hover = null; draw(); read(); } };
  function move(a, b) { // a and b are positions, not times
    on.touch?.();
    const now = Date.now() / 1000, end = pos(now) + (b - a) * 0.04, min = 8; if (b - a < min) { const m = (a + b) / 2; a = m - min / 2; b = m + min / 2; }
    if (b > end) { a -= b - end; b = end; }
    if (inv(a) < now - 90 * 31557600) return; // nothing here is older than that
    view = [inv(a), inv(b)]; draw(); on.view?.(view);
  }
  function zoom(k, t) { const a = pos(view[0]), b = pos(view[1]), c = pos(t); move(c - (c - a) * k, c + (b - c) * k); }
  cv.addEventListener("wheel", (e) => { e.preventDefault(); if (!s) return; if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) { const a = pos(view[0]), b = pos(view[1]), d = (e.deltaX / plot()) * (b - a); move(a + d, b + d); } else zoom(Math.exp(Math.max(-60, Math.min(60, e.deltaY)) * (e.ctrlKey ? 0.012 : 0.0035)), at(px(e))); }, { passive: false });
  cv.onkeydown = (e) => {
    if (!s) return; const mid = hover ?? (view[0] + view[1]) / 2;
    if (e.key === "+" || e.key === "=") return zoom(0.7, mid); if (e.key === "-") return zoom(1.4, mid);
    if (e.key === "Escape") { on.touch?.(); sel = null; anchor = null; on.select?.(null, true); return draw(); }
    const d = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (!d) return; e.preventDefault();
    const c = near(mid); if (!c) return; const i = s.candles.indexOf(c), n = s.candles[Math.max(0, Math.min(s.candles.length - 1, i + d))]; if (!n) return; const was = c.t + s.step / 2; hover = n.t + s.step / 2;
    if (e.shiftKey) { on.touch?.(); anchor ??= was; sel = snap(anchor, hover); on.select?.(sel && summary(sel), true); } else anchor = null;
    draw(); read(); if (hover < view[0] || hover > view[1]) { const a = pos(view[0]), b = pos(view[1]); move(a + d * (b - a) * 0.5, b + d * (b - a) * 0.5); }
  };
  const ro = new ResizeObserver(draw); ro.observe(el); document.fonts.ready.then(draw);
  return {
    set(x) { if ("series" in x) { s = x.series; T = s ? s.candles.map((c) => c.t) : []; unit = s?.instrument.unit ?? "usd"; cv.setAttribute("aria-label", s ? `${s.instrument.name} price chart. Arrow keys read values, Shift with arrow keys highlights, plus and minus zoom.` : "Price chart"); } if ("view" in x) view = x.view; if ("sel" in x) sel = x.sel; if ("pins" in x) pins = x.pins; if ("hot" in x) hot = x.hot; if ("mode" in x) mode = x.mode; draw(); },
    /** Highlights the largest rise or fall on screen that takes no more than about a fifth of it. */
    biggest() {
      const v = s?.candles.filter((c) => c.t >= view[0] && c.t < view[1]) ?? []; if (v.length < 5) return;
      const most = Math.max(2, Math.round(v.length / 5)), size = (a, b) => (unit === "probability" ? Math.abs(b - a) : Math.abs(Math.log(b / a))); let best = 0, at = null;
      for (let i = 0; i < v.length; i++) for (let j = i; j < Math.min(v.length, i + most); j++) { const from = v[i - 1]?.c ?? v[i].o, z = from > 0 && (v[j].c > 0 || unit === "probability") ? size(from, v[j].c) : 0; if (z > best * 1.0001) { best = z; at = [v[i].t, endOf(v[j])]; } }
      if (at) { sel = at; on.select?.(summary(sel), true); draw(); }
    },
    /** Highlights a stretch by its times. A day or longer counts when most of it is inside. Gives back what is highlighted, or null when there are no prices. */
    select(a, b) {
      const v = s?.candles.filter((c) => { const e = endOf(c), m = (c.t + e) / 2; return s.step >= 86400 ? m >= a && m < b : c.t < b && e > a; }) ?? []; if (!v.length) return null;
      sel = [v[0].t, endOf(v.at(-1))]; const r = summary(sel); on.select?.(r, true); draw(); return r;
    },
    x: X, width: plot, summary: (r) => s && summary(r), zoomTo: (a, b) => move(pos(a), pos(b)), destroy() { ro.disconnect(); cv.remove(); },
  };
}
