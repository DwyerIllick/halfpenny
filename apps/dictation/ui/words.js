// Names and sizes used in several places.
import { PC, WIN } from "./shell/os.js";
export const KEYS = WIN ? { rightOption: "Right Alt", rightControl: "Right Ctrl", leftControl: "Left Ctrl" } : { rightOption: "Right Option", rightCommand: "Right Command", rightControl: "Right Control", rightShift: "Right Shift", leftControl: "Left Control", fn: "Globe (Fn)" };
export const KINDS = [["messages", "Personal messages", `${WIN ? "" : "Messages, "}WhatsApp, Signal, Discord`], ["work", "Work chat", "Slack, Teams, Zoom"], ["email", "Email", `${WIN ? "Outlook, Thunderbird" : "Mail, Outlook"}, Gmail in a browser`], ["code", "Code editors and terminals", `Terminal, Visual Studio Code${WIN ? "" : ", Xcode"}`], ["other", "Everything else", "Notes, documents, web pages"]];
export const STYLES = {
  full: ["Full sentences", "Are you free tonight? I'll book a table for eight."], casual: ["Relaxed", "Are you free tonight? I'll book a table for eight"],
  lower: ["All small letters", "are you free tonight? i'll book a table for eight"], plain: ["Plain text", "Are you free tonight? I'll book a table for eight."],
};
export const NOTES = { full: "Full punctuation, with lists and email layout where they fit.", casual: "Normal capitals, but no period at the very end.", lower: "Small letters throughout, and no period at the very end.", plain: "Punctuation only. Nothing is laid out as a list or a letter." };
export const MODELS = { accurate: ["More accurate", `Handles names, accents and background noise better. ${WIN ? "On most PCs, text appears several seconds after you let go." : "Text appears about a second after you let go."}`], fast: ["Smaller and faster", WIN ? "Text appears a few seconds after you let go, and sooner on a fast PC. The best choice for most PCs." : "Text appears almost at once, with a few more mistakes. A good choice for an older Mac."] };
export const megabytes = (n) => `${Math.round(n / 1e6)} MB`;
export const time = (t) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
export const day = (t) => { const d = new Date(t), days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(t).setHours(0, 0, 0, 0)) / 864e5); return days === 0 ? "Today" : days === 1 ? "Yesterday" : d.toLocaleDateString([], { weekday: days < 7 ? "long" : undefined, month: "long", day: "numeric", year: d.getFullYear() === new Date().getFullYear() ? undefined : "numeric" }); };
