// What the window says about each situation.
import { PC, WIN } from "./shell/os.js";
/** The headline and the line below it. `ask` shows the button that gives permission. */
export function describe(s) {
  const claude = s.sessions === 1 ? "Claude is working." : `${s.sessions} Claude sessions are working.`, stay = `Your ${PC} is staying awake`;
  if (s.wanted) {
    if (s.lid.permission === "ask") return { headline: `Your ${PC} is awake while the lid is open`, detail: `${s.manual ? "" : `${claude} `}To keep going with the lid closed, it needs your permission once.`, ask: true };
    if (!s.lid.held && s.lid.permission === "ok") return { headline: `Your ${PC} is awake while the lid is open`, detail: `${WIN ? "Windows" : "macOS"} hasn't allowed it to stay awake with the lid closed. ${WIN ? "On a company's computer, that can be a rule set by the company." : "Quit completely, open it again and choose Allow it."}`, wrong: true };
    if (!WIN && s.lid.held && !s.lid.ours && !s.manual) return { headline: stay, detail: `${claude} Something outside this app also keeps your ${PC} awake, so it may stay awake afterwards.` };
    return { headline: stay, detail: s.manual ? "You chose to keep it awake all the time." : `${claude} Your ${PC} can sleep again when the work is done.` };
  }
  if (!WIN && s.lid.held) return { headline: stay, detail: "Something outside this app asked for this, so Keep Awake is leaving it alone. To undo it, see “How does this work?”" };
  if (s.auto && s.hooks === "off") return { headline: "Claude can't be noticed right now", detail: "Hooks are switched off in Claude Code's settings, and this app needs them to notice when Claude works.", wrong: true };
  if (s.auto && s.hooks !== "ok") return { headline: "Claude can't be noticed right now", detail: "The lines this app added to Claude Code's settings are gone. Untick the first box and tick it again to put them back.", wrong: true };
  return { headline: `Your ${PC} will sleep as usual`, detail: s.auto ? "Claude isn't working right now." : "Both options are off." };
}
export const HELP = [
  ["What Keep Awake does", `Normally a ${WIN ? "laptop" : "Mac"} goes to sleep when you close the lid, and whatever it was doing pauses. Keep Awake holds off sleep while there is work to finish.`],
  ["Stay awake while Claude is working", `It notices by itself when Claude Code starts and finishes, in a terminal or in the Claude app on this ${PC}. You can close this window or quit the app, and Keep Awake carries on. To stop it, untick both boxes. If a terminal is closed while Claude is working in it, your ${PC} can sleep again within seconds.`],
  ["Keep awake all the time", "For anything else you want to leave running, such as a long download. Untick the first box, then tick this one. Remember to untick it when you are done."],
  ["The moon", `A glowing moon means your ${PC} is staying awake. A gray moon means it will sleep as usual.`],
  ["Before you close the lid", ["A laptop that stays awake inside a bag can get very hot. Give it air.", "Staying awake uses battery.", "This does not keep you online. If you will lose Wi-Fi, use your phone's hotspot.", `If Claude stops to ask you something, your ${PC} stays awake while it waits, for up to 12 hours.`, ...(WIN ? ["Some newer laptops still go to sleep on battery power, whatever an app asks for. Try it once before you rely on it, or plug in the charger."] : [])]],
  ["What it changes on your computer", WIN ? ["Ticking the first box adds a few lines to Claude Code's settings file, so that Claude Code can report when it starts and stops. Unticking it removes them.", "While your PC has to stay awake, the Windows setting for closing the lid is changed to “do nothing”. Afterwards it goes back to what you had.", "What Claude works on is never read, and nothing is sent anywhere."]
    : ["Ticking the first box adds a few lines to Claude Code's settings file, so that Claude Code can report when it starts and stops. Unticking it removes them.", "The permission lets this Mac's sleep be switched off and on without your password. It allows nothing else.", "What Claude works on is never read, and nothing is sent anywhere.", "Before you delete the app, open Settings and choose Remove, which undoes all of this."]],
  ["If something looks wrong", WIN ? "Sessions of Claude Code that were already open may have to be started again before they are noticed." : ["Sessions of Claude Code that were already open may have to be started again before they are noticed.", "If something outside this app keeps your Mac awake and you want it to stop, open the Terminal app, paste the line below, press Return and type your password."], WIN ? null : "sudo pmset -a disablesleep 0"],
];
