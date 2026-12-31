import { html, render, useCallback, useEffect, useMemo, useRef, useState } from "./shell/preact.js";
import { Icon, IconButton } from "./shell/icons.js";
import { AppBar, Divider, PanelHead, Rail, Toast, useLayout, usePerform, useSuite } from "./shell/kit.js";
import { ClaudeNotice, problem, Shell } from "./shell/shell.js";
import { createChart } from "./chart.js";
import { change, DAY, MONTH, price, setZone, span as spanText, when } from "./format.js";
import { KeyForm, Sources } from "./keys.js";
import { latestFindings, Reader } from "./reader.js";
import { Sidebar } from "./sidebar.js";
import { causes, Timeline } from "./timeline.js";

const api = window.suite;
const NAMES = { stocks: "Stocks", commodities: "Commodities", bitcoin: "Bitcoin", polymarket: "Polymarket" };
const DAYS = { "1D": 1, "1W": 7, "1M": 30, "3M": 91, "1Y": 365, "5Y": 1826, "20Y": 7305, All: 0 };
/** Time ranges that show enough points. Some prices exist only once a month, a week or a day. */
const rangesOf = (i) => ({ month: ["1Y", "5Y", "20Y", "All"], week: ["3M", "1Y", "5Y", "All"], day: ["1M", "3M", "1Y", "5Y", "All"] })[i.every] ?? ["1D", "1W", "1M", "3M", "1Y", "5Y", "All"];
const usual = (i) => ({ month: "5Y", week: "1Y" })[i.every] ?? "1M";
const STEP = { 60: "1-minute", 300: "5-minute", 900: "15-minute", 1800: "30-minute", 3600: "1-hour", 10800: "3-hour", 21600: "6-hour", 43200: "12-hour", 86400: "Daily", 604800: "Weekly", 2592000: "Monthly" };
const BTC = { tab: "bitcoin", id: "BTC-USD", symbol: "BTC", name: "Bitcoin", unit: "usd" };
const FIRST = { bitcoin: BTC, stocks: { tab: "stocks", id: "AAPL", symbol: "AAPL", name: "Apple", unit: "usd" } };
const now = () => Date.now() / 1000, same = (a, b) => !!a && !!b && a.id === b.id && a.tab === b.tab, pause = (ms) => new Promise((r) => setTimeout(r, ms));
const NONE = { current: null };
const LAYOUT = { side: 236, reader: 400, line: 206, min: {}, big: null };
/** Whether these prices cover what is on screen, in enough detail and not in too much. */
const fits = (s, i, v) => { const span = v[1] - v[0]; return same(s?.instrument, i) && s.from <= v[0] && s.to >= Math.min(v[1], now() - s.step * 2) && !(s.coarser && span / s.step > s.most * 1.08) && !(s.finer && span / s.finer <= s.most); };

