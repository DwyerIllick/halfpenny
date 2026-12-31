// The companion's understanding, memory and honesty, without a game and without asking Claude.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs"; import { createRequire } from "node:module"; import { tmpdir } from "node:os"; import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { ClaudeBridge } from "../src/claude-bridge.ts"; import { explain } from "../src/explain.ts"; import { mayRead, scrub } from "../src/web.ts"; import { parseAddress } from "../src/world.ts";
// @ts-ignore plain JavaScript
import { everyday, ruleTouches } from "../agent/src/mind/router/everyday.js";
// @ts-ignore
import { publicQuestion } from "../agent/src/mind/router/web.js";
// @ts-ignore
import { Diary, timeAsked } from "../agent/src/mind/memory/diary.js";
// @ts-ignore
import { openWorld, readJson, seedOf, writeJson } from "../agent/src/mind/memory/worlds.js";
// @ts-ignore
import { fitLesson, MemoryStore } from "../agent/src/mind/memory/store.js";
// @ts-ignore
import { chunkFor, installChatQueue, splitChat } from "../agent/src/mind/chat/split.js";
// @ts-ignore
import { counts, describeCarried, hasDied, playerDied, watchDeaths } from "../agent/src/body/self.js";
// @ts-ignore
import { AgentLoop } from "../agent/src/mind/tasks/agent_loop.js";
// @ts-ignore
import { lookUpSelf, selfShort } from "../agent/src/mind/self/notes.js";
// @ts-ignore
import * as mc from "../agent/src/utils/mcdata.js";
// @ts-ignore
import { checkParams } from "../agent/src/mind/skills/schema.js";
// @ts-ignore
import { aim } from "../agent/src/mind/skills/basics.js";
// @ts-ignore
import { executeCommand } from "../agent/src/body/commands/index.js";
const load = createRequire(path.join(import.meta.dirname, "../agent/package.json")), { EventEmitter } = createRequire(import.meta.url)("node:events");
const temp = () => realpathSync(mkdtempSync(path.join(tmpdir(), "suite-mc-mind-")));
beforeAll(() => mc.useVersion("1.21.6"));

