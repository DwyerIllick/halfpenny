import type { Place, Trouble } from "./types.ts";
import { isPrivate, type Code } from "./world.ts";

export interface Ending { kind: "error" | "kicked" | "end" | "timeout" | "crash" | "stuck" | "hung" | "left" | "exit"; reason: string; joined: boolean; code?: Code; about?: string }
export interface Around { place: Place | null; account: "offline" | "microsoft"; name: string; newest: string; /** Set when the translator is available on this computer. */ reach?: string }
interface Said { title: string; help: string; again?: boolean }

const OLDER = (newest: string) => `To play together, use ${newest} or 1.21.6. In the Minecraft Launcher, choose Installations, then New installation, pick the version and press Play. In Lunar Client, pick the version beside the Launch button. Then make a new world, because opening a newer world in an older version can damage it.`;
const OPEN_LAN = "In Minecraft, open the world, press Escape, choose Open to LAN, then Start LAN World.";

function byCode(code: Code, about: string, a: Around): Said {
  const lan = a.place?.kind === "lan", host = a.place && a.place.kind !== "realm" ? a.place.host : "", here = /^(127\.|localhost$|::1$)/.test(host);
  switch (code) {
    case "no-address": return { title: `There is no server called ${about}`, help: "Check the spelling, or copy the address from the server's website or from your Multiplayer list. If it is right, check that this computer is online." };
    case "refused": return here || lan
      ? { title: "No world is open at that port", help: `${OPEN_LAN} Minecraft then shows a line in the chat such as “Local game hosted on port 51234”. The number is different every time, so an old one stops working.` }
      : { title: "The server is there, but Minecraft isn't running on it", help: "The computer answered and said nothing is open at that port. Check the port with the server's owner, and that the server is switched on." };
    case "silent": return isPrivate(host)
      ? { title: "The other computer didn't answer", help: "Check that both computers use the same Wi-Fi and not a guest network, that the address is still right, and that the other computer's firewall lets Minecraft accept connections. On Windows, choose Allow access when it asks about Java.", again: true }
      : { title: "The server didn't answer", help: "It may be off, or starting up. Try joining it from your own Minecraft. If that works, check that the address and port here are exactly the same.", again: true };
    case "unreachable": return isPrivate(host)
      ? process.platform === "win32" ? { title: "This PC couldn't reach that address", help: "Check that both computers are on the same Wi-Fi and not on a guest network. The other computer's firewall also has to let Minecraft accept connections.", again: true } : { title: "This Mac couldn't reach that address", help: "macOS may be blocking it. Open System Settings, then Privacy & Security, then Local Network, and turn on Halfpenny Companion. Also check that both computers are on the same Wi-Fi.", again: true }
      : { title: "This computer couldn't reach the server", help: "Check that this computer is online. A VPN (a service that reroutes your connection) or a work or school network can also block game servers.", again: true };
    case "not-minecraft": return { title: "Something answered, but it isn't a Minecraft Java world", help: `${about} belongs to another program, or to a Bedrock Edition server (the edition for phones, consoles and Minecraft for Windows). Check the port, and that the world is Java Edition. A server that is still starting up can also cause this, so try once more in a minute.`, again: true };
    case "needs-translator": return { title: `This world runs ${about}, so the companion needs a translator`, help: `By itself the companion plays up to ${a.newest}. A free extra part lets it join worlds up to ${a.reach}. Choose Get the translator below. It is about 110 MB and is downloaded once.` };
    case "translator-failed": return { title: "The translator didn't start", help: "Try again. If it happens twice, remove the translator in Settings and get it again.", again: true };
    case "too-new": if (a.reach) return { title: `This world runs ${about}, which is too new`, help: `Even with the translator, the companion can join worlds only up to ${a.reach}. ${a.place?.kind === "realm" ? "Realms always update to the newest Minecraft, so an update of this app is needed." : OLDER(a.newest)}` };
      return a.place?.kind === "realm"
      ? { title: `This Realm runs ${about}, which is newer than the companion can play`, help: `The companion can play up to ${a.newest}. Realms always update to the newest Minecraft, so this can't be changed from here. Use a world opened to your network, or a server, that runs ${a.newest} or 1.21.6.` }
      : { title: `This world runs ${about}, which is newer than the companion can play`, help: `The companion can play up to ${a.newest}. ${lan || here ? OLDER(a.newest) : `Some servers also let in older versions. Ask the owner, or look on its website. If this one does, choose ${a.newest} as the Minecraft version in Settings and try again.`}` };
    case "too-old": return { title: `This world runs ${about}, which the companion can't play`, help: `It can play Java Edition from 1.8 to ${a.newest}. If the server lets in other versions, choose one as the Minecraft version in Settings.` };
    case "snapshot": return { title: `This world runs a test version, ${about}`, help: `The companion can only play finished versions, up to ${a.newest}. ${OLDER(a.newest)}` };
    case "same-account": return { title: `${about} is already in that world`, help: "The companion is signed in with the account you are playing with, and one account can't be in a world twice. Choose Use another account, then sign in with your second one. If the sign-in page picks the wrong one, use a private browser window." };
    case "needs-account": return { title: "The companion isn't signed in yet", help: "Choose Use another account, and sign in with the companion's own Microsoft account." };
    case "realm-needs-account": return { title: "Realms only let in Microsoft accounts", help: "Choose Use another account, and sign in with the companion's own Microsoft account." };
    case "realm-closed": return { title: "The Realm didn't open", help: "It can take a minute to wake up. Check in Minecraft that the Realm is open and that its subscription hasn't ended, then try again.", again: true };
    case "no-java": return { title: "This Microsoft account can't play Java Edition", help: "Either it doesn't own Minecraft: Java Edition, or it hasn't chosen a player name yet. Open minecraft.net, sign in with the same account and look under My Games. If you signed in with the wrong account, sign in again and pick the other one." };
    case "busy": return { title: "Minecraft's sign-in service wants a short break", help: "It was asked too often in a short time. Wait about five minutes, then try again. Trying sooner makes the wait longer." };
    case "microsoft-down": return { title: "Minecraft's sign-in service isn't working right now", help: "The problem is on their side. Your account is fine. Try again in a few minutes.", again: true };
    case "offline": return { title: "Microsoft couldn't be reached", help: "Check that this computer is online, then try again.", again: true };
    case "no-xbox": return { title: "This account needs an Xbox profile first", help: "Minecraft uses Xbox to sign in, even without a console. Open the Minecraft Launcher or xbox.com once with this account, follow the steps, then sign in here again." };
    case "child": return { title: "This is a child's account that needs a parent's permission", help: "A parent has to add it to a Microsoft family at account.microsoft.com/family and allow online play. An adult's account works without this." };
    case "region": return { title: "Xbox isn't available in this account's country", help: "Microsoft decides this from the country set for the account, and the app can't change it." };
    case "age": return { title: "Microsoft wants to check this account's age", help: "Sign in at account.microsoft.com with this account and follow the steps there, then try again." };
    case "xbox-banned": return { title: "Microsoft has suspended this account from online play", help: "The reason and the end date are at enforcement.xbox.com." };
    case "sign-in-expired": return { title: "The companion's sign-in no longer works", help: "This happens after a password change or a long break. Choose Use another account and sign in again." };
    case "code-expired": return { title: "The code ran out before it was used", help: "A code works for 15 minutes. Choose Sign in to get a new one." };
    case "multiplayer-off": return { title: "This account isn't allowed to play online", help: "Its Xbox privacy settings may block multiplayer, which is common for a child's account. Look at account.xbox.com under Privacy & online safety." };
  }
}

