import { app, nativeImage } from "electron";
import { mkdirSync, realpathSync } from "node:fs";
import { homedir, release, userInfo } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { asksAboutApp, goodText, JsonFile, openLink, startApp, type Host } from "@suite/desktop";
import { ABOUT } from "./about.ts";
import { MinecraftAccount } from "./account.ts";
import { ClaudeBridge } from "./claude-bridge.ts";
import { Companion } from "./companion.ts";
import { explain, type Ending } from "./explain.ts";
import { findHere } from "./find.ts";
import { LanListener } from "./lan.ts";
import { TranslatorParts, type Running } from "./newer.ts";
import { SkillFolder } from "./skills.ts";
import type { LogEntry, Permissions, Personality, Place, Settings, Status } from "./types.ts";
import { isPrivate, lookUp, parseAddress, Problem, TRANSLATES, versions } from "./world.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
/** The companion's program: beside the app when packaged, in this folder while developing. */
const AGENT = app.isPackaged ? path.join(process.resourcesPath, "agent") : path.join(here, "../agent");
const RETRIES = [4, 12, 30, 60, 120, 300, 300, 600, 600], LOOKOUT = 60 * 60_000, CALM_AFTER = 5 * 60_000;

let host: Host<Settings, never>, account: MinecraftAccount, claude: ClaudeBridge, lan: LanListener, skills: SkillFolder;
let translator: TranslatorParts, translating: Running | null = null, joinProblem: Problem | null = null;
let companion: Companion | null = null, turn = 0, tries = 0, awakeSince = 0, retry: NodeJS.Timeout | null = null;
let status: Status = { phase: "asleep", place: null, name: "", version: "", since: Date.now(), trouble: null, retryAt: null };
/** A world on the network that was closed: when it is opened again, with another port, the companion goes back in. */
let lookout: { place: Exclude<Place, { kind: "realm" }>; until: number } | null = null;
/** Answers a server also gives while it is starting up again. */
const COMING_BACK = ["refused", "not-minecraft", "realm-closed", "no-address"];
let output: readonly string[] = [], lastProblem = "", describe = () => "";
let log: LogEntry[] = [], state: object | null = null, asking = new Map<number, AbortController>();

// ---------- settings ----------
const PLAYER = /^[\w.*+-]{1,24}$/;
const oneOf = <T extends string>(x: unknown, list: readonly T[], other: T): T => (list.includes(x as T) ? (x as T) : other);
const line = (x: unknown, max: number) => goodText(x, max).replace(/[\p{Cc}]+/gu, " ").trim();

function goodPersonality(p: any, now: Personality): Personality {
  const owner = line(p?.owner, 24);
  return { name: line(p?.name, 24) || now.name, voice: oneOf(p?.voice, ["friendly", "calm", "cheerful", "dry", "formal"] as const, now.voice), chatter: oneOf(p?.chatter, ["quiet", "normal", "chatty"] as const, now.chatter), care: oneOf(p?.care, ["careful", "normal", "bold"] as const, now.care), likes: line(p?.likes, 300), notes: goodText(p?.notes, 1500), owner: PLAYER.test(owner) ? owner : "" };
}
function goodPermissions(p: any, now: Permissions): Permissions {
  const names = (x: unknown, was: string[]) => {
    if (!Array.isArray(x)) return was;
    const seen = new Map<string, string>();
    for (const n of x.slice(0, 500).map((v) => line(v, 24).replace(/^@/, ""))) if (PLAYER.test(n) && !seen.has(n.toLowerCase())) seen.set(n.toLowerCase(), n);
    return [...seen.values()];
  };
  return { who: oneOf(p?.who, ["anyone", "blocked", "allowed"] as const, now.who), blocked: names(p?.blocked, now.blocked), allowed: names(p?.allowed, now.allowed), fightPlayers: typeof p?.fightPlayers === "boolean" ? p.fightPlayers : now.fightPlayers };
}
function goodPlace(p: any): Place {
  if (p?.kind === "realm") { if (!/^\d{1,20}$/.test(String(p.realm))) throw new Error("Pick a Realm from the list."); return { kind: "realm", realm: String(p.realm), name: line(p.name, 80) || "A Realm" }; }
  const at = parseAddress(goodText(p?.host, 260), p?.port ? Number(p.port) : undefined);
  return { kind: p?.kind === "lan" ? "lan" : "server", ...at, name: line(p?.name, 80) || (at.port === 25565 ? at.host : `${at.host}, port ${at.port}`) };
}