describe("everyday requests", () => {
  const world = (more = {}) => ({ requester: "Ann", players: ["Ann", "Bob_2"], counts: { dirt: 12, oak_planks: 7, spruce_planks: 3, iron_pickaxe: 1, wooden_sword: 1, iron_sword: 1, bread: 2, iron_helmet: 1 }, hand: { name: "dirt", count: 12 }, off: null, worn: ["iron_helmet"], isItem: (n: string) => mc.getItemId(n) != null, isBlock: (n: string) => mc.getBlockId(n) != null, isMob: (n: string) => ["cow", "pig", "zombie", "skeleton"].includes(n), isFood: (n: string) => n === "bread", places: ["home"], fightPlayers: true, riding: false, status: () => "fine", health: 20, food: 18, position: { x: 1.2, y: 64, z: -3.4 }, ...more });
  const steps = (t: string, more = {}) => everyday(t, world(more))?.steps?.map((s: any) => [s.skill, s.params]);
  it("knows many ways of asking for everything, the hands included", () => {
    for (const t of ["drop me all your items", "drop me everything you have, even its dirt", "give me everything", "gimme all ur stuff", "can you hand me all of your things please?"]) expect(steps(t), t).toEqual([["give_player", { player_name: "Ann", what: "everything" }]]);
    for (const t of ["drop everything", "drop all your items on the ground", "empty your inventory"]) expect(steps(t), t).toEqual([["discard", { what: "everything" }]]);
    for (const t of ["drop whats in your hands", "drop what you're holding", "drop whatever is in your hand", "drop it"]) expect(steps(t), t).toEqual([["discard", { what: "in_hands" }]]);
  });
  it("counts, picks one of several, and leaves out what should stay", () => {
    expect(steps("give me 5 planks")).toEqual([["give_player", { player_name: "Ann", what: "listed", items: { oak_planks: 5 } }]]);
    expect(steps("give me your sword")![0]![1].items).toEqual({ iron_sword: -1 }); expect(steps("give bob_2 half your dirt")![0]![1]).toMatchObject({ player_name: "Bob_2", items: { dirt: 6 } });
    expect(steps("put everything in the chest except your pickaxe")).toEqual([["put_in_chest", { what: "everything", except: ["iron_pickaxe"] }]]);
  });
  it("fights to the death, or for a few hits, with what was asked for", () => {
    expect(steps("come kill me (just with your fist)")).toEqual([["attack", { target: { player: "Ann" }, weapon: "fist" }]]);
    expect(steps("hit me twice with your iron sword")).toEqual([["attack", { target: { player: "Ann" }, hits: 2, weapon: "iron_sword" }]]);
    expect(everyday("kill me", world({ fightPlayers: false })).impossible).toBeTruthy(); expect(steps("kill 3 cows")).toEqual([["attack", { target: { entity_type: "cow" }, num: 3 }]]);
  });
  it("takes several things in one message, and stops at once", () => { expect(steps("jump and then come here and wave")!.map((s: any) => s[0])).toEqual(["gesture", "go_to", "gesture"]); for (const t of ["stop", "stop fighting me!", "never mind", "Pls stop"]) expect(everyday(t, world()).fast, t).toBe("stop"); expect(everyday("don't move", world()).fast).toBe("stay"); });
  it("knows what \"it\" is within one message", () => {
    for (const t of ["make one more chest and hand it to me", "Make a chest and give it to Ann.", "craft a chest, then give it to me"]) { const r = steps(t); if (r) expect(r, t).toEqual([["obtain_item", { item: "chest", count: 1 }], ["give_player", expect.objectContaining({ player_name: "Ann", items: { chest: 1 } })]]); }
    expect(steps("make one more chest and hand it to Ann")).toBeTruthy(); expect(everyday("kill a cow and give it to me", world())).toBeNull();
    expect(steps("hold your iron sword and then drop it")?.[1]).toEqual(["discard", { what: "listed", items: { iron_sword: 1 } }]);
  });
  it("answers about itself from what is so", () => { expect(everyday("what do you have?", world()).answer).toContain("12 dirt"); expect(everyday("do you have any diamonds", world()).answer).toMatch(/^no/); expect(everyday("what's in your hands", world({ hand: null })).answer).toMatch(/empty/); expect(everyday("what do you have", world({ counts: {}, hand: null, worn: [] })).answer).toMatch(/nothing/); });
  it("leaves the rest to Claude", () => { for (const t of ["give me a hand", "drop dead", "i want a house", "the second one", "try", "how do you work?", "kill the lights", "give me your honest opinion", "don't drop anything", "do you have a plan", "drop the act", "give peace a chance", "stop following Bob and build a tower", ""]) expect(everyday(t, world()), t).toBeNull(); });
  it("lets Claude weigh a rule that has to do with it", () => { const rule = { text: "Never give items to Bob", about: null }; expect(ruleTouches(rule, "give me your dirt", "Ann", [{ skill: "give_player", params: {} }])).toBe(true); expect(ruleTouches({ text: "Never dig straight down", constraint: { type: "no_dig_down" } }, "drop it", "Ann")).toBe(false); expect(ruleTouches({ text: "Keep the farm lit" }, "jump", "Ann")).toBe(false); });
});

describe("what it carries", () => {
  const slot = (slot: number, name: string, count = 1) => ({ slot, name, count, type: 1 });
  const bot = (items: any[], held = 36): any => { const slots = Array(46).fill(null); for (const i of items) slots[i.slot] = i; return { inventory: { slots, items: () => slots.slice(9, 45).filter(Boolean) }, quickBarSlot: held - 36, heldItem: slots[held], currentWindow: null, game: {}, registry: { entitiesByName: {} } }; };
  it("counts the hand, the off hand and armor, and never leaves anything out", () => {
    const b = bot([slot(36, "dirt", 3), slot(45, "torch", 2), slot(5, "iron_helmet"), ...Array.from({ length: 20 }, (_, i) => slot(9 + i, `thing_${String.fromCharCode(97 + i)}`))]), text = describeCarried(b);
    expect(counts(b)).toMatchObject({ dirt: 3, torch: 2, iron_helmet: 1 }); expect(text).toMatch(/main hand: 3 dirt/); for (let i = 0; i < 20; i++) expect(text).toContain(`thing ${String.fromCharCode(97 + i)}`);
    expect(describeCarried(bot([]))).toMatch(/nothing at all/);
  });
});