const about = (a: Around): [RegExp, Said][] => [
  [/white-?list/i, { title: `${a.name} isn't on this server's list of allowed players`, help: `Ask the owner to add it, by typing /whitelist add ${a.name} in the game or the server's console. Then try again.` }],
  [/\bbanned\b|multiplayer\.disconnect\.(?:banned|ip_banned)/i, { title: `${a.name} is banned from this server`, help: "Only the server's owner can change that." }],
  [/unverified_username|failed to verify username|not authenticated with|invalid.?session|not_authenticated/i, a.account === "offline"
    ? { title: "This world needs a Microsoft account", help: "An offline name only works on servers that allow it. Worlds opened from the normal game don't. Choose Use another account, and sign in with a second Microsoft account that owns Minecraft: Java Edition." }
    : { title: "The world didn't accept the companion's sign-in", help: "Choose Use another account and sign in again. If it still happens, close the world, open it to LAN again and use the new port.", again: false }],
  [/Authentication cancelled/, { title: "Minecraft's sign-in service didn't answer in time", help: "Try again. If it keeps happening, leave the world, choose Use another account and sign in again.", again: true }],
  [/authservers_down|authentication servers (?:are )?(?:down|unavailable)/i, { title: "Minecraft's sign-in service isn't working right now", help: "The world can't check who the companion is. Try again in a few minutes.", again: true }],
  [/\blog ?in (?:timeout|timed out|time)|\/(?:login|register)\b|(?:not|must|please) (?:be )?(?:registered?|log(?:ged)? ?in)\b/i, { title: "This server asks players to log in with a password", help: "Some servers without Microsoft accounts make every player type a password as a command after joining. The companion never uses commands, so it can't do that. Ask the owner to exempt it, or use another server." }],
  [/duplicate_login|logged in from another location|name_taken|already (?:connected|online|playing|logged in)/i, { title: `${a.name} is already in the game`, help: a.account === "microsoft" ? "One account can't be in a world twice. Choose Use another account, and sign in with one that isn't yours." : "Choose Use another account, and give the companion a different name." }],
  [/multiplayer\.disconnect\.(?:outdated_client|outdated_server|incompatible)|outdated (?:client|server)|incompatible (?:client|version)|unsupported (?:client )?version|please use (?:minecraft|version|\d)/i, { title: "The server wants a different Minecraft version", help: `In Settings, set the Minecraft version to the one the server asks for, or to Automatic. The companion can play from 1.8 to ${a.newest}.` }],
  [/server_full|server is full/i, { title: "The server is full", help: "It joins as soon as somebody has left, if it was in the world before. Otherwise try again later.", again: true }],
  [/(?:requires?|missing|install|needs?)\b.{0,60}\b(?:mods?|forge|fabric|neoforge)\b|\bmod (?:rejections|mismatch|list)|\bfml\b|fabric-registry-sync|has mods that/i, { title: "This world needs mods", help: "Mods are add-ons that change the game. The companion plays without any, so it can only join worlds that let in players without them." }],
  [/server_shutdown|server (?:closed|stopped)|restarting|singleplayer\.(?:disconnect|quit)|host (?:has )?(?:left|closed)/i, { title: "The world was closed", help: `When it is open again, send the companion in again. A world opened to LAN gets a new port each time.`, again: a.place?.kind === "server" }],
  [/chat_validation|out_of_order_chat|unsigned_chat|missing_public_key|expired_public_key|invalid_public_key/i, { title: "The server didn't accept how the companion's chat is signed", help: "It joins again by itself. If this keeps happening, leave the world, choose Use another account and sign in again.", again: true }],
  [/disconnect\.spam|kicked for spamming/i, { title: "The server thought the companion was talking too much", help: "It joins again by itself. Set it to say less on the Personality page.", again: true }],
  [/multiplayer\.disconnect\.(?:flying|illegal_stance|invalid_player_movement|invalid_vehicle_movement)|flying is not enabled|moved (?:too quickly|wrongly)|illegal (?:stance|characters)/i, { title: "The server's movement check sent the companion away", help: "Some servers check closely how players move. If this keeps happening, the server probably doesn't allow computer-controlled players.", again: true }],
  [/disconnect\.idling|idle for too long/i, { title: "The server removed the companion for standing still", help: "Give it something to do, or ask the server's owner to raise the idle limit. It joins again by itself.", again: true }],
  [/\b(?:anti-?bot|bots? (?:are )?(?:not allowed|detected)|verify (?:that )?you|captcha|vpn|proxy)\b/i, { title: "This server blocks computer-controlled players", help: "Many public servers do. Ask the owner for permission, or use your own world or server." }],
  [/slow_login|disconnect\.timeout|ECONNRESET|EPIPE|socketClosed|keepAlive|end of stream|disconnect\.lost|^timed out$/i, { title: "The connection was lost", help: "It tries to get back in by itself. If it keeps happening, the world or the network is too slow at the moment.", again: true }],
];

