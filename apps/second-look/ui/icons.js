import { html } from "./shell/preact.js";
const P = { plus: "M10 4v12M4 10h12", attach: "M14.5 9.5l-5 5a3 3 0 01-4.3-4.2l5.8-5.8a2 2 0 012.9 2.8l-5.7 5.7a1 1 0 01-1.5-1.4l5-5", send: "M10 16V4.5M5 9.5l5-5 5 5", file: "M5 3h7l3 3v11H5zM12 3v3h3" };
export const Mark = ({ name, size = 18 }) => html`<svg class="icon" viewBox="0 0 20 20" width=${size} height=${size} fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d=${P[name]} /></svg>`;