// ---------- status and activity ----------
function show(patch: Partial<Status>) { status = { ...status, ...patch }; host.send("status", status); }
function note(e: LogEntry) { log.push(e); if (log.length > 500) log = log.slice(-400); host.send("log", e); }

// ---------- waking and sleeping ----------
async function wake(place: Place): Promise<void> {
  const mine = await sleep({ keep: true });
  tries = 0;
  show({ place });
  await enter(place, mine);
}

/** What has to be right before the companion can join. The same steps serve "Check connection". */
async function prepare(place: Place, tell: (step: string) => void, stale: () => boolean, done: (text: string) => void = () => {}) {
  const s = host.settings(), ms = s.account === "microsoft", o = { version: s.gameVersion === "auto" ? undefined : s.gameVersion, translator: !translator.offered ? undefined : translator.installed ? "ready" as const : "missing" as const, done: (_: unknown, text: string) => done(text) };
  if (place.kind === "realm" && !ms) throw new Problem("realm-needs-account");
  if (ms && !account.who()) throw new Problem("needs-account");
  const signIn = async () => { tell("Signing in to Minecraft"); const me = await account.signIn(); done(`The companion is signed in as ${me.account.name}.`); return me; };
  // The world comes first, so a wrong port is noticed before anything is asked of Microsoft.
  let signedIn = place.kind === "realm" ? await signIn() : null;
  if (stale()) return { signedIn, world: null };
  tell(place.kind === "realm" ? "Waiting for the Realm to open" : "Looking for the world");
  const world = await lookUp(AGENT, place.kind === "realm" ? await account.realmAddress(place.realm) : { host: place.host, port: place.port }, o);
  if (stale()) return { signedIn, world: null };
  if (ms) signedIn ??= await signIn();
  const me = signedIn?.account.name.toLowerCase();
  if (me && (world.names.some((n) => n.toLowerCase() === me) || (place.kind === "lan" && world.motd.toLowerCase().startsWith(`${me} - `)))) throw new Problem("same-account", signedIn!.account.name);
  return { signedIn, world };
}
const asEnding = (e: unknown): Ending => e instanceof Problem ? { kind: "error", code: e.code, about: e.about, reason: e.message, joined: false } : { kind: "error", reason: (e as NodeJS.ErrnoException).code ? `${(e as NodeJS.ErrnoException).code} ${(e as Error).message}` : (e as Error).message, joined: false };
const newest = () => versions(AGENT).at(-1)!;
function explained(e: Ending, place: Place) {
  const s = host.settings(), who = s.account === "microsoft" ? account.who()?.name : s.offlineName;
  lastProblem = `${e.kind}${e.code ? ` ${e.code}` : ""}: ${e.reason}`;
  return explain(e, { place, account: s.account, name: who ?? "The companion", newest: newest(), ...(translator.offered && (translator.installed || e.code === "needs-translator") ? { reach: TRANSLATES.name } : {}) });
}
/** Goes through every step short of joining, and says how far it got. */
async function check(place: Place) {
  const steps: { ok: boolean; text: string }[] = [], s = host.settings();
  try {
    const { world } = await prepare(place, () => {}, () => false, (text) => steps.push({ ok: true, text }));
    const lan = place.kind === "lan" || (place.kind === "server" && isPrivate(place.host));
    if (s.account === "offline") steps.push({ ok: false, text: `The companion would join as ${s.offlineName}, without a Microsoft account. ${lan ? "A world opened from the normal game won't let it in, so sign it in with a Microsoft account." : "That works only if the server allows it. Most servers need a Microsoft account."}` });
    return { steps, trouble: null, version: world?.version ?? "" };
  } catch (e) { const t = explained(asEnding(e), place); return { steps, trouble: { title: t.title, help: t.help }, version: "" }; }
}
/** For a question to somebody who can help. Leaves out names, accounts and public addresses. */
function report() {
  const s = host.settings(), p = status.place, hide = [account.who()?.name, account.who()?.id, userInfo().username, p && p.kind !== "realm" && !isPrivate(p.host) ? p.host : ""].filter((x): x is string => !!x && x.length > 2);
  const lines = [`Halfpenny Companion ${app.getVersion()}, ${process.platform === "win32" ? "Windows" : "macOS kernel"} ${release()}, ${process.arch}`, `Joining: ${p ? (p.kind === "realm" ? "a Realm" : `${p.kind}, ${p.host}, port ${p.port}`) : "nothing yet"}`, `Account: ${s.account}${s.account === "microsoft" ? (account.who() ? ", signed in" : ", not signed in") : ""}`, `Minecraft version: ${s.gameVersion}, up to ${newest()}${translator.installed ? `, translator installed${translating ? " and running" : ""}` : ""}`, `State: ${status.phase}${status.trouble ? `, ${status.trouble.title}` : ""}`, `Technical reason: ${lastProblem || "none"}`, "", "Last lines from the companion:", ...output.slice(-40), ...(translating ? ["", "Last lines from the translator:", ...translating.output.slice(-20)] : [])];
  let text = lines.join("\n").split(homedir()).join("(home)");
  for (const h of hide) text = text.split(h).join("(left out)");
  return text.replace(/ey[\w-]{10,}\.[\w.-]+/g, "(left out)");
}

