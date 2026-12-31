import path from "node:path";
import { fileURLToPath } from "node:url";
import { app } from "electron";
import { DAY, type Instrument, type Series, type Table } from "@suite/market-data";
import { CHAT_SYSTEM, converse, deepSystem, followUpSystem, investigate, measure, packet, quickSystem, type PastItem } from "@suite/research";
import { plainError, type AppTool, type ErrorKind, type RunOptions } from "@suite/engine";
import { goodText, JsonFile, newAnswer, SecretStore, startApp, titleFrom, transcript, type Host, type Run } from "@suite/desktop";
import { about } from "./about.ts";
import { blind, blindRun } from "./blind.ts";
import { bare, guard, mend } from "./keep.ts";
import { ENV, Market, TABS, type Extra, type Keys } from "./sources.ts";
import { stretchName, zoneOf } from "./times.ts";
import { pricesNote, reach, tools, toolsNote, type Desk } from "./tools.ts";
import type { Answer, Settings, Thread } from "./types.ts";

/** Set by build.mjs: the edition for the owner of this project, and whether stock prices from Tiingo are part of the app. */
declare const OWN_EDITION: boolean, WITH_TIINGO: boolean;
let host: Host<Settings, Thread>;
let secrets: SecretStore<string>;
let market: Market;
const zone = () => { const z = host.settings().zone; return z === "UTC" || z === "America/New_York" ? z : Intl.DateTimeFormat().resolvedOptions().timeZone; };
const claudeReads = () => host.settings().claudeReads === true;
const watch = (): Instrument[] => (Array.isArray(host.settings().watch) ? host.settings().watch : []).flatMap((w) => { try { return [goodInstrument(w)]; } catch { return []; } });

// ---------- questions and answers ----------
const PHASES = { quick: 0, deep: 1, again: 2 };
const lastFindings = (t: Thread) => t.items.findLast((i): i is Answer => i.type === "answer" && !!i.findings)?.findings;

function past(restricted: boolean): PastItem[] {
  // What came from prices with conditions stays out of answers that will be kept.
  return host.threads.list().filter((t) => t.move && !t.busy && (restricted || !t.items.some((i) => i.type === "answer" && (i.restricted || i.gone)))).slice(0, 6).reverse().map((t) => {
    const q = t.items.find((i) => i.type === "question");
    return { question: q?.text ?? "Why did the price move like this?", instrument: `${t.move!.instrument.name}, ${t.title}`, summary: lastFindings(t)?.summary ?? "no conclusion saved", when: t.when / 1000 };
  });
}

/** What Claude can do for the reader during one answer. */
function desk(used: () => void): Desk {
  return {
    market, zone, claudeReads, used, since: Date.now(), perform: (name, args) => host.perform(name, args), saved: watch,
    answers: () => host.threads.list().filter((t) => !t.busy).map((t) => { const secret = !claudeReads() && t.items.some((i) => i.type === "answer" && i.restricted); return { id: t.id, title: secret ? t.plainTitle ?? t.title : t.title, when: t.when, about: secret ? "" : lastFindings(t)?.summary ?? "" }; }),
  };
}
const equipped = (o: RunOptions, list: AppTool[]): RunOptions => ({ ...o, tools: list, system: `${o.system}\n\n${list.some((t) => t.name === "show_chart") ? toolsNote(market.stocks) : pricesNote(market.stocks)}`, timeoutMs: Math.max(o.timeoutMs ?? 0, 240_000) });
const working = (run: Run, list: AppTool[]): Run => (o) => run(equipped(o, list));

