// The part that really changes how the computer sleeps.
import { execFile, execFileSync, spawn } from "node:child_process"; import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs"; import path from "node:path";

export interface Lid { /** The computer stays awake with the lid closed right now. */ held: boolean; /** This app asked for that. */ ours: boolean; /** "ask": a Mac wants its owner's password once. "none": there is no lid. */ permission: "ok" | "ask" | "none" }
export interface Power {
  read(): Promise<Lid>;
  /** `claim` also takes over a hold that something else began, so that this app can end it. */
  hold(claim: boolean): Promise<void>;
  release(): Promise<void>;
  /** For the moment the app closes. */
  releaseNow(): void;
  /** Asks for the owner's password once. Resolves to false when they decline. */
  allow(): Promise<boolean>;
  forget(): Promise<void>;
  /** Does what closing the lid would have done, if the lid is closed. */
  sleepIfClosed(): Promise<void>;
}
type Run = (file: string, args: string[]) => Promise<{ code: number; out: string; err: string }>;
const run: Run = (file, args) => new Promise((done) => execFile(file, args, { windowsHide: true, timeout: 180_000 }, (e, out, err) => done({ code: e ? (typeof (e as any).code === "number" ? (e as any).code : 1) : 0, out: String(out), err: String(err) })));

// ---------- Mac ----------
const PMSET = "/usr/bin/pmset", /** The last rule that fits counts, and rules are read in the order of their names. */
  RULE = "/etc/sudoers.d/zz-halfpenny-keep-awake";
/** True only if the lid is closed and that is a reason to sleep. With an outside screen connected it isn't. */
export const closedLid = (text: string) => /"AppleClamshellState" = Yes/.test(text) && /"AppleClamshellCausesSleep" = Yes/.test(text);
export const sleepDisabled = (text: string) => /^\s*SleepDisabled\s+1\s*$/m.test(text);
/** Lets this one user run two exact commands without a password, and nothing else. macOS checks the line before it is put in place. */
export const allowScript = (uid: number, rule = RULE, group = "wheel") => `set -e
t=$(/usr/bin/mktemp /private/tmp/keep-awake.XXXXXX)
printf '%s\\n' '# Halfpenny Keep Awake: lets it switch sleep off and on without asking for a password each time.' '#${uid} ALL=(root) NOPASSWD: ${PMSET} -a disablesleep 1, ${PMSET} -a disablesleep 0' > "$t"
/usr/sbin/visudo -cf "$t" >/dev/null
/usr/bin/install -m 0440 -o root -g ${group} "$t" ${rule}
/bin/rm -f "$t"`;
export const forgetScript = (rule = RULE) => `/bin/rm -f ${rule}`;

