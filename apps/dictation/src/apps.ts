import type { Kind } from "./types.ts";
export interface Front { name: string; bundle: string; pid: number; title: string }
const APPS: [Kind, RegExp][] = [
  ["code", /^com\.apple\.(Terminal|dt\.Xcode)$|iterm2|ghostty|warp|alacritty|kitty|wezterm|com\.microsoft\.VSCode|vscodium|cursor|todesktop|jetbrains|sublimetext|dev\.zed|nova|windsurf|com\.anthropic\.claudefordesktop|com\.google\.android\.studio|neovide|macvim|^(windowsterminal|wt|powershell|pwsh|cmd|conhost|openconsole|mintty|code|code - insiders|devenv|notepad\+\+|idea64|pycharm64|webstorm64|rider64|clion64|goland64|studio64|putty|zed|claude)\.exe$/i],
  ["email", /^com\.apple\.mail$|outlook|spark|superhuman|airmail|mimestream|thunderbird|protonmail|proton\.mail|canary|^(olk|hxoutlook|em client|mailclient)\.exe$/i],
  ["work", /slack|microsoft\.teams|webex|zoom|mattermost|zulip|rocket\.chat|google\.chat|^(ms-teams|teams)\.exe$/i],
  ["messages", /MobileSMS|whatsapp|telegram|signal|discord|messenger|wechat|xinWeChat|line\.mac|beeper|viber/i],
];
const BROWSER = /safari|chrome|chromium|firefox|zen|edgemac|brave|vivaldi|opera|arc|company\.thebrowser|orion|duckduckgo|^msedge\.exe$/i;
/** Web apps put their own name in the window title, as a part by itself. "How Gmail was made" is not Gmail. */
const site = (names: string) => new RegExp(`^[^\\p{L}]*(?:${names})$`, "u");
const SITES: [Kind, RegExp][] = [
  ["email", site("Gmail|.* Mail|Outlook|Fastmail|Superhuman")], ["work", site("Slack|Microsoft Teams|Google Chat|Chat|Mattermost|Zulip")],
  ["messages", site("WhatsApp|WhatsApp Web|Messenger|Telegram|Telegram Web|Discord|Instagram|Google Messages for web|Messages for web")], ["code", site("GitHub Codespaces|CodeSandbox|Replit|StackBlitz|Colab")],
];
export function kindOf(f: Front): Kind {
  if (BROWSER.test(f.bundle)) { const parts = f.title.split(/\s[-–—|]\s/).map((x) => x.trim()), ends = [...parts.slice(-3), parts[0]!]; return SITES.find(([, r]) => ends.some((x) => r.test(x)))?.[0] ?? "other"; }
  return APPS.find(([, r]) => r.test(f.bundle))?.[0] ?? "other";
}
/** Apps where a pasted line break could run a command. */
export const isTerminal = (f: Front) => /^com\.apple\.Terminal$|iterm2|ghostty|warp|alacritty|kitty|wezterm|^(windowsterminal|wt|powershell|pwsh|cmd|conhost|openconsole|mintty|putty)\.exe$/i.test(f.bundle);
