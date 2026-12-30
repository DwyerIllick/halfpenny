// Dropping audio files on the app: the whole window takes them, and History shows each one while it is being written down.
import { html, useEffect, useRef, useState } from "./shell/preact.js";
import { IconButton } from "./shell/icons.js";
const api = window.suite;
const holdsFiles = (e) => [...(e.dataTransfer?.types ?? [])].includes("Files");

/** Listens on the whole window. Returns true while files are held over it. */
export function useDrop(take) {
  const [over, setOver] = useState(false), latest = useRef(take); latest.current = take;
  useEffect(() => {
    let timer; const end = () => { clearTimeout(timer); setOver(false); };
    // The window hears "dragover" many times a second, so silence means the files have gone elsewhere.
    const hover = (e) => { if (!holdsFiles(e)) return; e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = "copy"; setOver(true); clearTimeout(timer); timer = setTimeout(end, 400); };
    const drop = (e) => { if (!holdsFiles(e)) return; e.preventDefault(); e.stopPropagation(); end(); latest.current([...e.dataTransfer.files]); };
    for (const n of ["dragenter", "dragover"]) addEventListener(n, hover, true); addEventListener("drop", drop, true);
    return () => { clearTimeout(timer); for (const n of ["dragenter", "dragover"]) removeEventListener(n, hover, true); removeEventListener("drop", drop, true); };
  }, []);
  return over;
}
/** A dialog element, because an open Settings sheet would cover anything else. */
export function DropCover({ over, ready }) {
  const box = useRef();
  useEffect(() => { const d = box.current; if (over && !d.open) d.showModal(); else if (!over && d.open) d.close(); }, [over]);
  return html`<dialog class="cover" ref=${box}><p>${ready ? "Drop to write it down" : "Finish setting up first"}</p><small>${ready ? "The text goes into your history" : "Then you can drop audio files here"}</small></dialog>`;
}
export const DropSpot = ({ tell }) => html`<div class="spot"><p>Drop an audio file here</p><small>Anywhere in this window works too. <button class="link" onClick=${() => api.chooseFiles().catch(tell)}>Choose a file</button></small></div>`;

const doing = (j) => (j.state === "waiting" ? "Waiting for the one before it" : j.state === "listening" ? `Turning speech into words, ${Math.round(j.part * 100)}%` : `Tidying the text${j.part ? `, ${Math.round(j.part * 100)}%` : ""}`);
/** Files on their way into History. Finished ones become ordinary rows, unless history is off. */
export const Jobs = ({ jobs, open, show, tell }) => jobs.length > 0 && html`<h2>${jobs.some((j) => !["done", "failed"].includes(j.state)) ? "Being written down" : "Audio files"}</h2><ul class="jobs">${jobs.map((j) => {
  const off = (label, name = "close") => html`<${IconButton} name=${name} label=${`${label} ${j.name}`} onClick=${() => { api.removeFile(j.id).catch(tell); if (open === j.id) show(null); }} />`;
  return html`<li key=${j.id} class=${open === j.id ? "on" : ""}>${j.state === "done" ? html`<button class="pick" onClick=${() => show(j.id)}><span>${j.name}</span><small>Not kept, because history is off</small></button>${off("Dismiss")}`
    : j.state === "failed" ? html`<div class="pick" role="alert"><span>${j.name}</span><small class="error">${j.why}</small></div>${off("Dismiss")}`
    : html`<div class="pick"><span>${j.name}</span><small>${doing(j)}</small>${j.state !== "waiting" && html`<progress value=${j.state === "tidying" && !j.part ? undefined : j.part} aria-label=${doing(j)}></progress>`}</div>${off("Stop", "stop")}`}</li>`; })}</ul>`;
