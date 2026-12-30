import { SecretStore } from "@suite/desktop";
import { createRequire } from "node:module";
import path from "node:path";
import { JsonFile } from "@suite/desktop";
import { Problem, TRANSLATES, type Code } from "./world.ts";

export interface Account { name: string; id: string }
export interface SignIn { code: string; page: string; until: number }
interface Session { token: string; account: Account; keys: object | null }

const AGENT_NAME = "HalfpennyCompanion/0.1", PROFILE = "https://api.minecraftservices.com/minecraft/profile";

/** What the sign-in library's messages mean. It passes on Microsoft's own, which name the service and a number. */
export function signInProblem(m: string): Problem | null {
  const is = (code: Code) => new Problem(code, "", m.slice(0, 300));
  if (/timed out/i.test(m)) return is("code-expired");
  if (/fetch failed|ENOTFOUND|ECONN|ETIMEDOUT|EAI_AGAIN|network/i.test(m)) return is("offline");
  if (/2148916227|banned by Xbox/i.test(m)) return is("xbox-banned");
  if (/2148916233|have an Xbox profile|2148916234|Terms of Service/i.test(m)) return is("no-xbox");
  if (/2148916235|region/i.test(m)) return is("region");
  if (/2148916236|2148916237|proof of age|limit for playtime/i.test(m)) return is("age");
  if (/2148916229|2148916238|guardian|under 18/i.test(m)) return is("child");
  if (/^429\b|too many requests/i.test(m)) return is("busy");
  if (/^5\d\d\b/.test(m)) return is("microsoft-down");
  if (/^40[013]\b|invalid_grant/i.test(m)) return is("sign-in-expired");
  return null;
}

/**
 * The companion's own Microsoft account. Sign-in is Microsoft's device code: the app shows a code, the user types it on
 * Microsoft's page, and the app never sees a password. What Microsoft hands back is encrypted by the operating system
 * and stays in this process. The companion's process never gets it.
 */
export class MinecraftAccount {
  private readonly secrets: SecretStore<"cache">;
  private readonly known: JsonFile<Account | null>;
  private readonly load: NodeJS.Require;
  private readonly onSignIn: (s: SignIn | null) => void;
  private flow: any = null;
  private session: Session | null = null;
  private readonly agent: string;
  constructor(o: { data(...p: string[]): string; agent: string; onSignIn(s: SignIn | null): void }) {
    this.secrets = new SecretStore(o.data("account-cache.json"), { cache: "HALFPENNY_MINECRAFT_CACHE" });
    this.known = new JsonFile<Account | null>(o.data("account.json"), () => null);
    this.load = createRequire(path.join(o.agent, "package.json"));
    this.onSignIn = o.onSignIn; this.agent = o.agent;
  }
  /** Who is signed in, without touching the encrypted part. */
  who() { return this.known.read(); }