export class MacPower implements Power {
  private readonly owned: string; private known: boolean | null = null; private askAgain = 0; private lid: boolean | null = null; private guard = false;
  constructor(owned: string) { this.owned = owned; }
  private async disabled() { return sleepDisabled((await run(PMSET, ["-g"])).out); }
  private async set(on: boolean) { return (await run("/usr/bin/sudo", ["-n", PMSET, "-a", "disablesleep", on ? "1" : "0"])).code === 0; }
  /** Setting it to what it already is changes nothing, and shows whether we may. */
  private async may(now: boolean) { if (this.known === null || (!this.known && Date.now() > this.askAgain)) { this.known = await this.set(now); this.askAgain = Date.now() + 60_000; } return this.known; }
  async read(): Promise<Lid> {
    this.lid ??= process.env.SUITE_LID === "1" || (await run(PMSET, ["-g", "batt"])).out.includes("InternalBattery");
    const held = await this.disabled(); return { held, ours: held && existsSync(this.owned), permission: !this.lid ? "none" : (await this.may(held)) ? "ok" : "ask" };
  }
  async hold(claim: boolean) {
    const { held, permission } = await this.read(); if (permission !== "ok") return;
    if (held && !claim) { if (existsSync(this.owned)) this.watch(); return; }
    writeFileSync(this.owned, ""); // first, so that it is put right even if the app stops at this very moment
    if (!held && !(await this.set(true))) { this.known = null; rmSync(this.owned, { force: true }); return; }
    this.watch();
  }
  async release() {
    if (!existsSync(this.owned)) return; if (!(await this.disabled())) { rmSync(this.owned, { force: true }); return; }
    if (await this.set(false)) rmSync(this.owned, { force: true }); else this.known = null;
  }
  releaseNow() { if (!existsSync(this.owned)) return; try { execFileSync("/usr/bin/sudo", ["-n", PMSET, "-a", "disablesleep", "0"], { stdio: "ignore", timeout: 5000 }); rmSync(this.owned, { force: true }); } catch { /* the helper below tries again */ } }
  /** Waits until this app has ended. If it crashed or was forced to quit, sleep still goes back to normal. */
  private watch() {
    if (this.guard) return; this.guard = true;
    spawn("/bin/sh", ["-c", `while kill -0 ${process.pid} 2>/dev/null; do sleep 2; done; if [ -e "$1" ]; then /usr/bin/sudo -n ${PMSET} -a disablesleep 0 && rm -f "$1"; fi`, "keep-awake-guard", this.owned], { detached: true, stdio: "ignore", cwd: "/" }).unref();
  }
  async sleepIfClosed() { if (closedLid((await run("/usr/sbin/ioreg", ["-r", "-k", "AppleClamshellState", "-d", "1"])).out)) await run(PMSET, ["sleepnow"]); }
  private async asOwner(script: string, prompt: string) { return (await run("/usr/bin/osascript", ["-e", "on run a", "-e", "do shell script (item 1 of a) with prompt (item 2 of a) with administrator privileges", "-e", "end run", script, prompt])).code === 0; }
  async allow() {
    await this.asOwner(allowScript(process.getuid!()), "Halfpenny Keep Awake asks once for permission to stay awake with the lid closed.");
    this.known = null; return this.may(await this.disabled());
  }
  async forget() { await this.release(); if (existsSync(RULE) && !(await this.asOwner(forgetScript(), "Halfpenny Keep Awake is removing the permission you gave it."))) throw new Error("The permission is still in place, because the password wasn't given."); this.known = null; }
}