async function explain(i: Instrument, from: number, to: number, viewFrom: number, viewTo: number, question: string, shown: { open: number; close: number } | null): Promise<Thread> {
  const span = to - from, series = await market.prices(i, from - span * 3, to + span, 1500, reach(i, span * 5));
  const facts = measure(series, { from, to }), named = i.tab === "stocks" ? i.symbol : i.name;
  if (!facts) throw new Error("There are no prices in the part you highlighted.");
  const restricted = !!series.source.restricted, hide = restricted && !claudeReads(), points = facts.changeUnit === "points", z = zoneOf(i.tab, series.step, zone());
  // Research uses finer prices, which can include trading outside regular hours, so the change can differ a little from the
  // one on the chart. The title and Claude both go by what the reader saw.
  const a = shown?.open ?? facts.start.price, b = shown?.close ?? facts.end.price, percent = a > 0 && b > 0, seen = points ? (b - a) * 100 : percent ? (b / a - 1) * 100 : b - a, sign = seen >= 0 ? "+" : "-";
  const unit = points ? "points" as const : percent ? "%" as const : "$" as const, size = unit === "$" ? `$${Math.abs(seen).toFixed(2)}` : `${Math.abs(seen).toFixed(1)}${unit === "%" ? "%" : " points"}`;
  const seenNote = unit === "$" ? `The price went from ${a.toFixed(2)} to ${b.toFixed(2)} dollars. A percentage means nothing when a price is below zero, so ignore the percentages above and give the change as ${sign}${size}.`
    : `On the reader's chart this move reads ${sign}${size.replace(" points", " percentage points")}. Use that figure for the overall move; small differences come from trading outside regular hours.`;
  const when = stretchName(from, to, i.every === "month" ? 30 * DAY : span >= (i.tab === "stocks" ? 6 * 3600 : DAY * 0.9) ? DAY : 60, i.tab === "stocks" || i.tab === "commodities" ? "America/New_York" : zone()), plainTitle = `${named}, ${when}`;
  const hiddenSeries = hide ? blind(series, from, to) : null, text = hiddenSeries ? hiddenSeries.facts(question, z) : `${packet(series, facts, question, [], undefined, z)}\n${seenNote}`;
  const t: Thread = guard({
    id: crypto.randomUUID(), when: Date.now(), busy: true, items: question ? [{ type: "question", text: question }] : [], plainTitle,
    title: hide ? plainTitle : `${named} ${seen < 0 ? "down" : "up"} ${size}, ${when}`,
    move: { instrument: hide ? bare(i) : i, from, to, viewFrom, viewTo, facts: text, ...(hide ? {} : { change: seen, unit }) },
  });
  const history = past(restricted && !hide), signal = host.threads.begin(t);
  const answer = (phase: Answer["phase"]): Answer => {
    let a = t.items.find((x): x is Answer => x.type === "answer" && x.phase === phase);
    if (!a) {
      a = newAnswer(phase) as Answer; if (restricted && !hide) a.restricted = true; t.items.push(a);
      const order = (x: Thread["items"][number]) => (x.type === "answer" ? PHASES[x.phase as keyof typeof PHASES] : -1);
      t.items.sort((x, y) => order(x) - order(y)); // the first answer always stays on top
    }
    return a;
  };
  answer("quick"); answer("deep");
  const d = desk(() => { for (const x of t.items) if (x.type === "answer") x.restricted = true; }), wrap = (run: Run) => (hiddenSeries ? blindRun(run, hiddenSeries) : run);
  void (async () => {
    try {
      // A typed question can also ask for something on screen. The long investigation only looks up figures, so it never moves the chart.
      const run = wrap(working(host.claude(), tools(d, false))), quickRun = wrap(question ? working(host.claude(question), tools(d)) : host.claude(question));
      for await (const e of investigate({ series: hiddenSeries?.series ?? series, selection: { from, to }, question, past: history, note: hide ? "" : seenNote, zone: z, effort: host.settings().thinking, signal, run, quickRun })) {
        if (e.type === "text") answer(e.phase).text = e.text;
        else if (e.type === "activity") answer(e.phase).activity.push(e.label);
        else if (e.type === "usage") { host.noteUsage(e.usage); host.threads.resetsAt = e.usage.resetsAt ?? host.threads.resetsAt; }
        else if (e.type === "phase-done") Object.assign(answer(e.phase), { text: e.text, findings: e.findings, status: "done" });
        else if (e.type === "error") Object.assign(answer(e.phase), { status: e.kind === "stopped" ? "stopped" : "error", error: plainError(e.kind as ErrorKind, e.message, host.threads.resetsAt) });
        host.threads.push(t);
      }
    } catch (err) { console.error(err); for (const a of t.items) if (a.type === "answer" && a.status === "working") Object.assign(a, { status: "error", error: plainError("failed", (err as Error).message) }); }
    host.threads.finish(t);
  })();
  return t;
}