/** Turns what went wrong into what to do about it. `again` says whether trying again by itself makes sense. */
export function explain(e: Ending, a: Around): Trouble & { again: boolean } {
  const out = (s: Said) => ({ title: s.title, help: s.help, again: !!s.again });
  if (e.code) return out(byCode(e.code, e.about ?? "", a));
  if (e.kind === "crash" || e.kind === "stuck" || e.kind === "hung" || e.kind === "exit") return e.joined ? { title: "The companion stopped working for a moment", help: "It starts again by itself. If it was doing the same thing each time, ask for something else.", again: true } : { title: "The companion's program couldn't start", help: "Try again. If it happens twice, quit the app and open it again, then use Copy details to report it.", again: true };
  const text = e.reason || "";
  const net = /\b(ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|EHOSTDOWN)\b/.exec(text)?.[1];
  if (net) return { ...out(byCode(net === "ECONNREFUSED" ? "refused" : /NOTFOUND|AGAIN/.test(net) ? "no-address" : net === "ETIMEDOUT" ? "silent" : "unreachable", a.place && a.place.kind !== "realm" ? a.place.host : "that name", a)), again: e.joined || net !== "ECONNREFUSED" };
  const known = about(a).find(([m]) => m.test(text));
  if (known) return out(known[1]);
  if (e.kind === "kicked") return { title: "The server sent the companion away", help: text ? `It gave this reason: ${text.slice(0, 200)}` : "It gave no reason. Ask the owner whether computer-controlled players are allowed.", again: false };
  if (e.kind === "timeout") return { title: "The companion connected but never appeared in the world", help: "The world may still be loading, or the server first shows players a login or lobby screen that the companion can't use. Try again in a minute.", again: false };
  return { title: e.joined ? "The connection was lost" : "The world closed the connection before the companion was in", help: `${text && !/^socketClosed$/.test(text) ? `The reason given was: ${text.slice(0, 200)}. ` : ""}${e.joined ? "It tries to get back in by itself." : "Check that you can join the world yourself, then try again. Copy details gives you a report to send with a question."}`, again: e.joined };
}
