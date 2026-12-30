import { html } from "./shell/preact.js";
/** The same moon as the app's icon. It glows while the computer stays awake. */
export const Moon = ({ on }) => html`<img class="moon" src=${on ? "awake.svg" : "asleep.svg"} alt=${on ? "Glowing moon" : "Gray moon"} width="76" height="76" />`;