/** Looks into a move again whose answer couldn't be kept. */
async function again(id: unknown): Promise<Thread> {
  const old = host.threads.find(id), m = old?.move; if (!old || !m) throw new Error("This question is no longer there."); if (old.busy) throw new Error("Wait for the current answer to finish, or stop it first.");
  const q = old.items.find((i) => i.type === "question")?.text ?? "", t = await explain(m.instrument, m.from, m.to, m.viewFrom, m.viewTo, q, null);
  host.threads.remove(old.id); return t;
}

function ask(threadId: string | null, question: string): Thread {
  const t: Thread = guard(host.threads.find(threadId) ?? { id: crypto.randomUUID(), when: Date.now(), busy: false, items: [], title: titleFrom(question) });
  const m = t.move, kept = t.items.some((i) => i.type === "answer" && i.restricted);
  if (kept && !claudeReads()) throw new Error(market.extras.find((e) => e.refused)?.refused ?? "Claude may no longer read the prices in this conversation.");
  // The first question is part of the conversation below, so it isn't given twice.
  const facts = m && (m.facts.replace(/<question>[\s\S]*?<\/question>\n?/, "") || `<chart_facts>\nAsset: ${m.instrument.name} (${m.instrument.symbol}), ${m.instrument.tab}\nHighlighted window: ${stretchName(m.from, m.to, m.to - m.from >= DAY * 0.9 ? DAY : 60, zoneOf(m.instrument.tab, m.to - m.from >= DAY * 0.9 ? DAY : 60, zone()))}\nThe figures of this move weren't kept. If you need them, try read_prices.\n</chart_facts>`);
  const signal = host.threads.begin(t), talk = transcript(t.items), a = newAnswer("reply") as Answer;
  // An answer that builds on one that can't be kept can't be kept either.
  if (kept) a.restricted = true;
  t.items.push({ type: "question", text: question }, a); host.threads.save();
  const run = { ...equipped(converse({ tab: t.move?.instrument.tab, ...(facts ? { facts } : {}), talk, question, effort: host.settings().thinking }), tools(desk(() => { a.restricted = true; }))), signal };
  void host.threads.stream(t, a, run, host.claude(question)).catch((e: Error) => { console.error(e); Object.assign(a, { status: "error", error: plainError("failed", e.message) }); }).finally(() => host.threads.finish(t));
  return t;
}

// ---------- calls from the interface ----------
function goodInstrument(i: any): Instrument {
  if (!i || !(TABS as readonly string[]).includes(i.tab) || typeof i.id !== "string" || !/^[\w.\-/]{1,120}$/.test(i.id)) throw new Error("Unknown market.");
  return { tab: i.tab, id: i.id, name: String(i.name ?? i.id).slice(0, 300), symbol: String(i.symbol ?? i.id).slice(0, 40), unit: ["usd", "probability", "index"].includes(i.unit) ? i.unit : "usd", ...(["day", "week", "month"].includes(i.every) ? { every: i.every } : {}), ...(i.note ? { note: String(i.note).slice(0, 300) } : {}) };
}
function goodRange(a: unknown, b: unknown): [number, number] {
  const x = Number(a), y = Number(b);
  if (!Number.isFinite(x) || !Number.isFinite(y) || y <= x || x < -3e9 || y > 1e10) throw new Error("That time range doesn't work.");
  return [x, y];
}
const isTab = (t: unknown): t is (typeof TABS)[number] => (TABS as readonly unknown[]).includes(t);