describe("deaths", () => {
  it("believes only the server", () => {
    const bot: any = new EventEmitter(); bot.players = { Ann: {} }; bot.registry = { entitiesByName: {} }; watchDeaths(bot); const e: any = { username: "Ann", metadata: [] }, since = Date.now();
    expect(playerDied(bot, "Ann", since)).toBeNull(); bot.emit("entityGone", e); expect(playerDied(bot, "Ann", since)).toBeNull(); expect(hasDied(bot, e)).toBe(false);
    bot.emit("entityDead", e); expect(playerDied(bot, "ann", since)).toBeTruthy(); bot.emit("messagestr", "Ann was slain by Pip", "system", { translate: "death.attack.player", with: [{ text: "Ann" }, { text: "Pip" }] }); expect(playerDied(bot, "Ann", since).text).toMatch(/slain/);
    expect(playerDied(bot, "Ann", Date.now() + 5)).toBeNull();
  });
  it("isn't done because Claude says so", async () => {
    const said: any[] = [{ action: "finish", why: "", success: true, summary: "killed them" }, { action: "run_skill", why: "", skill: "attack", params: {} }, { action: "finish", why: "", success: true, summary: "killed them" }], verdicts = [{ done: false, missing: "they are alive" }, { done: true, say: "got them" }]; let ran = 0;
    const mind: any = { library: { index: () => "", usable: () => true }, planner: { stateText: () => "" }, extensions: {}, router: { complete: async () => ({ json: said.shift() }) } };
    const r = await new AgentLoop(mind, { bot: { entity: null }, judge: async () => verdicts.shift(), runStep: async () => { ran++; return { ok: true, told: "x" }; } }).run({ requester: "Ann", request: "kill bob" }, { step() {} });
    expect([r.ok, r.summary, ran]).toEqual([true, "got them", 1]);
  });
});

describe("actions", () => {
  it("never takes an error in a command for a result", async () => { const agent: any = { action_returned: true }; expect(await executeCommand(agent, { name: "!takeFromChest", params: { items: "nonsense" } })).toBeTruthy(); expect(agent.action_returned).toBe(false); });
  it("understands a target however it is written", () => {
    const p = { type: "object", properties: { chest: { type: "object", format: "target" } }, required: [] }, at = (chest: any) => checkParams(p, { chest }).params?.chest;
    for (const v of [{ x: 6, y: 120, z: 0 }, [6, 120, 0], { position: [6, 120, 0] }, { block_loc: [6, 120, 0] }]) expect(at(v)).toEqual({ block_loc: [6, 120, 0] });
    const bot: any = { players: { Ann: {} }, registry: { entitiesByName: { cow: {} } } }; expect([aim(bot, "ann"), aim(bot, "cow"), aim(bot, "6 120 0"), aim(bot, "me", "Ann"), aim(bot, "chest")]).toEqual([{ player: "Ann" }, { entity_type: "cow" }, { block_loc: [6, 120, 0] }, { player: "Ann" }, { block_type: "chest" }]);
  });
});