/** One try at getting into a world. `mine` goes stale when the user does something else meanwhile. */
async function enter(place: Place, mine: number): Promise<void> {
  const stale = () => mine !== turn;
  joinProblem = null; lastProblem = ""; translating?.stop(); translating = null;
  show({ phase: "waking", place, trouble: null, retryAt: null, since: Date.now(), name: "", version: "", step: "Looking for the world" });
  const s = host.settings();
  try {
    const { signedIn, world } = await prepare(place, (step) => { if (!stale()) show({ step }); }, stale);
    if (stale() || !world) return;
    let to = { host: world.host, port: world.port };
    if (world.translate) {
      show({ step: "Starting the translator" }); const way = await translator.start(to);
      if (stale()) { way.stop(); return; }
      translating = way; to = { host: "127.0.0.1", port: way.port };
    }
    show({ step: `Joining on version ${world.version}` });
    // Its limits go by the folder's real name, not by a shortcut to it.
    mkdirSync(host.data("companion"), { recursive: true }); const folder = realpathSync.native(host.data("companion"));
    const made = await Companion.start({
      program: process.execPath, agent: AGENT, data: folder, host: to.host, port: to.port,
      settings: { handover: world.translate, username: signedIn?.account.name ?? s.offlineName, account: signedIn ? { ...signedIn.account, profileKeys: signedIn.keys } : null, minecraft_version: world.version, dataDir: folder, skillsDir: path.join(folder, "skills"), view: s.view, personality: s.personality, permissions: s.permissions, webSearch: s.webSearch,
        // which world this is, for what it remembers. "known" says whether it has been there before
        place: { ...place, known: !s.recent.length || s.recent.some((r) => r.kind === place.kind && (r.name === place.name || (r.kind !== "realm" && place.kind === "server" && r.host === place.host))) } },
      onMessage: (m) => { if (!stale()) heard(m); },
      onEnd: (e) => { if (!stale()) ended(joinProblem && !e.joined ? asEnding(joinProblem) : e, place); },
    });
    if (stale()) { made.kill(); return; }
    companion = made; output = made.output;
  } catch (e) {
    if (!stale()) ended(asEnding(e), place);
  }
}

