// Explains which part of the work happens where, with the reader's own choices filled in.
import { PC, WIN } from "./shell/os.js";
import { html } from "./shell/preact.js";
import { KEYS, MODELS, megabytes } from "./words.js";
export function How({ suite, status }) {
  const s = suite.settings, claude = s.cleanup === "claude", model = status.models[s.model];
  return html`<main class="page-wrap"><div class="sheet-page how"><h1>How your voice becomes text</h1>
    <ol>
      <li><h2>You speak</h2><p>The microphone is on only while you hold ${KEYS[s.dictateKey]}, or during a long recording. For a long recording, press the key twice quickly, talk for up to 30 minutes, and press it once to finish. If you press ${WIN ? "Enter" : "Return"} instead, or right after, the app waits until the text is in place and then presses ${WIN ? "Enter" : "Return"} for you, which sends it in most chats.</p></li>
      <li><h2>This ${PC} turns the sound into words</h2><p>A speech model does this. It is a file of ${megabytes(model.size)} ${model.here ? `that is on this ${PC} now` : "that you download once"}, and it needs no internet or account. Claude has no part in this step and never gets the sound. You are using the ${MODELS[s.model][0].toLowerCase()} model, which you can change or remove in Settings.</p></li>
      <li><h2>${claude ? `This ${PC} tidies the words, then Claude improves them` : `This ${PC} tidies the words`}</h2><p>Rules on this ${PC} remove filler words such as “um”, apply your dictionary and snippets, and write numbers, dates and lists properly. ${claude ? `Then the text goes to Claude, which is better at sentences where you changed your mind halfway. If Claude is slow, unavailable or changes your meaning, you get this ${PC}'s version.` : "That finished version is what gets typed."}</p></li>
      <li><h2>The text appears where your cursor is</h2><p>The app pastes it, and then puts back what was on your clipboard.</p></li>
    </ol>
    <h2>Audio files</h2><p>You can also drop a recording anywhere on this window, or choose one from Home. Most audio and video files work. The file goes through the same steps, and the text is saved in History instead of being typed. ${claude ? "Claude gets the text of the file, never the sound. A long file uses Claude once for every eight minutes or so of speech. If other people are speaking in it, their words are sent too." : `All of it happens on this ${PC}.`} The file itself is only read, and no copy is kept.</p>
    <h2>What needs Claude</h2>
    <table><thead><tr><th>What you want to do</th><th>Without Claude</th><th>With Claude</th></tr></thead><tbody>
      <tr><td>Turn speech into words</td><td>Yes, on this ${PC}</td><td>The same, on this ${PC}</td></tr>
      <tr><td>Write down an audio file</td><td>Yes</td><td>Yes, and the text is tidied by Claude</td></tr>
      <tr><td>Remove filler words, and write punctuation, lists and dates</td><td>Yes, by rules</td><td>Yes, and better with tangled sentences</td></tr>
      <tr><td>Use your dictionary, snippets and styles</td><td>Yes</td><td>Yes</td></tr>
      <tr><td>Select text and say how to change it</td><td>No</td><td>Yes</td></tr>
      <tr><td>Work without the internet</td><td>Yes</td><td>Yes, using this ${PC}'s version</td></tr>
      <tr><td>What leaves your ${PC}</td><td>Nothing</td><td>Text, your dictionary words, and text you select for a change</td></tr></tbody></table>
    <p>${claude ? "Claude is on." : "Claude is off."} <button class="link" onClick=${() => suite.save({ cleanup: claude ? "local" : "claude" })}>${claude ? `Use this ${PC} only` : "Turn Claude on"}</button></p></div></main>`;
}