// ---------- Windows ----------
export interface LidPlan { plan: string; plugged: number; battery: number }
const LID = ["SUB_BUTTONS", "LIDACTION"];
export const planId = (text: string) => /[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/i.exec(text)?.[0].toLowerCase() ?? null;
/** The words around them are in the computer's language, but the last two numbers are always the ones for mains power and for battery. */
export function lidValues(text: string): [number, number] | null { const n = text.match(/0x[0-9a-f]{8}\b/gi)?.slice(-2).map((x) => parseInt(x, 16)); return n?.length === 2 && n.every((x) => x <= 4) ? [n[0]!, n[1]!] : null; }

/** On Windows the lid follows a setting of the power plan. It is set to "do nothing" for as long as needed, and then back to what it was. */
export class WindowsPower implements Power {
  private readonly saved: string; private readonly helper: string; private readonly cfg = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "powercfg.exe"); private guard = false; private last: LidPlan | null = null;
  constructor(saved: string, helper: string) { this.saved = saved; this.helper = helper; }
  private before(): LidPlan | null { try { const [plan, a, b] = readFileSync(this.saved, "utf8").trim().split(/\s+/); return plan && planId(plan) === plan && /^[0-4]$/.test(a!) && /^[0-4]$/.test(b!) ? { plan, plugged: Number(a), battery: Number(b) } : null; } catch { return null; } }
  private async active() { return planId((await run(this.cfg, ["/getactivescheme"])).out); }
  private async values(plan: string) { return lidValues((await run(this.cfg, ["/qh", plan, ...LID])).out); }
  private async put(plan: string, a: number, b: number) {
    const one = await run(this.cfg, ["/setacvalueindex", plan, ...LID, String(a)]), two = await run(this.cfg, ["/setdcvalueindex", plan, ...LID, String(b)]);
    if ((await this.active()) === plan) await run(this.cfg, ["/setactive", plan]); // makes the change count, without switching to another plan
    return one.code === 0 && two.code === 0;
  }
  async read(): Promise<Lid> {
    const plan = await this.active(), now = plan ? await this.values(plan) : null; if (!now) return { held: false, ours: false, permission: "none" };
    return { held: now[0] === 0 && now[1] === 0, ours: this.before()?.plan === plan, permission: "ok" };
  }
  async hold() {
    const plan = await this.active(); if (!plan) return; let was = this.before();
    if (was && was.plan !== plan) { await this.release(); was = null; } // the person switched to another power plan meanwhile
    const now = await this.values(plan); if (!now) return;
    if (now[0] === 0 && now[1] === 0) { if (was) this.watch(); return; }
    if (!was) { writeFileSync(this.saved, `${plan} ${now[0]} ${now[1]}`); await this.afterLogin(true); }
    if (await this.put(plan, 0, 0)) return this.watch();
    // Some companies don't let people change this. Then the window says so, and nothing stays half changed.
    if (!was) { await this.put(plan, now[0], now[1]); rmSync(this.saved, { force: true }); await this.afterLogin(false); }
  }
  async release() { const was = this.before(); if (!was) return; this.last = was; if (await this.put(was.plan, was.plugged, was.battery)) { rmSync(this.saved, { force: true }); await this.afterLogin(false); } }
  /** If the PC is switched off or loses power meanwhile, nothing here gets to tidy up. Windows then does it once, at the next login. */
  private async afterLogin(on: boolean) { const reg = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "reg.exe"), at = ["HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\RunOnce", "/v", "HalfpennyKeepAwakeLid", "/f"], line = `"${this.helper}" guard 0 "${this.saved}"`; await (on ? line.length < 260 ? run(reg, ["add", ...at, "/t", "REG_SZ", "/d", line]) : null : run(reg, ["delete", ...at])); }
  async sleepIfClosed() { if (this.last) await run(this.helper, ["sleep-if-closed", String(this.last.plugged), String(this.last.battery)]); }
  releaseNow() {
    const was = this.before(); if (!was) return; const go = (...a: string[]) => execFileSync(this.cfg, a, { stdio: ["ignore", "pipe", "ignore"], windowsHide: true, timeout: 5000 }).toString();
    try { go("/setacvalueindex", was.plan, ...LID, String(was.plugged)); go("/setdcvalueindex", was.plan, ...LID, String(was.battery)); if (planId(go("/getactivescheme")) === was.plan) go("/setactive", was.plan); rmSync(this.saved, { force: true }); } catch { /* the helper tries again */ }
  }
  private watch() { if (this.guard) return; this.guard = true; spawn(this.helper, ["guard", String(process.pid), this.saved], { detached: true, stdio: "ignore", windowsHide: true, cwd: process.env.SystemRoot ?? "C:\\" }).on("error", () => { this.guard = false; }).unref(); }
  async allow() { return true; }
  async forget() { await this.release(); }
}

/** Changes nothing. For tests, which mustn't touch the computer they run on. */
export class PretendPower implements Power {
  lid: Lid; log: string[] = []; closed = false; says = true; constructor(lid: Lid = { held: false, ours: false, permission: "ask" }) { this.lid = lid; }
  async read() { return { ...this.lid }; }
  async hold(claim: boolean) { const l = this.lid; if (l.permission !== "ok" || (l.held && !claim)) return; l.held = l.ours = true; this.log.push("hold"); }
  async release() { if (!this.lid.ours) return; this.lid.held = this.lid.ours = false; this.log.push("release"); }
  releaseNow() { void this.release(); }
  async allow() { if (this.says) this.lid.permission = "ok"; return this.says; }
  async forget() { await this.release(); this.lid.permission = "ask"; }
  async sleepIfClosed() { if (this.closed) this.log.push("sleep"); }
}
