// The part of Settings about which Minecraft the companion speaks.
import { html } from "./shell/preact.js";
import { GetTranslator } from "./translator.js";
const api = window.suite;
export function Version({ settings, known, go, save }) {
  const { newest, translator: t } = known;
  return html`<label class="field"><span>Minecraft version<small>${settings.gameVersion === "auto" ? `The companion uses the same version as the world. By itself it plays Java Edition from 1.8 to ${newest}.` : "Only for servers that let in several versions. If joining fails, go back to Automatic."}</small></span><select value=${settings.gameVersion} onChange=${(e) => save({ gameVersion: e.target.value })}><option value="auto">Automatic</option>${known.versions.map((v) => html`<option value=${v}>${v}</option>`)}</select></label>
    ${t?.offered && html`<div class="field"><span>Translator for newer worlds<small>Lets the companion join worlds up to ${t.reach}, and Realms. It is a separate free program called <a href="https://github.com/ViaVersion/ViaProxy" target="_blank">ViaProxy</a>, running on <a href="https://adoptium.net" target="_blank">Java from Eclipse Temurin</a>, each under its own license. It never gets your Microsoft sign-in.</small></span>${t.installed ? html`<button type="button" class="button" onClick=${go(() => api.removeTranslator())}>Remove</button>` : html`<${GetTranslator} translator=${t} short=${true} />`}</div>`}`;
}