function ended(e: Ending, place: Place) {
  companion = null; state = null; translating?.stop(); translating = null;
  for (const a of asking.values()) a.abort();
  asking.clear();
  host.send("state", null); host.send("frame", null);
  if (e.kind === "left") { show({ phase: "asleep", since: Date.now(), trouble: null, retryAt: null }); return; }
  const why = explained(e, place), trouble = { title: why.title, help: why.help, ...(e.code === "needs-translator" ? { fix: "translator" as const } : {}) };
  note({ at: Date.now(), kind: "problem", text: `${trouble.title}. ${trouble.help}` });
  if (awakeSince && Date.now() - awakeSince > CALM_AFTER) tries = 0;
  const wasIn = e.joined || tries > 0;
  awakeSince = 0;
  const closed = /world was closed/i.test(why.title), again = why.again || (place.kind !== "lan" && (closed || COMING_BACK.includes(e.code ?? "")));
  // A world opened to the network comes back with another port, so it is looked for as well. That includes one that was
  // entered by its address, on somebody else's computer.
  if (wasIn && (place.kind === "lan" || (place.kind === "server" && isPrivate(place.host))) && (e.kind !== "kicked" || closed)) {
    const mine = turn, look = lookout = { place, until: Date.now() + LOOKOUT };
    // It may be open again already, and then nothing changes any more. By now the old announcement is forgotten.
    setTimeout(() => { if (mine === turn && lookout === look && tries < RETRIES.length) worldsChanged(lan.list()); }, 9000);
    if (place.kind === "lan" && (!why.again || tries >= RETRIES.length)) { show({ phase: "waiting", trouble: { title: "The world was closed", help: "The companion goes back in by itself when you open it to your network again." }, retryAt: null, since: Date.now() }); retry = setTimeout(() => { if (mine === turn) { lookout = null; show({ phase: "asleep", trouble, retryAt: null }); } }, LOOKOUT); return; }
  }
  if (again && wasIn && tries < RETRIES.length) {
    const wait = RETRIES[tries++]! * 1000, mine = turn;
    show({ phase: "waiting", trouble, retryAt: Date.now() + wait, since: Date.now() });
    retry = setTimeout(() => { if (mine === turn) void enter(place, mine); }, wait);
  } else { lookout = null; show({ phase: "asleep", trouble, retryAt: null, since: Date.now() }); }
}

/** Takes the companion out of the world. Returns the number of the new turn. */
async function sleep({ keep = false } = {}): Promise<number> {
  const mine = ++turn, was = companion;
  if (retry) clearTimeout(retry);
  retry = null; lookout = null; companion = null; state = null; awakeSince = 0;
  for (const a of asking.values()) a.abort();
  asking.clear();
  if (!keep) { account.cancel(); show({ phase: "asleep", trouble: null, retryAt: null, since: Date.now() }); }
  host.send("state", null); host.send("frame", null);
  const way = translating; translating = null;
  await was?.leave(); way?.stop();
  return mine;
}

/** The worlds on the network changed: is the one it was in back? */
function worldsChanged(worlds: ReturnType<LanListener["list"]>) {
  if (!lookout || companion || status.phase !== "waiting") return;
  if (lookout.until < Date.now()) { lookout = null; return; }
  const was = lookout.place, there = worlds.filter((w) => w.host === was.host || (w.here && /^(?:localhost$|127\.|::1$)/.test(was.host)));
  const back = was.kind === "lan" ? there.find((w) => w.name === was.name) ?? worlds.find((w) => w.name === was.name && w.name !== "A world on this network") : there.length === 1 ? there[0] : undefined;
  // counts as a try, so a world that is still loading gets another one
  if (back) { const mine = turn; lookout = null; tries++; if (retry) clearTimeout(retry); retry = setTimeout(() => { if (mine === turn) void enter({ ...was, host: back.host, port: back.port }, mine); }, 1500); }
}

