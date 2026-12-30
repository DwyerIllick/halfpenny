import { html } from "./preact.js";
const P = {
  settings: "M3 6h7M14 6h3M3 14h3M10 14h7M12 4a2 2 0 100 4 2 2 0 000-4M8 12a2 2 0 100 4 2 2 0 000-4", customize: "M4 16l1-4 8-8 3 3-8 8zM11.5 5.5l3 3",
  close: "M5 5l10 10M15 5L5 15", search: "M9 4a5 5 0 100 10A5 5 0 009 4M13 13l4 4", minimize: "M4 10h12", expand: "M12 3h5v5M17 3l-6 6M8 17H3v-5M3 17l6-6", shrink: "M16 9h-5V4M11 9l6-6M4 11h5v5M9 11l-6 6",
  star: "M10 3l2.1 4.6 4.9.6-3.6 3.4 1 5L10 14.1 5.6 16.6l1-5L3 8.2l4.9-.6z", chat: "M3 5h14v9H9l-4 3v-3H3z", trash: "M4 6h12M8 6V4h4v2M6 6l1 10h6l1-10", list: "M4 5h12M4 10h12M4 15h12", stop: "M6 6h8v8H6z", page: "M5 3h10v14H5zM8 7h4M8 10h4M8 13h2", timeline: "M3 10h14M6 7v6M11 7v6M15 7v6",
};
export const Icon = ({ name, filled }) => html`<svg class="icon" viewBox="0 0 20 20" width="18" height="18" fill=${filled ? "currentColor" : "none"} stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d=${P[name]} /></svg>`;
export const IconButton = ({ name, label, filled, ...rest }) => html`<button class="icon-button" type="button" aria-label=${label} title=${label} ...${rest}><${Icon} name=${name} filled=${filled} /></button>`;