describe("memory", () => {
  const now = new Date(2026, 10, 12, 15, 0).getTime(), day = 86_400_000; // a Thursday
  it("finds the time a question is about", () => { const on = (q: string) => { const r = timeAsked(q, now); return r && [new Date(r.from).getDate(), new Date(r.to - 1).getDate()]; }; expect(on("what did we do last tuesday")).toEqual([10, 10]); expect(on("yesterday")).toEqual([11, 11]); expect(on("3 days ago")).toEqual([9, 9]); expect(on("what is a creeper")).toBeNull(); expect(on("last thursday")).toEqual([5, 5]); });
  it("looks things up by time and by words, and keeps what was written before a crash", () => {
    const file = path.join(temp(), "diary.jsonl"); let at = now - 2 * day; const d = new Diary(file, { now: () => at });
    d.add("heard", "build a bridge over the river", { who: "Ann" }); d.add("did", "built a bridge at 10 64 20"); at = now - day; d.add("heard", "get me bread", { who: "Bob" }); d.add("task", "finished get me bread"); at = now;
    writeFileSync(file, readFileSync(file, "utf8") + '{"at": 12, "te'); const again = new Diary(file, { now: () => now }); expect(again.entries).toHaveLength(4);
    expect(again.text(again.search("what did we do last tuesday?"))).toMatch(/bridge/); expect(again.text(again.search("what did we do last tuesday?"))).not.toMatch(/bread/); expect(again.text(again.search("who wanted the bridge?"))).toMatch(/Ann said/);
  });
  it("knows a world by its seed, whatever its port, and keeps worlds apart", () => {
    const dir = temp(), lan = (port: number, name = "Ann - Hills") => ({ kind: "lan", name, host: "127.0.0.1", port, known: false }), a = openWorld(dir, { seed: "aa", place: lan(5000) });
    expect(a.isNew).toBe(true); expect(openWorld(dir, { seed: "aa", place: lan(6000, "Ann - Renamed") }).id).toBe(a.id); expect(openWorld(dir, { seed: "bb", place: lan(5000) }).id).not.toBe(a.id);
    expect(openWorld(dir, { seed: "aa", place: { kind: "server", name: "s", host: "10.0.0.2", port: 25565 } }).id).toBe(a.id); const old = openWorld(dir, { seed: null, place: { kind: "server", name: "Old", host: "OLD.example", port: 1 } }); expect(openWorld(dir, { seed: null, place: { kind: "server", name: "Other", host: "old.example", port: 1 } }).id).toBe(old.id);
    expect(seedOf({ hashedSeed: [0, 0] })).toBeNull(); expect(seedOf({ worldState: { hashedSeed: [-1, 5] } })).toBe(seedOf({ hashedSeed: [-1, 5] }));
  });
  it("takes over the old memory once, with nothing lost", () => {
    const dir = temp(), old = { places: { home: { x: 1, y: 2, z: 3 } }, lessons: [{ text: "carry torches in caves", count: 1, at: "2026" }], builds: [], memories: [], players: {}, seq: 4 }; writeFileSync(path.join(dir, "memory.json"), JSON.stringify(old));
    const stranger = openWorld(dir, { seed: "ff", place: { kind: "server", name: "x", host: "x.org", port: 1, known: false } }); expect(existsSync(path.join(stranger.dir, "memory.json"))).toBe(false);
    const w = openWorld(dir, { seed: "aa", place: { kind: "lan", name: "Ann - Hills", known: true } }); expect(JSON.parse(readFileSync(path.join(w.dir, "memory.json"), "utf8"))).toEqual(old); expect(existsSync(path.join(dir, "memory.json.before-worlds"))).toBe(true);
    expect(new MemoryStore(path.join(w.dir, "memory.json")).getPlace("home")).toMatchObject({ x: 1 }); const next = openWorld(dir, { seed: "cc", place: { kind: "lan", name: "New", known: true } }); expect(existsSync(path.join(next.dir, "memory.json"))).toBe(false);
  });
  it("never writes over a file it can't read, and goes back to the copy", () => { const dir = temp(), f = path.join(dir, "m.json"); writeJson(f, { a: 1 }); writeJson(f, { a: 2 }); writeFileSync(f, "{broken"); expect(readJson(f, {})).toEqual({ a: 1 }); expect(readdirSync(dir).some((x) => x.includes("unreadable"))).toBe(true); });
  it("keeps no lesson that turns people down, names them or fits one spot", () => { for (const t of ["Decline any 'fight me' request", "Ask for clarification before dropping items", "Ann wants dirt", "Dig at 120 64 -300 for iron"]) expect(fitLesson(t, ["Ann"]), t).toBe(false); expect(fitLesson("Stone needs a wooden pickaxe or better", ["Ann"])).toBe(true); });
  it("remembers chests and unfinished work", () => { const m = new MemoryStore(path.join(temp(), "memory.json")); m.sawChest({ x: 1, y: 2, z: 3, items: { bread: 1 } }); m.sawChest({ x: 1, y: 2, z: 3, items: { diamond: 3 } }); m.sawChest({ x: 9, y: 2, z: 3, items: { dirt: 1 } }); expect(m.chestsFor("where are my diamonds?", { x: 9, y: 2, z: 3 })[0]).toMatchObject({ x: 1, items: { diamond: 3 } }); expect(m.promptFor("Ann", "diamonds")).toMatch(/3 diamond/); m.openProject({ request: "build a tower", requester: "Ann", done: "base" }); expect(m.openProjects("Ann")).toHaveLength(1); m.closeProject("Build a tower"); expect(m.openProjects()).toHaveLength(0); });
});

describe("talking", () => {
  it("splits long answers under the server's limit without breaking words or numbers", () => { const long = "Version 26.4.1 came out. ".repeat(40); for (const max of [chunkFor(772), chunkFor(47)]) { const parts = splitChat(long, { max, maxMessages: 99 }); expect(Math.max(...parts.map((p: string) => p.length))).toBeLessThanOrEqual(max); expect(parts.join(" ").replace(/\s+/g, " ")).toBe(long.trim()); } expect(chunkFor(47)).toBeLessThan(100); });
  it("says no more once it was told to stop", async () => { const bot: any = new EventEmitter(), sent: string[] = []; bot.chat = (t: string) => sent.push(t); const q = installChatQueue(bot, { gapMs: 30 }); bot.chat("one"); bot.chat("two"); bot.chat("three"); q.hush(); await new Promise((r) => setTimeout(r, 120)); expect(sent).toEqual(["one"]); });
  it("tells the truth about its settings", () => { const f = { skills: [{ name: "mine", kind: "builtin" }], permissions: { who: "allowed", fightPlayers: false }, web: false, version: "1.21.6", diary: 3 }; expect(selfShort(f)).toMatch(/fighting players is switched off/); expect(selfShort(f)).toMatch(/NOT look things up/); expect(selfShort({ ...f, web: true })).not.toMatch(/NOT look/); expect(lookUpSelf("which ai model are you using", f)).toMatch(/Haiku/); expect(lookUpSelf("is my chat private", f)).toMatch(/Privacy/); });
});