// ---------- what the companion's process says ----------
function heard(m: any) {
  switch (m?.type) {
    case "joined":
      awakeSince = Date.now(); claude.newSession();
      show({ phase: "awake", name: line(m.name, 24), version: line(m.version, 20), trouble: null, since: Date.now() });
      if (status.place) {
        const p = status.place, same = (x: Place) => (x.kind === "realm" ? p.kind === "realm" && x.realm === p.realm : p.kind !== "realm" && x.host === p.host && x.port === p.port);
        host.saveSettings({ recent: [p, ...host.settings().recent.filter((x) => !same(x))].slice(0, 6) });
      }
      return;
    case "state": if (m.state && typeof m.state === "object") host.send("state", (state = m.state)); return;
    case "log": { const e = m.entry; if (typeof e?.text === "string") note({ at: Date.now(), kind: oneOf(e.kind, ["heard", "said", "did", "thought", "refused", "problem"] as const, "did"), text: e.text.slice(0, 600), ...(e.who ? { who: line(e.who, 40) } : {}), ...(e.whisper ? { whisper: true } : {}), ...(e.ignored ? { ignored: true } : {}) }); return; }
    case "skills-changed": host.send("skills", skills.list()); return;
    case "frame": {
      if (!host.window() || !(m.pixels instanceof Uint8Array) || !(m.width > 0 && m.width <= 1920 && m.height > 0 && m.height <= 1200) || m.pixels.length !== m.width * m.height * 4) return;
      const image = nativeImage.createFromBitmap(Buffer.from(m.pixels.buffer, m.pixels.byteOffset, m.pixels.length), { width: m.width, height: m.height });
      host.send("frame", `data:image/jpeg;base64,${image.toJPEG(78).toString("base64")}`);
      return;
    }
    case "claude": return void answer(m, async (signal) => ({ text: await claude.ask({ purpose: line(m.purpose, 20), model: String(m.model), effort: String(m.effort), limitMs: Number(m.limitMs) || 60_000, system: String(m.system ?? "").slice(0, 60_000), prompt: String(m.prompt ?? "").slice(0, 200_000), plain: !["chat", "answer"].includes(m.purpose) }, signal) }));
    // only while getting in: once it is in a world there is nothing more to join
    case "join": return void answer(m, async () => { if (status.phase !== "waking") throw new Error("Not now."); await account.join(String(m.hash)).catch((e) => { if (e instanceof Problem) joinProblem = e; throw e; }); });
    case "search": return void answer(m, async (signal) => {
      if (!host.settings().webSearch) throw { kind: "web-off", message: "Searching the web is switched off in Settings." };
      const s = host.settings(), question = line(m.question, 300), p = status.place, hide = [status.name, s.offlineName, s.personality.owner, s.personality.name, account.who()?.name, userInfo().username, p?.name, p && p.kind !== "realm" ? p.host : ""].filter((x): x is string => !!x);
      note({ at: Date.now(), kind: "did", text: `Searched the web: ${question}` });
      return { text: (await claude.search(question, line(m.version, 10), hide, signal)).slice(0, 4000) };
    });
    case "cancel": asking.get(m.id)?.abort(); return;
  }
}
async function answer(m: any, f: (signal: AbortSignal) => Promise<unknown>) {
  const to = companion, stop = new AbortController();
  if (!Number.isInteger(m.id)) return;
  asking.set(m.id, stop);
  try { const value = await f(stop.signal); to?.send({ type: "answer", id: m.id, ok: true, value }); }
  catch (e: any) { to?.send({ type: "answer", id: m.id, ok: false, error: { kind: e?.kind ?? "failed", message: String(e?.message ?? e), until: e?.until } }); }
  finally { if (asking.get(m.id) === stop) asking.delete(m.id); }
}

