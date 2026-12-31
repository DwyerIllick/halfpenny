// The report itself. Long reports are drawn in pieces, and the browser skips the work for pieces that are off screen.
import { findAll, findPassage, findQuote, foldWords, normal } from "./match.js";
const PIECE = 40, TAG = { h: "h3", p: "p", li: "p" };
const draw = (b, i) => (b.k === "t" ? `<div class="t" data-i="${i}">${b.html}</div>` : b.k === "pre" ? `<pre data-i="${i}">${b.html}</pre>` : b.k === "img" ? `<p class="left-out" data-i="${i}">Picture left out${b.text ? `: ${b.text.replace(/[&<>"]/g, "")}` : ""}</p>` : `<${TAG[b.k]} data-i="${i}"${b.k === "li" ? ' class="li"' : ""}>${b.html}</${TAG[b.k]}>`);
const tall = (b) => (b.k === "t" || b.k === "pre" ? 24 + b.text.split("\n").length * 27 : 20 + Math.ceil(b.text.length / 88) * 27);

export function createDocument(box, on) {
  const page = box.appendChild(document.createElement("div")); page.className = "doc-page";
  let blocks = [], hits = [], hit = -1, passage = null, seen = -1, quiet = 0, held = false, keys = null;
  const el = (i) => page.querySelector(`[data-i="${i}"]`);
  const mark = (name, ranges, priority = 0) => { if (!ranges.length) return CSS.highlights.delete(name); const h = new Highlight(...ranges); h.priority = priority; CSS.highlights.set(name, h); };
  const between = (a, b) => { const out = []; for (let i = a; i <= b; i++) { const e = el(i); if (e) out.push(e); } return out; };
  const top = () => { // the first paragraph in view, found by halving
    const kids = [...page.children], y = box.getBoundingClientRect().top + 20; let p = kids.find((k) => k.getBoundingClientRect().bottom > y); if (!p) return blocks.length - 1;
    for (const e of p.children) if (e.getBoundingClientRect().bottom > y) return Number(e.dataset.i); return Number(p.lastElementChild.dataset.i);
  };
  const scroll = () => { if (!blocks.length || !box.clientHeight) return; // hidden, so nothing can be measured
    const i = top(); if (i !== seen) { seen = i; on.place?.(i); } remember(); };
  let waiting = 0; box.addEventListener("scroll", () => { if (!waiting) waiting = requestAnimationFrame(() => { waiting = 0; scroll(); }); }, { passive: true });

  // Changing the width of the panel or the size of the letters moves every line, so the place is found again. A passage that was in view stays in view.
  let shape = "", spot = null, settling = -1, going = null; // `going` is a scroll to somewhere that hasn't arrived yet
  const shapeNow = () => (page.clientWidth ? `${page.clientWidth} ${box.clientHeight} ${getComputedStyle(page).fontSize}` : ""); // empty while hidden
  const inSight = (r) => { const b = box.getBoundingClientRect(); return r.bottom > b.top && r.top < b.bottom; };
  const remember = () => { if (settling === quiet || (shape && shapeNow() !== shape)) return; /* the lines have moved or are moving, and what is in view now says nothing. A scroll event can come before the notice of a new size. */ const e = el(seen); if (!e) return; const p = passage && passage.getBoundingClientRect(), r = p?.height && inSight(p) ? p : e.getBoundingClientRect(); spot = { at: r === p ? passage : e, share: (box.getBoundingClientRect().top - r.top) / (r.height || 1) }; };
  // The report is hidden while another one loads, and the browser ignores scrolling then and later goes back to the old place. So the place wanted is set once it can be seen.
  let later = null;
  const settle = () => { if (later === null || !box.clientHeight) return; box.scrollTop = later; later = null; shape = shapeNow() || shape; scroll(); };
  const put = (y) => { quiet++; later = y; settle(); if (later !== null) requestAnimationFrame(settle); };
  function keep() { if (going && going.id === quiet) { shape = shapeNow() || shape; return bring(going.target, going.block); } const s = spot, id = ++quiet; let n = 0; shape = shapeNow() || shape; if (!s) return; settling = id; const step = () => { if (id !== quiet) return; const r = s.at.getBoundingClientRect(), b = box.getBoundingClientRect(); let below = -s.share * r.height; if (s.at === passage && below >= 0) below = Math.max(14, Math.min(below, b.height - r.height - 30)); /* a smaller window must not cut the passage off */ box.scrollTop += r.top - b.top - below; if (++n < 4) requestAnimationFrame(step); else { settling = -1; scroll(); } }; step(); }
  const sizes = new ResizeObserver(() => { settle(); const now = shapeNow(); if (!now || !blocks.length || now === shape) return; const first = !shape; shape = now; if (!first) keep(); }); sizes.observe(page); sizes.observe(box);

  /** Scrolling to something far away can shift as the pieces on the way get their real height, so it is done until it settles. */
  function bring(target, block = "center") {
    const id = ++quiet; let n = 0, last = null; going = { id, target, block }; later = null;
    const step = () => { if (id !== quiet) return; const r = target instanceof Range ? target.getBoundingClientRect() : target.getBoundingClientRect(), b = box.getBoundingClientRect(), want = typeof block === "number" ? block : block === "start" ? 14 : Math.max(60, (b.height - Math.min(r.height, b.height)) / 2.4); box.scrollTop += r.top - b.top - want; if (++n < 12 && (last === null || Math.abs(r.top - b.top - want) > 1 || n < 3 || (shape && shapeNow() !== shape))) { last = r.top; requestAnimationFrame(step); } else { going = null; scroll(); } };
    (target instanceof Range ? target.startContainer.parentElement : target).scrollIntoView({ block: "center" }); step();
  }
  function pick() {
    const s = getSelection(); if (!s.rangeCount || s.isCollapsed) return false; const r = s.getRangeAt(0); if (!page.contains(r.commonAncestorContainer)) return false;
    const near = (n) => (n.nodeType === 1 ? n : n.parentElement)?.closest("[data-i]"); let a = near(r.startContainer), b = near(r.endContainer);
    if (!a) a = [...page.querySelectorAll("[data-i]")].find((e) => r.intersectsNode(e)); if (!b && a) b = [...page.querySelectorAll("[data-i]")].filter((e) => r.intersectsNode(e)).at(-1); if (!a || !b) return false;
    let from = Number(a.dataset.i), to = Number(b.dataset.i);
    if (to > from) { const head = new Range(); head.selectNodeContents(b); head.setEnd(r.endContainer, r.endOffset); if (!head.toString().trim()) to--; } // a triple click ends at the start of the next paragraph
    const text = s.toString().trim(); if (text.length < 2) return false;
    keys = null; passage = r.cloneRange(); mark("passage", [passage]); remember(); on.select?.({ from, to, text }); return true;
  }
  const none = () => { keys = null; api.passage(null); on.select?.(null); }, letGo = (e) => { held = false; setTimeout(() => { if (!pick() && !e.target.closest?.("a") && passage && getSelection().isCollapsed) none(); }, 0); };
  box.addEventListener("pointerdown", () => { held = true; on.hand?.(); }); box.addEventListener("wheel", () => on.hand?.(), { passive: true }); box.addEventListener("pointerup", letGo);
  addEventListener("pointerup", (e) => { if (held && !box.contains(e.target)) letGo(e); }); // the drag ended outside the report
  box.addEventListener("keyup", (e) => { if ((e.shiftKey || e.key === "Shift") && !keys) pick(); if (e.key === "Escape") { getSelection().empty(); none(); } });
  /** Without a mouse: Shift and the down arrow choose the paragraph in view, then more of them. Shift and the up arrow choose fewer. */
  box.addEventListener("keydown", (e) => {
    on.hand?.(); const d = { ArrowDown: 1, ArrowUp: -1 }[e.key]; if (!d || !e.shiftKey || e.metaKey || e.ctrlKey || e.altKey || !blocks.length || !getSelection().isCollapsed) return; e.preventDefault();
    if (!keys) keys = { from: Math.max(0, seen), to: Math.max(0, seen) }; else if (d > 0) keys.to = Math.min(blocks.length - 1, keys.to + 1); else if (keys.to > keys.from) keys.to--; else keys.from = keys.to = Math.max(0, keys.from - 1);
    const r = findPassage(between(keys.from, keys.to), ""); if (!r) return; passage = r; mark("passage", [r]); el(keys.to).scrollIntoView({ block: "nearest" }); on.select?.({ ...keys, text: blocks.slice(keys.from, keys.to + 1).map((b) => b.text).join("\n") });
  });
  box.addEventListener("click", (e) => { const a = e.target.closest("a[data-to]"); if (a) { e.preventDefault(); on.jump?.(Number(a.dataset.to)); } });

  /** Where words stand now. A newer version of the app may split a report a little differently, which moves the numbers of the paragraphs. */
  function near(i, words) {
    const w = normal(words ?? "").slice(0, 60), has = (k) => blocks[k] && normal(blocks[k].text).includes(w); if (w.length < 12 || has(i)) return i;
    for (let d = 1; d < blocks.length; d++) { if (has(i - d)) return i - d; if (has(i + d)) return i + d; } return i;
  }
  const rangesOf = (m) => { const d = near(m.from, m.text) - m.from, from = m.from + d, to = m.to + d, r = m.text ? findQuote(between(from, to), m.text) : []; return { from, to, ranges: r.length ? r : [findPassage(between(from, to), m.text)].filter(Boolean) }; };

  const api = {
    show(list) {
      quiet++; blocks = list; hits = []; hit = -1; seen = -1; passage = null; keys = null; spot = null; for (const n of ["passage", "cited", "found", "found-now", "marked"]) CSS.highlights.delete(n);
      page.textContent = ""; const parts = [];
      for (let i = 0; i < list.length; i += PIECE) { const some = list.slice(i, i + PIECE), h = some.reduce((n, b) => n + tall(b), 0); parts.push(`<section style="contain-intrinsic-size:auto ${h}px">${some.map((b, k) => draw(b, i + k)).join("")}</section>`); }
      page.innerHTML = parts.join(""); put(0); if (list.length) { seen = 0; on.place?.(0); }
    },
    /** Goes to a paragraph and, when words are given, marks them there. */
    go(i, quote) {
      let e = el(i); if (!e) return; let r = quote ? findQuote([e], quote) : [];
      if (quote && !r.length) { const pair = between(i, i + 1); r = findQuote(pair, quote); if (!r.length) { const n = near(i, quote); if (n !== i) { e = el(n); r = findQuote([e], quote); } } }
      mark("cited", r.length ? r : quote ? [findPassage([e])].filter(Boolean) : [], 1); bring(r[0] ?? e, quote ? "center" : "start");
    },
    /** Marks passages that Claude chose. `at` is the one to select as if by hand, or -1 for none. Gives back what is selected. */
    marks(list, at = -1, move = false) {
      const all = list.map(rangesOf).filter((m) => m.ranges.length); mark("marked", all.flatMap((m) => m.ranges)); const m = at < 0 ? null : list[at] && rangesOf(list[at]); if (!m?.ranges.length) return null;
      keys = null; const whole = new Range(); whole.setStart(m.ranges[0].startContainer, m.ranges[0].startOffset); whole.setEnd(m.ranges.at(-1).endContainer, m.ranges.at(-1).endOffset); passage = whole; mark("passage", [whole], 1); mark("cited", []);
      if (move) { const long = whole.getBoundingClientRect().height > box.clientHeight * 0.8; bring(long ? el(m.from) : whole, long ? "start" : "center"); } return { from: m.from, to: m.to, text: list[at].text || blocks.slice(m.from, m.to + 1).map((b) => b.text).join("\n") };
    },
    passage(p, move) { if (!p) { passage = null; mark("passage", []); return; } keys = null; { const d = near(p.from, p.text) - p.from; if (d && el(p.to + d)) p = { ...p, from: p.from + d, to: p.to + d }; } passage = findPassage(between(p.from, p.to), p.text); mark("passage", passage ? [passage] : []); if (move && passage) bring(passage.toString().length > 1500 ? el(p.from) : passage, passage.toString().length > 1500 ? "start" : "center"); },
    find(words) {
      const w = foldWords(words); hits = []; hit = -1; mark("found-now", []);
      if (w.length > 1) for (const e of page.querySelectorAll("[data-i]")) { hits.push(...findAll(e, w)); if (hits.length >= 2000) break; }
      mark("found", hits); if (hits.length) { const from = seen; hit = Math.max(0, hits.findIndex((r) => Number(r.startContainer.parentElement.closest("[data-i]").dataset.i) >= from)); api.step(0); }
      return { count: hits.length, at: hit };
    },
    step(d) { if (!hits.length) return { count: 0, at: -1 }; hit = (hit + d + hits.length) % hits.length; mark("found-now", [hits[hit]], 2); bring(hits[hit]); return { count: hits.length, at: hit }; },
    place: () => seen, keep, clearCited: () => mark("cited", []),
    /** The place as a paragraph and its distance from the top, because heights are only estimates until a part has been on screen. */
    position: () => ({ i: Math.max(0, seen), from: el(Math.max(0, seen))?.getBoundingClientRect().top - box.getBoundingClientRect().top }), restore: (p) => { const e = el(p?.i); if (e) bring(e, Number.isFinite(p.from) ? p.from : "start"); },
  };
  return api;
}