describe("searching the web", () => {
  it("lets nothing private out", () => { const q = publicQuestion("what does Ann_1 need at -120 64 300 for http://10.0.0.1/x a beacon, ask bob@x.org or 192.168.1.4:25565", ["Ann_1", "Pip"]); expect(q).toMatch(/beacon/); expect(q).not.toMatch(/Ann_1|120|300|http|10\.0|bob@|192/); expect(scrub("ask Dave about /Users/dave/x and ::1:2:3", ["Dave"])).not.toMatch(/dave|Users/i); });
  it("opens public pages only", () => { for (const u of ["http://192.168.1.1/", "http://localhost/x", "http://[::1]/", "https://router.local/", "http://10.0.0.8", "file:///etc/passwd", "http://127.0.0.1:8080", "http://nas/", "http://2130706433/", "https://1.1.1.1/"]) expect(mayRead(u), u).toBe(false); expect(mayRead("https://minecraft.wiki/w/Beacon")).toBe(true); });
  it("runs by itself with the question only, stops at a local address, and has a limit", async () => {
    let t = 1e12; const seen: any[] = []; let read = "https://minecraft.wiki/"; const b = new ClaudeBridge({ hourly: () => 0, thinking: () => "low", onUsage() {}, onChange() {}, now: () => (t += 5000), run: async function* (o: any) { seen.push(o); yield { type: "read", url: read } as any; yield { type: "done", text: "answer", durationMs: 1 } as any; } }), on = () => new AbortController().signal;
    expect(await b.search("who is Ann and what is a beacon", "1.21.6", ["Ann"], on())).toBe("answer"); expect(seen[0].web).toBe("search"); expect(seen[0].prompt).toBe("<question>\nwho is somebody and what is a beacon\n</question>"); expect(seen[0].tools).toBeUndefined();
    read = "http://192.168.1.1/admin"; await expect(b.search("beacon", "1", [], on())).rejects.toMatchObject({ kind: "failed" }); expect(seen[1].signal.aborted).toBe(true);
    await b.ask({ purpose: "chat", model: "haiku", effort: "low", limitMs: 1000, system: "", prompt: "" }, on()).catch(() => {}); expect(seen.at(-1).web).toBeFalsy(); read = "https://a.org"; let end: any; for (let i = 0; i < 25 && !end; i++) await b.search("beacon", "1", [], on()).catch((e) => { end = e; }); expect(end?.kind).toMatch(/web-limit/);
  });
});

describe("worlds somewhere else", () => {
  it("reads addresses however they are typed", () => { for (const [t, host, port] of [["192.168.1.20 25570", "192.168.1.20", 25570], ["play.example.org : 25570", "play.example.org", 25570], [" “play.example.org” ", "play.example.org", 25565], ["minecraft://play.example.org:1234/x", "play.example.org", 1234], ["10.0.0.4 port 40000", "10.0.0.4", 40000], ["fe80::1 25570", "fe80::1", 25570], ["10.0.0.4, 25566", "10.0.0.4", 25566], ["münchen.example", "xn--mnchen-3ya.example", 25565]] as const) expect(parseAddress(t), t).toEqual({ host, port }); for (const bad of ["", "a b c", "host:99999", "hello world"]) expect(() => parseAddress(bad), bad).toThrow(); });
  it("comes back after a full server or an idle kick, and explains a password server", () => { const say = (reason: string) => explain({ kind: "kicked", reason, joined: true }, { place: { kind: "server", name: "s", host: "s.org", port: 1 }, account: "offline", name: "Pip", newest: "26.1" }); expect(say("multiplayer.disconnect.server_full").again).toBe(true); expect(say("multiplayer.disconnect.idling").again).toBe(true); expect(say("Login timeout, please /login").title).toMatch(/password/); });
});