// ---------- calls from the interface ----------
const LASTING = /\b(?:from now on|going forward|in (?:the |your )?future|always|never|stop (?:saying|using|calling|talking))\b/i, MANNER = /\b(?:talk|speak|say|saying|answer|respond|reply|replies|chat|word|words|jargon|messages?|language|tone|polite|formal|call(?:ing)? me|short(?:er)?|long(?:er)?)\b/i;
/** A problem as one sentence, for places that show only a line. */
const said = (e: unknown) => { if (!(e instanceof Problem)) return e; const t = explained(asEnding(e), status.place ?? { kind: "server", name: "", host: "", port: 0 }); return new Error(`${t.title}. ${t.help}`); };
async function aboutApp(q: string) {
  note({ at: Date.now(), kind: "heard", who: "You, about the app", text: q }); let text = "";
  for await (const e of host.claude(q)({ system: "You answer questions about a Minecraft companion app for the person who runs it. Write two to five complete, natural sentences in plain words, without markdown.", prompt: `<question>\n${q}\n</question>`, model: "sonnet", effort: "low", timeoutMs: 60_000 })) { if (e.type === "usage") host.noteUsage(e.usage); if (e.type === "done") text = e.text; if (e.type === "error") throw new Error(e.message); }
  note({ at: Date.now(), kind: "app", text: text.trim() });
}
let pushing: NodeJS.Timeout | null = null;
/** Tells the running companion about changed settings, once they are written. */
function push() {
  if (pushing) clearTimeout(pushing);
  pushing = setTimeout(() => { const s = host.settings(); companion?.send({ type: "update", personality: s.personality, permissions: s.permissions, view: s.view, webSearch: s.webSearch }); host.send("claude-use", claude.use()); }, 0);
}

function wire() {
  const { handle } = host;
  handle("now", () => ({ status, log: log.slice(-200), state, use: claude.use(), translator: translator.status(), newest: newest(), versions: [...versions(AGENT)].reverse(), worlds: lan.list(), lanProblem: lan.problem, account: account.who() }));
  handle("wake", (p) => { void wake(goodPlace(p)); });
  handle("sleep", async () => { await sleep(); });
  handle("tell", async (t) => {
    const text = line(t, 256); if (!text) throw new Error("Type something first.");
    // Only this box, on the owner's own screen, can change preferences. Players in the game can't.
    if (asksAboutApp(text)) return aboutApp(text);
    const lasting = LASTING.test(text) && MANNER.test(text); if (lasting) void host.remember(text);
    if (!companion || status.phase !== "awake") { if (lasting) return; throw new Error("The companion isn't in a world, so it can't do that yet. While it sleeps, you can ask how this app works or say how it should talk from now on."); }
    companion.send({ type: "say", text });
  });
  handle("stop-task", () => companion?.send({ type: "stop" }));
  handle("forget", () => { if (!companion || status.phase !== "awake") throw new Error("Wake the companion first."); companion.send({ type: "forget" }); });
  handle("sign-in", async () => { try { await account.signIn(); } catch (e) { throw said(e); } const s = host.settings(); if (s.account !== "microsoft") host.saveSettings({ account: "microsoft" }); return account.who(); });
  handle("cancel-sign-in", () => account.cancel());
  handle("sign-out", async () => { if (companion && host.settings().account === "microsoft") await sleep(); account.signOut(); });
  handle("open-page", (which) => { if (which === "sign-in") void openLink("https://www.microsoft.com/link"); else if (which === "eula") void openLink("https://www.minecraft.net/en-us/usage-guidelines"); });
  handle("realms", async () => { try { const [realms, invitations] = await Promise.all([account.realms(), account.invitations()]); return { realms, invitations }; } catch (e) { throw said(e); } });
  handle("accept-invitation", async (id) => { try { await account.acceptInvitation(id); } catch (e) { throw said(e); } });
  handle("get-translator", async () => { await translator.get(); });
  handle("stop-translator", () => translator.pause());
  handle("remove-translator", async () => { if (translating) await sleep(); translator.remove(); });
  handle("find-here", () => findHere(AGENT));
  handle("check", (p) => check(goodPlace(p)));
  handle("report", report);
  handle("skills", () => skills.list());
  handle("skill", (name) => skills.read(name));
  handle("turn-skill", (name, on) => { skills.turn(name, on === true); companion?.send({ type: "skills" }); host.send("skills", skills.list()); });
  handle("delete-skill", (name) => { skills.remove(name); companion?.send({ type: "skills" }); host.send("skills", skills.list()); });
  handle("resume-claude", () => claude.resume());
}