function App() {
  const [tabs, setTabs] = useState([]), [tab, setTab] = useState("bitcoin"), [inst, setInst] = useState(BTC), [view, setView] = useState([now() - 30 * DAY, now()]), [range, setRange] = useState("1M");
  const [series, setSeries] = useState(null), [loading, setLoading] = useState(false), [error, setError] = useState(""), [mode, setMode] = useState("candles"), [hover, setHover] = useState(null), [sel, setSel] = useState(null), [question, setQuestion] = useState(""), [asked, setAsked] = useState(0);
  const [threads, setThreads] = useState([]), [thread, setThread] = useState(null), [chat, setChat] = useState(false), [hot, setHot] = useState(null), [tick, setTick] = useState(0), [starting, setStarting] = useState(false);
  const suite = useSuite((s) => setZone(s.zoneName)), { sheet, setSheet, settings, setSettings, claude, usage, setNote, tell } = suite, { layout, lay, minimize, expand } = useLayout(LAYOUT);
  const box = useRef(), chart = useRef(null), openId = useRef(null), last = useRef({}), wanted = useRef(null), turn = useRef(0), touched = useRef(0), loaded = useRef({ at: 0, asked: 0 }), highlighted = useRef(null);
  /** The reader did something with the chart. Claude checks this before it changes anything. */
  const touch = () => { touched.current = Date.now(); };
  const refreshThreads = () => api.threads().then(setThreads);
  useEffect(() => {
    refreshThreads(); api.tabs().then(setTabs);
    return api.onThread((t) => { if (t.id === openId.current) setThread(t); if (!t.busy) refreshThreads(); });
  }, []);

  // Chart
  useEffect(() => { chart.current = createChart(box.current, { touch, hover: setHover, select: (s, done) => { setSel(s); highlighted.current = s && [s.from, s.to]; if (done && s) setNote(""); }, view: (v) => { setView(v); setRange(null); }, draw: () => setTick((n) => (n + 1) % 1e6) }); return () => chart.current.destroy(); }, []);
  useEffect(() => { chart.current?.set({ view }); }, [view]);
  useEffect(() => { chart.current?.set({ mode }); }, [mode]);
  useEffect(() => {
    // Load prices for what is on screen. Zooming in asks again, so finer candles replace coarse ones. `asked` goes up to load once more.
    const have = same(series?.instrument, inst) ? series : null, span = view[1] - view[0], more = asked !== loaded.current.asked;
    if (!more && have && fits(have, inst, view)) return;
    if (tabs.length && !tabs.find((t) => t.id === inst.tab)?.ready) return;
    let live = true; const id = (wanted.current = Symbol());
    const t = setTimeout(async () => {
      setLoading(true); loaded.current = { at: Date.now(), asked };
      try {
        const s = await api.candles(inst, view[0], view[1]); if (!live) return;
        if (!s.candles.length && !have && range && range !== "All" && inst.tab === "polymarket") { setRange("All"); setView(everything(inst)); return; } // a market that closed a while ago
        if (range === "All" && s.candles.length && view[0] < s.candles[0].t - span * 0.02) setView([s.candles[0].t, view[1]]);
        setSeries(s); chart.current.set({ series: s }); setError(s.candles.length ? "" : "There are no prices for this period.");
      } catch (e) { if (live) setError(problem(e)); } finally { if (wanted.current === id) setLoading(false); }
    }, have && !more ? 220 : 0);
    return () => { live = false; clearTimeout(t); };
  }, [inst, view[0], view[1], series, tabs, asked]);

  const findings = latestFindings(thread), items = useMemo(() => causes(findings), [findings]);
  // An edition without stock prices can still have old answers about stocks. They are read without a chart.
  const has = (t) => !tabs.length || tabs.some((x) => x.id === t), lone = !!thread?.move && !has(thread.move.instrument.tab);
  const onChart = !!thread?.move && same(thread.move.instrument, inst);
  useEffect(() => { chart.current?.set({ pins: onChart ? items : [], hot }); }, [items, hot, onChart]);
  useEffect(() => { if (settings) chart.current?.set({}); }, [settings]);

  const everything = (i) => [now() - (i.every === "month" ? 80 : tabs.find((t) => t.id === i.tab)?.years || 12) * 365.25 * DAY, now()];
  /** What a range means right now. One day of a stock is the last day the exchange was open. */
  const viewOf = async (i, k) => { if (k === "All") return everything(i); if (k === "1D" && !i.every && (i.tab === "stocks" || i.tab === "commodities")) return api.session(i); return [now() - DAYS[k] * DAY, now()]; };
  const clear = () => { setSel(null); highlighted.current = null; chart.current.set({ sel: null }); };
  const show = (i, v, r = null) => { turn.current++; if (!same(i, latest.current.inst)) { setSeries(null); setHover(null); chart.current.set({ series: null }); } setInst(i); setTab(i.tab); setView(v); setRange(r); last.current[i.tab] = i; setError(""); };
  const pick = (i) => { touch(); clear(); show(i, [now() - DAYS[usual(i)] * DAY, now()], usual(i)); };
  const chooseTab = (t, force) => {
    if (t === tab && !force) return; touch(); clear(); const mine = ++turn.current;
    if (tabs.length && !tabs.find((x) => x.id === t)?.ready) return setTab(t); // the page for adding a key
    const i = last.current[t] ?? settings?.watch.find((w) => w.tab === t) ?? FIRST[t]; if (i) return pick(i);
    setTab(t); api.search(t, "").then((r) => { if (r[0] && turn.current === mine) pick(r[0]); }, (e) => { if (turn.current === mine) tell(e); });
  };
  const chooseRange = async (k) => { touch(); const mine = ++turn.current; try { const v = await viewOf(inst, k); if (turn.current !== mine) return; setRange(k); setView(v); } catch (e) { tell(e); } };
  const again = () => { setError(""); setAsked((n) => n + 1); };
  const reveal = () => { if (layout.min.reader || layout.big) lay({ min: { ...layout.min, reader: false }, big: null }); };
  const setOpen = (t) => { openId.current = t?.id ?? null; setThread(t); setHot(null); setNote(""); };
  const openThread = async (id, byClaude) => {
    if (!byClaude) touch(); const mine = ++turn.current, t = await api.thread(id); if (turn.current !== mine) return; if (!t) return refreshThreads();
    setChat(!t.move); setOpen(t); if (layout.min.reader || layout.big === "chart") lay({ min: { ...layout.min, reader: false }, big: null });
    if (t.move && has(t.move.instrument.tab)) { show(t.move.instrument, [t.move.viewFrom, t.move.viewTo]); setSel(null); highlighted.current = [t.move.from, t.move.to]; chart.current.set({ sel: highlighted.current }); }
  };
  const begin = async (s, q) => {
    const t = await api.explain({ instrument: latest.current.inst, from: s.from, to: s.to, viewFrom: latest.current.view[0], viewTo: latest.current.view[1], question: q, shown: { open: s.open, close: s.close } });
    setChat(false); setOpen(t); refreshThreads(); reveal();
  };
  const explain = async (e) => { e.preventDefault(); if (!sel || starting || claude?.state !== "ready") return; touch(); setStarting(true); try { await begin(sel, question); setQuestion(""); } catch (x) { tell(x); } setStarting(false); };
  const explainAgain = async (id) => { touch(); try { const t = await api.again(id); setOpen(t); refreshThreads(); } catch (x) { tell(x); } };
  const ask = async (q) => { try { const t = await api.ask(thread?.id ?? null, q); setOpen(t); refreshThreads(); } catch (x) { tell(x); } };
  const removeThread = async (id) => { await api.deleteThread(id); if (id === openId.current) setOpen(null); refreshThreads(); };
  const newChat = () => { touch(); setOpen(null); setChat(true); reveal(); };
  const saveMarket = async (i, on) => { const next = on ? [...settings.watch.filter((x) => !same(x, i)), i] : settings.watch.filter((x) => !same(x, i)); setSettings({ ...settings, watch: next }); await api.saveSettings({ watch: next }).catch(tell); };
  const toggleWatch = (i) => saveMarket(i, !settings.watch.some((x) => same(x, i)));
  const keysSaved = async () => { await suite.refresh(); setTabs(await api.tabs()); setSeries(null); chart.current.set({ series: null }); again(); };
  // A tab whose key was just added opens its first chart.
  useEffect(() => { if (inst.tab !== tab && NAMES[tab] && tabs.find((t) => t.id === tab)?.ready && !last.current[tab]) chooseTab(tab, true); }, [tabs]);

  // Keep the newest prices on screen while a range up to now is chosen, also after sleep or a lost connection. Never under a highlight.
  const latest = useRef(); latest.current = { tab, inst, view, range, series, error, loading, sel, hover, mode, tabs, asked };
  useEffect(() => {
    const look = () => {
      const s = latest.current; if (document.hidden || s.loading || !s.tabs.find((t) => t.id === s.inst.tab)?.ready) return;
      const age = Date.now() - loaded.current.at, wait = s.error ? 60_000 : s.inst.every ? 3_600_000 : s.series?.source.restricted ? 300_000 : 65_000; if (age < wait) return;
      if (s.error) return again(); if (!s.range || highlighted.current || s.hover) return;
      const mine = turn.current; if (s.range === "All") { setView([s.view[0], now()]); return setAsked((n) => n + 1); }
      viewOf(s.inst, s.range).then((v) => { if (turn.current === mine) { setView(v); setAsked((n) => n + 1); } }, () => {});
    };
    const online = () => { if (latest.current.error) again(); else look(); }, t = setInterval(look, 15_000);
    addEventListener("focus", look); addEventListener("online", online); document.addEventListener("visibilitychange", look);
    return () => { clearInterval(t); removeEventListener("focus", look); removeEventListener("online", online); document.removeEventListener("visibilitychange", look); };
  }, []);

  // ---------- what Claude may do in this window ----------
  const line = useRef(Promise.resolve());
  /** One at a time, and only while the reader leaves the chart alone. */
  const byClaude = (f) => (a) => {
    const check = () => { if (touched.current > (a.since ?? 0)) throw new Error("The reader has moved on and is using the chart themselves, so the app left it as it is."); };
    const job = line.current.then(async () => { check(); return f(a, check); }); line.current = job.catch(() => {}); return job;
  };
  const screen = () => { const s = latest.current, h = highlighted.current; return { tab: s.tab, instrument: s.inst, view: s.view, step: same(s.series?.instrument, s.inst) ? s.series.step : null, style: s.mode, highlight: h && { from: h[0], to: h[1] }, error: s.error }; };
  /** Waits until the chart shows what was asked for. */
  const settled = async (check) => {
    await pause(80); const end = Date.now() + 40_000;
    for (;;) { check?.(); const s = latest.current; if (!s.loading && (s.error || fits(s.series, s.inst, s.view))) return; if (Date.now() > end) throw new Error("The prices are taking too long to load."); await pause(60); }
  };
  const uncover = () => { if (layout.big && layout.big !== "chart") lay({ big: null }); };
  const around = (i, from, to, room) => { const least = { month: 12 * MONTH, week: 84 * DAY, day: 20 * DAY }[i.every] ?? (to - from >= DAY * 0.8 ? 5 * DAY : 3 * 3600), pad = Math.max(least, (to - from) * room), b = Math.min(now(), to + pad); return [Math.min(from - pad, b - pad), b]; };
  usePerform({
    look: () => line.current.then(screen),
    show: byClaude(async (a, check) => {
      const i = a.instrument, moved = !same(i, latest.current.inst); uncover(); if (a.style) setMode(a.style);
      if (moved || a.from !== undefined || a.range) {
        const k = a.range ? (rangesOf(i).includes(a.range) ? a.range : usual(i)) : moved ? usual(i) : null, v = a.from !== undefined ? around(i, a.from, a.to, 0.03).map((x, n) => (a.to - a.from > 20 * DAY && !i.every ? [a.from - (a.to - a.from) * 0.03, Math.min(now(), a.to + (a.to - a.from) * 0.03)][n] : x)) : await viewOf(i, k);
        check(); if (moved) clear(); show(i, v, a.from !== undefined ? null : k);
      }
      await settled(check); return screen();
    }),
    highlight: byClaude(async (a, check) => {
      const s = latest.current, i = a.instrument, size = a.to - a.from, seen = same(i, s.inst) && s.view[0] <= a.from && s.view[1] >= Math.min(a.to, now()) && size > (s.view[1] - s.view[0]) * 0.02 && !a.around; uncover();
      if (!seen) { clear(); show(i, a.around ? [Math.min(a.around.from, a.from) - (a.around.to - a.around.from) * 0.03, Math.min(now(), Math.max(a.around.to, a.to) + (a.around.to - a.around.from) * 0.03)] : around(i, a.from, a.to, 1.5)); }
      await settled(check); const got = chart.current.select(a.from, a.to); return { ...screen(), got: got && { from: got.from, to: got.to } };
    }),
    save: async (a) => { await saveMarket(a.instrument, a.saved); return true; },
    open: byClaude(async (a) => { await openThread(a.id, true); return true; }),
    explain: byClaude(async (a) => {
      if (claude?.state !== "ready") throw new Error("Claude isn't connected."); const h = highlighted.current, s = h && chart.current.summary(h); if (!s) throw new Error("Nothing is highlighted. Highlight the move first.");
      await begin(s, a.question ?? ""); return true;
    }),
  });

  const ready = tabs.find((t) => t.id === tab)?.ready ?? true, form = !ready && settings?.sources?.find((f) => !f.have && f.stocks), u = inst.unit, seen = series?.candles.filter((c) => c.t + series.step > view[0] && c.t < view[1]) ?? [], lastC = seen.at(-1), point = series && hover;
  const big = layout.big, hide = { side: layout.min.side || !!big, reader: layout.min.reader || big === "chart" || big === "timeline", line: layout.min.line || big === "chart" }, center = big !== "reader";
  const quality = series?.quality === "sampled" ? "candles, built from periodic snapshots," : series?.quality === "single" ? "prices" : "candles";

  return html`<div class="app">
    <${AppBar} name="Halfpenny Markets" suite=${suite}><div class="tabs" role="tablist" aria-label="Markets">${tabs.map((t) => html`<button role="tab" aria-selected=${tab === t.id} onClick=${() => chooseTab(t.id)}>${NAMES[t.id]}</button>`)}</div><//>
    <${ClaudeNotice} claude=${claude} update=${suite.setClaude} />
    <main style=${{ "--side": `${layout.side}px`, "--reader": `${layout.reader}px`, "--timeline": `${layout.line}px` }} class=${big ? `big-${big}` : ""}>
      ${hide.side ? html`<${Rail} icon="list" label="Markets" open=${() => minimize("side", false)} />` : html`<div class="panel side"><${PanelHead} title="Markets" minimize=${() => minimize("side", true)} />
        <${Sidebar} ...${{ tab, ready, pick, toggleWatch, threads, openThread, removeThread, newChat }} instrument=${inst} watch=${settings?.watch ?? []} threadId=${thread?.id} /></div>
        <${Divider} vertical label="Markets width" value=${layout.side} min=${180} max=${() => 420} set=${(side) => lay({ side })} reset=${() => lay({ side: LAYOUT.side })} />`}
      ${!ready && center && html`<div class="center"><div class="begin">${form && html`<h1>See stock prices with a free key</h1><p>${form.opens} They come from ${form.name}, and each person uses their own key. Setting it up takes a few minutes, and you do it once.</p><${KeyForm} form=${form} done=${keysSaved} /><p class="soft">You don't need a key for the other tabs. Bitcoin, commodities and prediction markets are open now.</p>`}</div></div>`}
      <div class="center" hidden=${!center || !ready}>
        <div class="price-head"><h1 title=${inst.name}>${inst.name}</h1><div class="now"><span class="p">${price((point ?? lastC)?.c, u)}</span><span class="read">${point ? html`${when(point.t, series.step)}${series.quality !== "single" && html`<i>Open ${price(point.o, u)}</i><i>High ${price(point.h, u)}</i><i>Low ${price(point.l, u)}</i>`}` : lastC && html`<b class=${lastC.c >= seen[0].o ? "up" : "down"}>${change(seen[0].o, lastC.c, u)}</b> over the time shown`}</span></div>
          <div class="controls"><div class="seg" aria-label="Time shown">${rangesOf(inst).map((k) => html`<button aria-pressed=${range === k} onClick=${() => chooseRange(k)}>${k}</button>`)}</div>${series?.quality !== "single" && html`<div class="seg" aria-label="Chart style"><button aria-pressed=${mode === "candles"} onClick=${() => setMode("candles")}>Candles</button><button aria-pressed=${mode === "line"} onClick=${() => setMode("line")}>Line</button></div>`}<${IconButton} name=${big === "chart" ? "shrink" : "expand"} label=${big === "chart" ? "Shrink chart" : "Expand chart"} onClick=${() => expand("chart")} /></div></div>
        <div class="chart" ref=${box}>${error && !seen.length && html`<div class="chart-note"><p>${error}</p>${series?.candles.length === 0 ? "" : html`<button class="button" onClick=${again}>Try again</button>`}</div>`}${loading && !series && !error && html`<p class="chart-note soft">Loading prices…</p>`}</div>
        <p class="source soft">${error && seen.length ? html`<span class="error">${error}</span> <button class="link" onClick=${again}>Try again</button>` : html`${series && html`${STEP[series.step] ?? ""} ${quality} from <a href=${series.source.url} target="_blank">${series.source.name}</a>. ${series.source.notice ?? ""}`}${loading && series && !range ? " Loading more detail…" : ""}`}</p>
        ${hide.line ? html`<button class="strip" onClick=${() => minimize("line", false)}><${Icon} name="timeline" />Show timeline${items.length ? html`<span class="soft">${items.length} ${items.length === 1 ? "cause" : "causes"}</span>` : ""}</button>` : html`
          ${big !== "timeline" && items.length > 0 && (onChart || lone) && html`<${Divider} label="Timeline height" flip value=${layout.line} min=${110} max=${() => Math.max(160, innerHeight - 420)} set=${(line) => lay({ line })} reset=${() => lay({ line: LAYOUT.line })} />`}
          <section class=${`panel line ${items.length && (onChart || lone) ? "" : "bare"}`} aria-label="Timeline"><${PanelHead} title="Timeline" big=${big === "timeline"} expand=${() => expand("timeline")} minimize=${() => minimize("line", true)} />
            <${Timeline} items=${onChart || lone ? items : []} chart=${lone ? NONE : chart} tick=${tick} hot=${hot} setHot=${setHot} tall=${big === "timeline"} busy=${(onChart || lone) && thread?.busy} hasMove=${(onChart || lone) && !thread?.busy && !thread?.items.some((i) => i.gone)} /></section>`}
        <form class="ask" onSubmit=${explain}><p class=${sel ? "" : "soft"}>${sel ? html`<b class=${sel.close >= sel.open ? "up" : "down"}>${change(sel.open, sel.close, u)}</b> ${spanText(sel.from, sel.to, series.step)}` : html`Drag across the chart to highlight a move${seen.length > 4 ? html`, or <button type="button" class="link" onClick=${() => chart.current.biggest()}>highlight the biggest one shown</button>` : ""}.`}</p>
          <div><input aria-label="Question about the highlighted part" placeholder="Ask about the highlighted part, or leave blank for an explanation" value=${question} onInput=${(e) => setQuestion(e.target.value)} /><button class="button main" disabled=${!sel || starting || claude?.state !== "ready"}>${starting ? "Measuring the move…" : "Explain this move"}</button></div></form>
      </div>
      ${hide.reader ? html`<${Rail} icon="page" label="Explanation" open=${() => minimize("reader", false)} />` : html`${center && html`<${Divider} vertical flip label="Explanation width" value=${layout.reader} min=${300} max=${() => Math.max(320, innerWidth - 560)} set=${(reader) => lay({ reader })} reset=${() => lay({ reader: LAYOUT.reader })} />`}
        <section class="panel read" aria-label="Explanation"><${PanelHead} title=${chat ? "Conversation" : "Explanation"} name="Explanation" big=${big === "reader"} expand=${() => expand("reader")} minimize=${big !== "reader" && (() => minimize("reader", true))} />
          <${Reader} thread=${thread} chat=${chat} ask=${ask} stop=${() => api.stop(thread.id)} again=${explainAgain} charted=${!lone} wide=${big === "reader"} /></section>`}
    </main>
    <${Toast} suite=${suite} />
    <${Shell} tab=${sheet} setTab=${setSheet} settings=${settings} change=${suite.save} claude=${claude} usage=${usage}>
      <label class="field"><span>Times shown in</span><select value=${settings?.zone} onChange=${(e) => suite.save({ zone: e.target.value })}><option value="local">My time zone</option><option value="America/New_York">New York</option><option value="UTC">UTC</option></select></label>
      <${Sources} settings=${settings} save=${suite.save} done=${keysSaved} />
    <//>
  </div>`;
}
render(html`<${App} />`, document.getElementById("app"));
