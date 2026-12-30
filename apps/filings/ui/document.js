// The report itself. Long reports are drawn in pieces, and the browser skips the work for pieces that are off screen.
import { findAll, findPassage, findQuote, foldWords } from "./match.js";
const PIECE = 40, TAG = { h: "h3", p: "p", li: "p" };
const draw = (b, i) => (b.k === "t" ? `<div class="t" data-i="${i}">${b.html}</div>` : b.k === "pre" ? `<pre data-i="${i}">${b.html}</pre>` : b.k === "img" ? `<p class="left-out" data-i="${i}">Picture left out${b.text ? `: ${b.text.replace(/[&<>"]/g, "")}` : ""}</p>` : `<${TAG[b.k]} data-i="${i}"${b.k === "li" ? ' class="li"' : ""}>${b.html}</${TAG[b.k]}>`);
const tall = (b) => (b.k === "t" || b.k === "pre" ? 24 + b.text.split("\n").length * 27 : 20 + Math.ceil(b.text.length / 88) * 27);

export function createDocument(box, on) {
  const page = box.appendChild(document.createElement("div")); page.className = "doc-page";
  let blocks = [], hits = [], hit = -1, passage = null, seen = -1, quiet = 0;
  const el = (i) => page.querySelector(`[data-i="${i}"]`);
  const mark = (name, ranges, priority = 0) => { if (!ranges.length) return CSS.highlights.delete(name); const h = new Highlight(...ranges); h.priority = priority; CSS.highlights.set(name, h); };
  const between = (a, b) => { const out = []; for (let i = a; i <= b; i++) { const e = el(i); if (e) out.push(e); } return out; };
  const top = () => { // the first paragraph in view, found by halving
    const kids = [...page.children], y = box.getBoundingClientRect().top + 60; let p = kids.find((k) => k.getBoundingClientRect().bottom > y); if (!p) return blocks.length - 1;
    for (const e of p.children) if (e.getBoundingClientRect().bottom > y) return Number(e.dataset.i); return Number(p.lastElementChild.dataset.i);
  };
  const scroll = () => { if (!blocks.length || !box.clientHeight) return; // hidden, so nothing can be measured
    const i = top(); if (i !== seen) { seen = i; on.place?.(i); } };
  let waiting = 0; box.addEventListener("scroll", () => { if (!waiting) waiting = requestAnimationFrame(() => { waiting = 0; scroll(); }); }, { passive: true });

  /** Scrolling to something far away can shift as the pieces on the way get their real height, so it is done until it settles. */
  function bring(target, block = "center") {
    const id = ++quiet; let n = 0, last = null;
    const step = () => { if (id !== quiet) return; const r = target instanceof Range ? target.getBoundingClientRect() : target.getBoundingClientRect(), b = box.getBoundingClientRect(), want = block === "start" ? 14 : Math.max(60, (b.height - Math.min(r.height, b.height)) / 2.4); box.scrollTop += r.top - b.top - want; if (++n < 12 && (last === null || Math.abs(r.top - b.top - want) > 1 || n < 3)) { last = r.top; requestAnimationFrame(step); } else scroll(); };
    (target instanceof Range ? target.startContainer.parentElement : target).scrollIntoView({ block: "center" }); step();
  }
  function pick() {
    const s = getSelection(); if (!s.rangeCount || s.isCollapsed) return false; const r = s.getRangeAt(0); if (!page.contains(r.commonAncestorContainer)) return false;
    const near = (n) => (n.nodeType === 1 ? n : n.parentElement)?.closest("[data-i]"); let a = near(r.startContainer), b = near(r.endContainer);
    if (!a) a = [...page.querySelectorAll("[data-i]")].find((e) => r.intersectsNode(e)); if (!b && a) b = [...page.querySelectorAll("[data-i]")].filter((e) => r.intersectsNode(e)).at(-1); if (!a || !b) return false;
    let from = Number(a.dataset.i), to = Number(b.dataset.i);
    if (to > from) { const head = new Range(); head.selectNodeContents(b); head.setEnd(r.endContainer, r.endOffset); if (!head.toString().trim()) to--; } // a triple click ends at the start of the next paragraph
    const text = s.toString().trim(); if (text.length < 2) return false;
    passage = r.cloneRange(); mark("passage", [passage]); on.select?.({ from, to, text }); return true;
  }
  box.addEventListener("pointerup", (e) => setTimeout(() => { if (!pick() && !e.target.closest?.("a") && passage && getSelection().isCollapsed) { api.passage(null); on.select?.(null); } }, 0));
  box.addEventListener("keyup", (e) => { if (e.shiftKey || e.key === "Shift") pick(); if (e.key === "Escape") { getSelection().empty(); api.passage(null); on.select?.(null); } });
  box.addEventListener("click", (e) => { const a = e.target.closest("a[data-to]"); if (a) { e.preventDefault(); on.jump?.(Number(a.dataset.to)); } });

  const api = {
    show(list) {
      quiet++; blocks = list; hits = []; hit = -1; seen = -1; passage = null; for (const n of ["passage", "cited", "found", "found-now"]) CSS.highlights.delete(n);
      page.textContent = ""; const parts = [];
      for (let i = 0; i < list.length; i += PIECE) { const some = list.slice(i, i + PIECE), h = some.reduce((n, b) => n + tall(b), 0); parts.push(`<section style="contain-intrinsic-size:auto ${h}px">${some.map((b, k) => draw(b, i + k)).join("")}</section>`); }
      page.innerHTML = parts.join(""); box.scrollTop = 0; if (list.length) { seen = 0; on.place?.(0); }
    },
    /** Goes to a paragraph and, when words are given, marks them there. */
    go(i, quote) {
      const e = el(i); if (!e) return; let r = quote ? findQuote([e], quote) : [];
      if (quote && !r.length) { const pair = between(i, i + 1); r = findQuote(pair, quote); }
      mark("cited", r.length ? r : quote ? [findPassage([e])].filter(Boolean) : [], 1); bring(r[0] ?? e, quote ? "center" : "start");
    },
    passage(p, move) { if (!p) { passage = null; mark("passage", []); return; } passage = findPassage(between(p.from, p.to), p.text); mark("passage", passage ? [passage] : []); if (move && passage) bring(passage.toString().length > 1500 ? el(p.from) : passage, passage.toString().length > 1500 ? "start" : "center"); },
    find(words) {
      const w = foldWords(words); hits = []; hit = -1; mark("found-now", []);
      if (w.length > 1) for (const e of page.querySelectorAll("[data-i]")) { hits.push(...findAll(e, w)); if (hits.length >= 2000) break; }
      mark("found", hits); if (hits.length) { const from = seen; hit = Math.max(0, hits.findIndex((r) => Number(r.startContainer.parentElement.closest("[data-i]").dataset.i) >= from)); api.step(0); }
      return { count: hits.length, at: hit };
    },
    step(d) { if (!hits.length) return { count: 0, at: -1 }; hit = (hit + d + hits.length) % hits.length; mark("found-now", [hits[hit]], 2); bring(hits[hit]); return { count: hits.length, at: hit }; },
    place: () => seen, clearCited: () => mark("cited", []),
    position: () => box.scrollTop, restore: (y) => { quiet++; box.scrollTop = y; },
  };
  return api;
}