startApp<Settings, never>({
  dir: here, background: "#2b3a29", keepRunning: true, window: { title: "Halfpenny Companion" },
  // The setup is small. The window grows once the companion is in a world.
  small: { width: 700, height: 620, first: () => status.phase === "asleep" || status.phase === "waking" },
  defaults: () => ({
    thinking: "medium", gameVersion: "auto", account: "microsoft", offlineName: "Pip", view: true, webSearch: true, hourly: 200, recent: [],
    personality: { name: "Pip", voice: "friendly", chatter: "normal", care: "normal", likes: "", notes: "", owner: "" },
    // anyone may tell it what to do and it fights players when asked, until the user decides otherwise
    permissions: { who: "anyone", blocked: [], allowed: [], fightPlayers: true },
  }),
  personal: { about: ABOUT, instructions: () => [{ title: "Replies in the game's chat", when: "Used when the companion answers somebody. What it sees, carries, remembers and is doing at that moment is added below this each time.", system: describe() || "Shown once the app has finished starting.", chat: false }] },
  acceptSettings(now, s) {
    if (s.gameVersion === "auto" || versions(AGENT).includes(s.gameVersion!)) now.gameVersion = s.gameVersion!;
    now.account = oneOf(s.account, ["offline", "microsoft"] as const, now.account);
    if (typeof s.offlineName === "string") { if (!/^\w{3,16}$/.test(s.offlineName)) throw new Error("A player name has 3 to 16 letters, numbers or underscores."); now.offlineName = s.offlineName; }
    if (typeof s.view === "boolean") now.view = s.view;
    if (typeof s.webSearch === "boolean") now.webSearch = s.webSearch;
    if (Number.isFinite(s.hourly)) now.hourly = Number(s.hourly) === 0 ? 0 : Math.min(1000, Math.max(5, Math.round(s.hourly!)));
    if (s.personality) now.personality = goodPersonality(s.personality, now.personality);
    if (s.permissions) now.permissions = goodPermissions(s.permissions, now.permissions);
    if (Array.isArray(s.recent)) now.recent = s.recent.slice(0, 6).map(goodPlace);
    push();
  },
  setup(h) {
    host = h;
    const counted = new JsonFile<{ date: string; count: number }>(h.data("claude-count.json"), () => ({ date: "", count: 0 }));
    claude = new ClaudeBridge({ hourly: () => h.settings().hourly, thinking: () => h.settings().thinking, run: (o) => h.claude()(o), onUsage: h.noteUsage, onChange: (use) => { counted.write(claude.today()); h.send("claude-use", use); } }, counted.read());
    account = new MinecraftAccount({ data: h.data, agent: AGENT, onSignIn: (s) => h.send("sign-in", s) });
    skills = new SkillFolder(h.data("companion", "skills")); skills.include(path.join(AGENT, "starter-skills"));
    translator = new TranslatorParts(h.data("translator"), (t) => h.send("translator", t));
    lan = new LanListener((w) => { h.send("worlds", w); worldsChanged(w); }); lan.start();
    void import(pathToFileURL(path.join(AGENT, "src/mind/chat/personality.js")).href).then((m) => { describe = () => m.personalityText(h.settings().personality, h.settings().permissions); }, console.error);
    wire();
  },
  closed() { /* it goes on playing, and the window can be opened again from the Dock */ },
});

// Quitting waits for the companion to say goodbye to the server, and ends it either way.
let leaving = false;
app.on("before-quit", (e) => {
  if (leaving || !companion) return;
  e.preventDefault(); leaving = true;
  void sleep().finally(() => app.quit());
});
app.on("will-quit", () => { translating?.stop(); translator?.pause(); companion?.kill(); lan?.stop(); });
process.on("exit", () => { companion?.kill(); translating?.stop(); });
for (const s of ["SIGTERM", "SIGINT", "SIGHUP"] as const) process.on(s, () => app.quit());