function wire() {
  const { handle } = host;
  handle("tabs", () => market.tabs());
  handle("search", (tab, q: unknown) => (isTab(tab) ? market.search(tab, goodText(q, 100)) : []));
  handle("candles", (i, from, to): Promise<Series> => { const [a, b] = goodRange(from, to); return market.prices(goodInstrument(i), a, b, 700, 0.75); });
  handle("session", (i) => market.session(goodInstrument(i)));
  handle("explain", (o: any) => { const [a, b] = goodRange(o?.from, o?.to), [va, vb] = goodRange(o?.viewFrom, o?.viewTo), s = o.shown; return explain(goodInstrument(o.instrument), a, b, va, vb, goodText(o.question), Number.isFinite(s?.open) && Number.isFinite(s?.close) ? { open: s.open, close: s.close } : null).then(host.threads.view); });
  handle("again", (id) => again(id).then(host.threads.view));
  handle("ask", (id, q) => { const text = goodText(q); if (!text) throw new Error("Type a question first."); return host.threads.view(ask(typeof id === "string" ? id : null, text)); });
  handle("save-keys", async (given: any) => {
    const now: Keys = {}; for (const n of market.forms().flatMap((f) => f.fields.map((x) => x.name))) now[n] = goodText(given?.[n], 200);
    if (!Object.values(now).some(Boolean)) throw new Error("Paste a key first.");
    // A key with a line break or an accented letter can't be sent at all, and is always a slip in copying.
    if (Object.values(now).some((x) => x && !/^[\x21-\x7e]+$/.test(x))) throw new Error("That doesn't look like a key. Copy it again, without spaces or other text around it.");
    await market.check(now); secrets.save(now); market.use(secrets.all());
  });
}

startApp<Settings, Thread>({
  dir: path.dirname(fileURLToPath(import.meta.url)), background: "#1b3a40",
  defaults: () => ({ thinking: "medium", zone: "local", watch: [], claudeReads: false }),
  acceptSettings(now, s) {
    if (["local", "UTC", "America/New_York"].includes(s.zone)) now.zone = s.zone;
    if (typeof s.claudeReads === "boolean") now.claudeReads = s.claudeReads;
    // Names that came from a source with conditions aren't saved. The owner's edition finds stocks through another source.
    if (Array.isArray(s.watch)) now.watch = s.watch.slice(0, 60).map(goodInstrument).map((i: Instrument) => (market.extras.some((e) => e.hidden) ? bare(i) : i));
  },
  extraSettings: () => ({ zoneName: zone(), watch: watch(), sources: market.forms() }),
  personal: { get about() { return about(market.stocks, market.extras.map((e) => e.about)); }, instructions: () => { const tab = market.stocks ? "stocks" : "commodities"; return [
    { title: "General questions and chats", when: "Used when you ask a general question.", system: `${CHAT_SYSTEM}\n\n${toolsNote(market.stocks)}`, chat: true },
    { title: "First answer about a move", when: `Used for the quick answer when you explain a move. This is the version for ${tab}; the other tabs name different places to look. The part about operating the app is added when you type a question.`, system: `${quickSystem(tab)}\n\n${toolsNote(market.stocks)}`, chat: true },
    { title: "Full investigation", when: `Used for the long answer below it. This is the version for ${tab}. Of the tools, it gets only those that look up prices.`, system: `${deepSystem(tab)}\n\n${pricesNote(market.stocks)}`, chat: false },
    { title: "Follow-up questions about a move", when: `Used when you ask more about a move. This is the version for ${tab}.`, system: `${followUpSystem(tab)}\n\n${toolsNote(market.stocks)}`, chat: true },
  ]; } },
  summary: (t) => (t.move ? { tab: t.move.instrument?.tab } : {}),
  closed: () => market?.forget(),
  async setup(h) {
    host = h; h.threads.view = (t) => { const { plainTitle, ...rest } = t; return t.move ? { ...rest, move: { ...t.move, facts: "" } } : rest; }; // the facts are long, and only Claude reads them
    for (const t of h.threads.list()) mend(t, goodInstrument);
    // Each condition is a fixed true or false, so the build leaves out the file of a source this edition doesn't have.
    const extras: Extra[] = [];
    if (WITH_TIINGO) extras.push((await import("./tiingo.ts")).source(app.isPackaged ? undefined : process.env.SUITE_STAND_IN));
    secrets = new SecretStore<string>(h.data("keys.json"), Object.assign({}, ENV, ...extras.map((e) => e.env)));
    const table = new JsonFile<Table | null>(h.data("world-bank.json"), () => null);
    market = new Market({ keys: secrets.all(), extras, shelf: { read: () => table.read(), write: (t) => table.write(t) } });
    wire();
  },
});
