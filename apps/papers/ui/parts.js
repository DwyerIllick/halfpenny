// Small pieces that several screens use.
import { html, useEffect, useRef } from "./shell/preact.js";

export const Badges = ({ p }) => html`${p.retracted && html`<b class="badge bad">Retracted</b>`}${p.concern && !p.retracted && html`<b class="badge bad">Warning from its journal</b>`}${p.preprint && html`<b class="badge">Not yet peer reviewed</b>`}${p.own && html`<b class="badge">${p.own.matched ? "Your PDF" : "Your PDF, not looked up"}</b>`}`;
/** A small window over the app. */
export function Modal({ open, close, label, children }) {
  const box = useRef();
  useEffect(() => { const d = box.current; if (open && !d.open) d.showModal(); if (!open && d.open) d.close(); }, [open]);
  return html`<dialog class="sheet small" ref=${box} aria-label=${label} onClose=${close} onMouseDown=${(e) => e.target === box.current && close()}><div class="sheet-body">${open && children}</div></dialog>`;
}
/** A button that opens a small panel. Pressing something in it closes it, unless `stay` is set. */
export function Menu({ label, on, stay, left, children }) {
  const box = useRef(), shut = () => { box.current.open = false; };
  return html`<details class="menu ${left ? "left" : ""}" ref=${box} onKeyDown=${(e) => { if (e.key === "Escape") { shut(); box.current.querySelector("summary").focus(); } }} onFocusOut=${(e) => { if (e.relatedTarget && !box.current.contains(e.relatedTarget)) shut(); }}><summary class="tool ${on ? "active" : ""}">${label}</summary><div onClick=${(e) => { if (!stay && e.target.closest("button")) shut(); }}>${children}</div></details>`;
}
/** Closes open menus when something outside them is pressed. */
export const closeMenus = (e) => { for (const d of document.querySelectorAll("details.menu[open]")) if (!d.contains(e.target)) d.open = false; };
