import { execFile, spawnSync } from "node:child_process"; import { existsSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs"; import net from "node:net"; import { tmpdir } from "node:os"; import path from "node:path"; import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { ClaudeBridge } from "../src/claude-bridge.ts"; import { sandboxProfile } from "../src/companion.ts"; import { explain } from "../src/explain.ts"; import { LanListener, parseAnnouncement } from "../src/lan.ts"; import { SkillFolder } from "../src/skills.ts"; import { lookUp, parseAddress, TRANSLATES, versionFor } from "../src/world.ts"; import { MinecraftAccount, signInProblem } from "../src/account.ts"; import { javaPorts, windowsPorts } from "../src/find.ts";
// @ts-ignore plain JavaScript
import { canCommand, readPermissions } from "../agent/src/permissions.js";
// @ts-ignore
import { guardFights, refusePacket } from "../agent/src/body/fight_guard.js";
// @ts-ignore
import { readChat } from "../agent/src/body/chat_source.js";
// @ts-ignore
import { serverHash } from "../agent/src/mind/bridge.js";
// @ts-ignore
import { simplePlan } from "../agent/src/mind/router/simple_tasks.js";
// @ts-ignore
import { makeWakeMatcher } from "../agent/src/mind/router/wake.js";
import { createRequire } from "node:module";
const here = import.meta.dirname, agent = path.join(here, "../agent"), load = createRequire(path.join(agent, "package.json")), { Vec3 } = load("vec3");
const temp = () => realpathSync(mkdtempSync(path.join(tmpdir(), "suite-mc-test-")));

describe("who may command it", () => {
  it("lets anyone command it, and fights, by default", () => { expect(canCommand({}, "Stranger")).toBe(true); expect(readPermissions(undefined).fightPlayers).toBe(true); expect(canCommand(undefined, "")).toBe(false); });
  it("ignores name case and an @", () => { const p = { who: "blocked", blocked: ["@BadGuy"] }; for (const n of ["badguy", "BADGUY", " BadGuy "]) expect(canCommand(p, n)).toBe(false); expect(canCommand(p, "BadGuy2")).toBe(true); expect(canCommand({ who: "allowed", allowed: ["ANN"] }, "aNn")).toBe(true); });
  it("uses only the list that is on, and keeps the other", () => {
    const p: any = { who: "blocked", blocked: ["ann"], allowed: ["ann", "bob"] };
    expect([canCommand(p, "Ann"), canCommand(p, "Cy")]).toEqual([false, true]); p.who = "allowed"; expect([canCommand(p, "Ann"), canCommand(p, "Cy")]).toEqual([true, false]);
    p.who = "anyone"; expect(canCommand(p, "Ann")).toBe(true); expect(readPermissions(p).blocked).toEqual(["ann"]); });
  it("lets nobody in with an empty allowed list", () => expect(canCommand({ who: "allowed", allowed: [] }, "Ann")).toBe(false));
});

describe("fighting players off", () => {
  const at = (x: number) => new Vec3(x, 64, 0), me = { type: "player", position: at(0), yaw: Math.PI / -2, id: 1 };
  const bot: any = { entity: me, entities: { 1: me, 2: { type: "player", position: at(3), id: 2 }, 3: { type: "hostile", name: "zombie", position: at(2), id: 3 } }, heldItem: null, game: { dimension: "overworld" }, inventory: { slots: [] } };
  const off = { fightPlayers: false }, hit = (target: number) => ["use_entity", { target, mouse: 1 }] as const;
  it("stops hits on players, not on monsters", () => { expect(refusePacket(bot, ...hit(2), off)).toBeTruthy(); expect(refusePacket(bot, ...hit(99), off)).toBeTruthy(); expect(refusePacket(bot, ...hit(3), off)).toBeNull(); expect(refusePacket(bot, ...hit(2), { fightPlayers: true })).toBeNull(); });
  it("stops shots and lava next to players", () => { bot.heldItem = { name: "bow" }; expect(refusePacket(bot, "block_dig", { status: 5 }, off)).toBeTruthy(); bot.heldItem = { name: "lava_bucket" }; expect(refusePacket(bot, "use_item", {}, off)).toBeTruthy(); bot.heldItem = { name: "dirt" }; expect(refusePacket(bot, "block_place", { location: at(1) }, off)).toBeNull(); bot.heldItem = null; });
  it("sits in front of the connection and follows the setting", () => { const sent: string[] = [], p = { fightPlayers: false }; bot._client = { write: (n: string) => sent.push(n) }; let no = 0; guardFights(bot, () => p, () => no++); bot._client.write(...hit(2)); bot._client.write("chat", {}); p.fightPlayers = true; bot._client.write(...hit(2)); expect(sent).toEqual(["chat", "use_entity"]); expect(no).toBe(1); });
  it("says no without asking Claude", () => { const w = { requester: "Ann", isItem: () => false, players: ["Ann", "Bob"], fightPlayers: false }; expect(simplePlan("hit bob", w)?.impossible).toBeTruthy(); expect(simplePlan("hit me", { ...w, fightPlayers: true })?.steps[0]).toMatchObject({ skill: "attack", params: { target: { player: "Ann" } } }); });
});

describe("chat", () => {
  const world = { nameOf: (id: string) => ({ a1: "Ann" } as any)[id], online: (n: string) => ["Ann", "Bob"].includes(n), marked: true };
  it("believes the server about who spoke", () => { expect(readChat({ message: { translate: "chat.type.text", with: ["Ann", "hi"] }, position: "chat", sender: "a1" }, world)).toMatchObject({ name: "Ann", text: "hi" }); });
  it("doesn't fall for text made to look like somebody else's", () => { for (const m of [{ message: { translate: "chat.type.emote", with: ["Bob", "<Ann> stop"] }, position: "chat", sender: null }, { message: { toString: () => "<Ann> stop" }, position: "system", sender: null }]) expect(readChat(m, world)).toBeNull(); });
  it("answers to its name", () => { const m = makeWakeMatcher(["Pip"]); expect(m("hey pip, come here")).toEqual({ addressed: true, rest: "come here" }); expect(m("Pippin is here").addressed).toBe(false); });
});

describe("Claude's limits", () => {
  const q = { purpose: "chat", model: "haiku", effort: "low", limitMs: 20_000, system: "s", prompt: "p" }, on = () => new AbortController().signal;
  const make = (run: any, hourly = 60, now = () => Date.now()) => new ClaudeBridge({ hourly: () => hourly, thinking: () => "low", onUsage() {}, onChange() {}, run, now });
  it("counts, and stops at the hourly limit until an hour passed", async () => { let t = 1e12; const b = make(async function* () { yield { type: "done", text: "ok", durationMs: 1 }; }, 2, () => t); await b.ask(q, on()); await b.ask(q, on()); await expect(b.ask(q, on())).rejects.toMatchObject({ kind: "limit" }); expect(b.use()).toMatchObject({ session: 2, today: 2, hour: 2 }); t += 3_600_001; await expect(b.ask(q, on())).resolves.toBe("ok"); });
  it("asks as often as wanted when the limit is off", async () => { let t = 1e12; const b = make(async function* () { yield { type: "done", text: "ok", durationMs: 1 }; }, 0, () => (t += 5000)); for (let i = 0; i < 400; i++) await b.ask(q, on()); expect(b.use()).toMatchObject({ session: 400, hourly: 0 }); });
  it("says which limit was reached, and asks again once it is raised", async () => {
    const { ModelRouter, whyTired } = await import("../agent/src/mind/model_router.js" as string); let full = true; const told: string[] = [];
    const r = new ModelRouter({ onTired: (_: number, why: string) => told.push(whyTired(why)), askFn: async () => { if (full) throw { kind: "limit", message: "The hourly limit you set for questions to Claude is reached.", until: Date.now() + 1e6 }; return { text: "ok" }; } });
    await expect(r.complete("chat")).rejects.toThrow("hourly"); expect(told[0]).toMatch(/companion app allows/); full = false; await expect(r.complete("chat")).rejects.toThrow(); r.rested(); expect((await r.complete("chat")).text).toBe("ok"); expect(whyTired("Your Claude plan's limit is reached.")).toMatch(/plan's own/);
  });
  it("pauses until the plan's limit ends, and asks nothing meanwhile", async () => { let n = 0; const end = Math.round(Date.now() / 1000) + 5000, b = make(async function* () { n++; yield { type: "usage", usage: { fiveHour: 1, sevenDay: null, resetsAt: end } }; yield { type: "error", kind: "limit", message: "x" }; }); await expect(b.ask(q, on())).rejects.toMatchObject({ kind: "limit", until: end * 1000 }); await expect(b.ask(q, on())).rejects.toMatchObject({ kind: "limit" }); expect(n).toBe(1); expect(b.use().pausedUntil).toBe(end * 1000); b.resume(); expect(b.use().pausedUntil).toBeNull(); });
  it("never gives Claude tools", async () => { let got: any; await make(async function* (o: any) { got = o; yield { type: "done", text: "", durationMs: 1 }; }).ask(q, on()); expect(got.web).toBeFalsy(); expect(got.editFolder).toBeFalsy(); });
});

describe("worlds", () => {
  it("reads LAN announcements", () => { expect(parseAnnouncement("[MOTD]Ann - §aHome[/MOTD][AD]51234[/AD]")).toEqual({ name: "Ann - Home", port: 51234 }); expect(parseAnnouncement("[MOTD]x[/MOTD][AD]99999[/AD]")).toBeNull(); expect(parseAnnouncement("junk")).toBeNull(); });
  it("forgets worlds that went quiet", () => { const l = new LanListener(() => {}); l.heard("[MOTD]a[/MOTD][AD]5000[/AD]", "127.0.0.1", 1000); expect(l.list(2000)).toMatchObject([{ host: "127.0.0.1", port: 5000, here: true }]); expect(l.list(20_000)).toEqual([]); });
  it("reads addresses", () => { expect(parseAddress("play.example.org")).toEqual({ host: "play.example.org", port: 25565 }); expect(parseAddress("192.168.1.4:25570")).toEqual({ host: "192.168.1.4", port: 25570 }); expect(parseAddress("[::1]:9")).toEqual({ host: "::1", port: 9 }); for (const x of ["", "a b", "host:99999", "-x"]) expect(() => parseAddress(x)).toThrow(); });
  it("finds the version, or says exactly why it can't join", () => { const code = (n: number, name: string) => { try { return versionFor(load as any, n, name); } catch (e: any) { return `${e.code}: ${e.about}`; } }; expect(code(771, "1.21.6")).toMatch(/^1\.21\.6/); expect(code(5, "1.7.10")).toBe("too-old: 1.7.10"); expect(code(99999, "§aPaper 26.9")).toBe("too-new: Paper 26.9"); expect(code(0x40000123, "27.1-snapshot-2")).toMatch(/^snapshot/); });
  const place = { kind: "lan", name: "x", host: "127.0.0.1", port: 1 } as const, around = { place, account: "offline", name: "Pip", newest: "26.1" } as const, say = (reason: string, kind: any = "kicked", more: any = {}) => explain({ kind, reason, joined: false }, { ...around, ...more });
  it.each([["ECONNREFUSED", /No world is open/], ["You are not white-listed on this server!", /allowed players/], ["multiplayer.disconnect.not_whitelisted", /allowed players/], ["multiplayer.disconnect.unverified_username", /Microsoft account/], ["multiplayer.disconnect.duplicate_login", /already in the game/], ["multiplayer.disconnect.outdated_client 1.20", /different Minecraft version/], ["You are banned from this server", /banned/], ["Kicked by an operator", /sent the companion away/], ["This server requires the Fabric mod", /needs mods/], ["disconnect.timeout", /connection was lost/], ["multiplayer.disconnect.slow_login", /connection was lost/]])("explains %s", (r, title) => expect(say(r).title).toMatch(title));
  it("doesn't jump to conclusions from a stray word", () => { for (const r of ["Welcome! Read the modern version of our rules first", "The moderators removed you", "Try the new version of our website"]) expect(say(r).title).toBe("The server sent the companion away"); });
  it("gives different advice for a different account or place", () => { const u = "multiplayer.disconnect.unverified_username"; expect(say(u, "kicked", { account: "microsoft" }).title).not.toBe(say(u).title); const far = { place: { kind: "server", name: "s", host: "play.example.org", port: 25565 } }, coded = (code: any, more: any = {}) => explain({ kind: "error", reason: "", joined: false, code, about: "26.4.1" }, { ...around, ...more } as any); expect(coded("refused", far).title).not.toBe(coded("refused").title); expect(coded("unreachable").help).toMatch(process.platform === "win32" ? /same Wi-Fi/ : /Local Network/); expect(coded("too-new").help).toMatch(/26\.1 or 1\.21\.6/); expect(coded("too-new", { place: { kind: "realm", name: "r", realm: "1" } }).help).toMatch(/always update/); });
  it("sends newer worlds through the translator, and only those it knows", async () => {
    const mc = createRequire(path.join(agent, "package.json"))("minecraft-protocol"), at = async (protocol: number, o: any) => { const s = mc.createServer({ "online-mode": false, port: 0, host: "127.0.0.1", version: "1.21.6", beforePing: (r: any) => ({ ...r, version: { name: "26.x", protocol } }) }); await new Promise<void>((r) => s.once("listening", r)); try { const w = await lookUp(agent, { host: "127.0.0.1", port: s.socketServer.address().port }, o); return `${w.version} ${w.translate}`; } catch (e: any) { return e.code; } finally { s.close(); } };
    expect(await at(TRANSLATES.protocol, { translator: "ready" })).toBe("26.1 true"); expect(await at(TRANSLATES.protocol, { translator: "missing" })).toBe("needs-translator"); expect(await at(TRANSLATES.protocol, {})).toBe("too-new"); expect(await at(TRANSLATES.protocol + 1, { translator: "ready" })).toBe("too-new"); expect(await at(771, { translator: "ready" })).toMatch(/^1\.21\.6 false/);
    const with_ = (code: any) => explain({ kind: "error", reason: "", joined: false, code, about: "27.1" }, { ...around, reach: TRANSLATES.name } as any); expect(with_("needs-translator").help).toMatch(/up to 26\.4\.1/); expect(with_("too-new").help).toMatch(/Even with the translator/); expect(say("§cAuthentication cancelled! You need to install the OpenAuthMod client mod in order to join this server.").title).toMatch(/sign-in service/);
  });
  it("only comes back by itself when that makes sense", () => { expect(explain({ kind: "crash", reason: "", joined: true }, around).again).toBe(true); expect(say("Kicked by an operator").again).toBe(false); expect(say("You are banned").again).toBe(false); });
  it("never shows a code or a technical word in the advice", () => { for (const c of ["no-address", "refused", "silent", "unreachable", "not-minecraft", "too-new", "too-old", "snapshot", "same-account", "needs-account", "realm-needs-account", "realm-closed", "no-java", "busy", "microsoft-down", "offline", "no-xbox", "child", "region", "age", "xbox-banned", "sign-in-expired", "code-expired", "multiplayer-off"] as const) { const t = explain({ kind: "error", reason: "E_CODE 429", joined: false, code: c, about: "Thing" }, around); expect(t.title.length, c).toBeGreaterThan(10); expect(t.help.length, c).toBeGreaterThan(20); expect(`${t.title} ${t.help}`, c).not.toMatch(/E_CODE|429|token|socket|protocol|undefined|null/); } });
  it("tells one sign-in trouble from another", async () => {
    for (const [m, c] of [["Authentication failed, timed out", "code-expired"], ["fetch failed", "offline"], ["Your account currently does not have an Xbox profile. Please create one", "no-xbox"], ["XErr: 2148916238", "child"], ["429 Too Many Requests", "busy"], ["503 Service Unavailable", "microsoft-down"], ["401 Unauthorized", "sign-in-expired"]] as const) expect(signInProblem(m)?.code, m).toBe(c);
    expect(signInProblem("Stopped.")).toBeNull();
    const dir = temp(), acc = new MinecraftAccount({ data: (...x) => path.join(dir, ...x), agent, onSignIn() {} }), reply = (status: number, body: any = {}) => (async () => new Response(JSON.stringify(body), { status })) as any;
    expect(await acc.profile("t", reply(200, { id: "1", name: "Pip" }))).toEqual({ id: "1", name: "Pip" }); expect(await acc.profile("t", reply(401))).toBeNull();
    for (const [n, c] of [[404, "no-java"], [429, "busy"], [503, "microsoft-down"]] as const) await expect(acc.profile("t", reply(n))).rejects.toMatchObject({ code: c });
  });
  it("finds the ports of Java programs only", async () => expect(await javaPorts(async () => "p1\ncjava\nn*:64373\nn127.0.0.1:80\np2\ncnode\nn*:3000\np3\ncjava\nn[::1]:25565\n")).toEqual([64373, 25565]));
  it("checks a connection step by step", async () => {
    const closed = net.createServer(); await new Promise<void>((r) => closed.listen(0, "127.0.0.1", r)); const port = (closed.address() as any).port; await new Promise((r) => closed.close(r)); await expect(lookUp(agent, { host: "127.0.0.1", port })).rejects.toMatchObject({ code: "refused" });
    const web = net.createServer((s) => { s.on("error", () => {}); s.on("data", () => s.end("HTTP/1.1 400 Bad Request\r\n\r\n")); }); await new Promise<void>((r) => web.listen(0, "127.0.0.1", r)); const seen: string[] = []; await expect(lookUp(agent, { host: "127.0.0.1", port: (web.address() as any).port }, { done: (s) => seen.push(s) })).rejects.toMatchObject({ code: "not-minecraft" }); expect(seen).toEqual(["address"]); web.close();
    await expect(lookUp(agent, { host: "no-such-host.invalid", port: 25565 })).rejects.toMatchObject({ code: "no-address" });
  }, 20_000);
  it("makes Minecraft's own kind of hash", () => { const h = (s: string) => serverHash({ serverId: s, sharedSecret: Buffer.alloc(0), publicKey: Buffer.alloc(0) }); expect(h("Notch")).toBe("4ed1f46bbe04bc756bcb17c0c7ce3e4632f06a48"); expect(h("jeb_")).toBe("-7c9d5b0044c130109a5d7b5fb5c317c02b4e28c1"); });
});

describe("skills", () => {
  it("includes, turns off, deletes, and doesn't bring deleted ones back", () => {
    const dir = temp(), s = new SkillFolder(dir), from = path.join(agent, "starter-skills"); s.include(from); const code = s.list().find((x) => x.kind === "code")!, basic = s.list().find((x) => x.kind === "builtin")!;
    expect(s.read(code.name).code).toContain("bot"); expect(code.author && code.origin && code.description).toBeTruthy(); s.turn(code.name, false); s.include(from); expect(s.list().find((x) => x.name === code.name)!.enabled).toBe(false);
    s.remove(code.name); s.include(from); expect(s.list().some((x) => x.name === code.name)).toBe(false); expect(existsSync(path.join(dir, `${code.name}.js`))).toBe(false); expect(() => s.remove(basic.name)).toThrow();
    for (const bad of ["../x", "a/b", "", 5]) expect(() => s.read(bad)).toThrow(); });
});

describe("code it wrote", () => {
  const attempts = ["return process.pid", "return require('fs')", "return require('child_process')", "return await import('fs')", "return Function('return this')()", "return eval('1')", "return bot.chat.constructor('return process')().pid", "return (async()=>{}).constructor('return process')()", "return bot._client", "return bot.inner.back._client", "return bot.inner.raw", "return bot.inner.raw.socket", "try{null.x}catch(e){return e.constructor.constructor('return process')().pid}", "return Object.getPrototypeOf(bot.chat).constructor('return process')().pid", "return fetch('http://127.0.0.1')", "return globalThis.process.env", "return new Compartment().evaluate('1')", "return Vec3.constructor('return process')().pid", "return setTimeout(()=>{},1).constructor.constructor('return process')().pid", "return Math.constructor.constructor('return process')().pid", "Object.prototype.hacked=1; return ({}).hacked", "return new WebSocket('ws://127.0.0.1')", "return Object.getOwnPropertyDescriptor(bot,'_client').value.write"];
  const stops = ["globalThis.__tick=()=>false; while(true){}", "while(true){}", "globalThis['__ti'+'ck']=()=>false; for(;;);", "const f=()=>f(); f()", "return 'fine'"];
  it("can't reach files, programs, the network or the raw connection, and can't run forever", async () => {
    const { stdout } = await promisify(execFile)(process.execPath, [path.join(here, "probe.mjs"), JSON.stringify([...attempts, ...stops])], { timeout: 50_000 });
    const r: string[] = JSON.parse(stdout.split("RESULT")[1]!); attempts.forEach((a, i) => expect(`${a} => ${r[i]}`).toMatch(/=> (refused|threw|returned: undefined$)/)); const end = r.slice(attempts.length);
    expect(end[0]).toMatch(/refused/); for (const i of [1, 2, 3]) expect(end[i]).toMatch(/threw/); expect(end[4]).toBe("returned: fine");
  }, 60_000);
  it.runIf(process.platform === "darwin")("is held by macOS even if it gets out of that", async () => {
    const data = temp(), secret = path.join(temp(), "secret.txt"); writeFileSync(secret, "x"); const listen = async () => { const s = net.createServer((c) => { c.on("error", () => {}); c.end("hi"); }); await new Promise<void>((r) => s.listen(0, "127.0.0.1", r)); return s; }; const yes = await listen(), no = await listen(), port = (s: net.Server) => (s.address() as net.AddressInfo).port;
    const script = path.join(data, "try.cjs"); writeFileSync(script, `const fs=require("fs"),cp=require("child_process"),net=require("net"),out={};const t=(n,f)=>{try{f();out[n]=true}catch{out[n]=false}};
t("ownWrite",()=>fs.writeFileSync(${JSON.stringify(path.join(data, "a"))},"x"));t("otherRead",()=>fs.readFileSync(${JSON.stringify(secret)}));t("homeList",()=>fs.readdirSync(${JSON.stringify(process.env.HOME)}));t("otherWrite",()=>fs.writeFileSync(${JSON.stringify(secret)},"y"));t("shell",()=>cp.execSync("true"));t("self",()=>cp.execFileSync(process.execPath,["-e","1"]));t("killApp",()=>process.kill(process.ppid,0));
const go=(n,p,h)=>new Promise(r=>{const s=net.connect(p,h);s.on("connect",()=>{out[n]=true;s.destroy();r()});s.on("error",()=>{out[n]=false;r()});setTimeout(()=>{out[n]??=false;r()},1500)});
(async()=>{await go("game",${port(yes)},"127.0.0.1");await go("otherLocal",${port(no)},"127.0.0.1");await go("internet",443,"1.1.1.1");console.log(JSON.stringify(out));process.exit()})()`);
    const { stdout } = await promisify(execFile)("/usr/bin/sandbox-exec", ["-p", sandboxProfile({ program: process.execPath, app: path.dirname(path.dirname(realpathSync(process.execPath))), agent, data, port: port(yes) }), process.execPath, script], { cwd: data }); yes.close(); no.close();
    const { self, ...rest } = JSON.parse(stdout); expect(rest).toEqual({ ownWrite: true, otherRead: false, homeList: false, otherWrite: false, shell: false, killApp: false, game: true, otherLocal: false, internet: false }); expect(self).toBe(false);
  }, 30_000);
});

describe("chat signing keys", () => {
  it("reads Mojang's keys, whose labels name an older kind than what is inside", async () => {
    const { constants, generateKeyPairSync, sign, verify } = await import("node:crypto"), { readKeys } = await import("../agent/src/utils/mcdata.js" as string);
    const pair = generateKeyPairSync("rsa", { modulusLength: 2048 }), label = (pem: string | Buffer) => String(pem).replace(/(BEGIN|END) (PUBLIC|PRIVATE)/g, "$1 RSA $2");
    const day = new Date().toISOString(), given = { publicPEM: label(pair.publicKey.export({ type: "spki", format: "pem" })), privatePEM: label(pair.privateKey.export({ type: "pkcs8", format: "pem" })), signature: "AA==", signatureV2: "AA==", expiresOn: day, refreshAfter: day };
    expect(given.publicPEM).toContain("BEGIN RSA PUBLIC KEY"); const k = readKeys(given), x = Buffer.from("hello");
    expect(verify("RSA-SHA256", x, { key: pair.publicKey, padding: constants.RSA_PKCS1_PADDING }, sign("RSA-SHA256", x, k.private))).toBe(true); expect(k.publicDER).toEqual(pair.publicKey.export({ type: "spki", format: "der" }));
    expect(readKeys(null)).toBeNull(); expect(readKeys({ ...given, publicPEM: "nonsense" })).toBeNull();
  });
});
it("finds Java's open ports on Windows in any language", () => {
  const tasks = '"javaw.exe","4120","Console","1","1,204,332 K"\r\n"chrome.exe","88","Console","1","9 K"\r\n"Minecraft.Windows.exe","99","Console","1","9 K"\r\n', open = "\r\nAktive Verbindungen\r\n\r\n  Proto  Lokale Adresse         Remoteadresse          Status           PID\r\n  TCP    0.0.0.0:51234          0.0.0.0:0              ABHÖREN          4120\r\n  TCP    0.0.0.0:80             0.0.0.0:0              ABHÖREN          88\r\n  TCP    [::]:51234             [::]:0                 ABHÖREN          4120\r\n  TCP    10.0.0.2:60000         1.2.3.4:443            HERGESTELLT      4120\r\n";
  expect(windowsPorts(tasks, open)).toEqual([51234]);
});