  private authflow() {
    if (this.flow) return this.flow;
    const { Authflow, Titles } = this.load("prismarine-auth");
    let all: Record<string, object> = {};
    try { all = JSON.parse(this.secrets.all().cache ?? "{}"); } catch { /* start again */ }
    const keep = () => this.secrets.save({ cache: JSON.stringify(all) });
    const cache = ({ cacheName }: { cacheName: string }) => ({
      getCached: async () => all[cacheName] ?? {},
      setCached: async (v: object) => { all[cacheName] = v; keep(); },
      setCachedPartial: async (v: object) => { all[cacheName] = { ...all[cacheName], ...v }; keep(); },
      reset: async () => { delete all[cacheName]; keep(); },
    });
    this.flow = new Authflow("companion", cache, { flow: "live", authTitle: Titles.MinecraftNintendoSwitch, deviceType: "Nintendo" }, (r: any) => {
      const page = String(r.verification_uri ?? "");
      this.onSignIn({ code: String(r.user_code), page: /^https:\/\/([\w-]+\.)*(microsoft|live)\.com\//.test(page) ? page : "https://www.microsoft.com/link", until: Date.now() + Number(r.expires_in ?? 900) * 1000 });
    });
    return this.flow;
  }

  /** Signs in, or renews what is saved. Shows a code only when it has to. */
  async signIn(): Promise<Session> {
    const flow = this.authflow();
    try {
      let r = await flow.getMinecraftJavaToken({ fetchCertificates: true });
      if (flow !== this.flow) throw new Error("Stopped.");
      let profile = await this.profile(r.token);
      if (!profile) { flow.mca.forceRefresh = true; r = await flow.getMinecraftJavaToken({ fetchCertificates: true }); flow.mca.forceRefresh = false; profile = await this.profile(r.token); }
      if (flow !== this.flow) throw new Error("Stopped.");
      if (!profile) throw new Problem("sign-in-expired");
      const account = profile, k = r.certificates?.profileKeys;
      this.known.write(account);
      const day = (d: Date) => (Number.isNaN(d.getTime()) ? new Date(Date.now() + 86_400_000) : d).toISOString();
      this.session = { token: r.token, account, keys: k ? { publicPEM: k.publicPEM, privatePEM: k.privatePEM, publicDER: k.publicDER.toString("base64"), signature: k.signature.toString("base64"), signatureV2: k.signatureV2.toString("base64"), expiresOn: day(k.expiresOn), refreshAfter: day(k.refreshAfter) } : null };
      return this.session;
    } catch (e) {
      const m = (e as Error).message;
      const p = e instanceof Problem ? e : signInProblem(m);
      if (flow === this.flow) {
        this.flow = null;
        // After a passing trouble the sign-in is still good, so nobody has to type another code. With the wrong account, start over.
        if (p && ["no-java", "no-xbox", "child", "region", "age", "xbox-banned"].includes(p.code) && !this.who()) this.secrets.remove("cache");
      }
      throw p ?? e;
    } finally { this.onSignIn(null); }
  }
  /** The player name and id. Null when the saved sign-in is too old and has to be renewed. */
  async profile(token: string, send: typeof fetch = fetch): Promise<Account | null> {
    const r = await send(PROFILE, { headers: { Authorization: `Bearer ${token}`, "User-Agent": AGENT_NAME }, signal: AbortSignal.timeout(15_000) }).catch((e) => { throw new Problem("offline", "", String(e?.message)); });
    if (r.status === 401) return null;
    if (r.status === 404) throw new Problem("no-java");
    if (r.status === 429) throw new Problem("busy");
    if (!r.ok) throw new Problem(r.status >= 500 ? "microsoft-down" : "sign-in-expired", "", `profile ${r.status}`);
    const p: any = await r.json().catch(() => null);
    if (!p?.id || !p?.name) throw new Problem("no-java");
    return { name: String(p.name), id: String(p.id) };
  }
  cancel() { if (this.flow?.msa) this.flow.msa.polling = false; this.flow = null; if (!this.who()) this.secrets.remove("cache"); this.onSignIn(null); }
  signOut() { this.cancel(); this.session = null; this.known.write(null); this.secrets.remove("cache"); }

  /** Tells Mojang's session server that this account is joining. `hash` names one server connection. */
  async join(hash: string, send: typeof fetch = fetch): Promise<void> {
    if (!/^-?[0-9a-f]{1,40}$/.test(hash)) throw new Error("That isn't a server's hash.");
    if (!this.session) throw new Error("Nobody is signed in.");
    const r = await send("https://sessionserver.mojang.com/session/minecraft/join", { method: "POST", headers: { "Content-Type": "application/json", "User-Agent": AGENT_NAME }, body: JSON.stringify({ accessToken: this.session.token, selectedProfile: this.session.account.id, serverId: hash }), signal: AbortSignal.timeout(15_000) });
    if (r.ok) return;
    const why = await r.text().catch(() => "");
    throw new Problem(r.status === 429 ? "busy" : r.status >= 500 ? "microsoft-down" : /InsufficientPrivileges/i.test(why) ? "multiplayer-off" : /UserBanned/i.test(why) ? "xbox-banned" : "sign-in-expired", "", `join ${r.status}`);
  }

  private realmsApi() { return this.load("prismarine-realms").RealmAPI.from(this.authflow(), "java", { minecraftVersion: TRANSLATES.name, maxRetries: 2 }); }
  async realms(): Promise<{ id: string; name: string; owner: string; open: boolean }[]> {
    if (!this.who()) throw new Problem("realm-needs-account");
    const list: any[] = await this.realmsApi().getRealms().catch(realmTrouble);
    return list.map((r) => ({ id: String(r.id), name: String(r.name ?? "A Realm").slice(0, 80), owner: String(r.owner ?? "").slice(0, 40), open: r.state === "OPEN" && !r.expired }));
  }
  /** Realms this account was invited to but hasn't joined yet. */
  async invitations(): Promise<{ id: string; name: string; owner: string }[]> {
    if (!this.who()) return [];
    const r: any = await this.realmsApi().rest.get("/invites/pending").catch(() => null);
    return (Array.isArray(r?.invites) ? r.invites : []).filter((i: any) => /^[\w-]{1,80}$/.test(String(i?.invitationId))).map((i: any) => ({ id: String(i.invitationId), name: String(i.worldName ?? "A Realm").slice(0, 80), owner: String(i.worldOwnerName ?? "").slice(0, 40) }));
  }
  async acceptInvitation(id: unknown): Promise<void> { if (!/^[\w-]{1,80}$/.test(String(id))) throw new Error("Pick an invitation from the list."); await this.realmsApi().rest.put(`/invites/accept/${id}`).catch(realmTrouble); }
  async realmAddress(id: string): Promise<{ host: string; port: number }> {
    const a = await this.realmsApi().getRealm(id).then((r: any) => r.getAddress()).catch(realmTrouble);
    if (typeof a?.host !== "string" || !a.port) throw new Problem("realm-closed");
    return a;
  }
}

/** The Realms service answers with a number and a few words. A Realm that is still waking up says to retry. */
function realmTrouble(e: Error): never { throw /^(?:429|5\d\d)/.test(e.message) && !/retry/i.test(e.message) ? signInProblem(e.message) ?? e : /^40[13]/.test(e.message) && !/realm|world/i.test(e.message) ? new Problem("sign-in-expired", "", e.message.slice(0, 200)) : /fetch|ENOTFOUND|ECONN/i.test(e.message) ? new Problem("offline", "", e.message) : new Problem("realm-closed", "", e.message.slice(0, 200)); }
