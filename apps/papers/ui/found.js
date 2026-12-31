// Papers that were found but aren't in the table: from a wide search, from one study's citations, or since the last visit.
import { html, useEffect, useMemo, useState } from "./shell/preact.js";
import { byline, count, date, names } from "./format.js";
import { Badges, Modal } from "./parts.js";
const api = window.suite, PAGE = 50, AT_ONCE = 20;
const VERDICT = { keep: "Passes your rules", maybe: "May pass", out: "Left out" };
const ORDERS = { close: "Closest first", linked: "Most connected first", newest: "Newest first", cited: "Most cited first" };
const HOW = { cites: "Papers that cite", cited: "Papers cited by", similar: "Papers like" };
const group = (show) => { const [how, paper] = show.split(":"); return paper ? (c) => c.from.some((o) => o.how === how && o.paper === paper) : show === "new" ? (c) => c.from.some((o) => o.how === "new") : show === "unjudged" ? (c) => !c.verdict : show === "all" ? () => true : (c) => c.verdict === show; };

/** "It cites Rawson 2011 and 2 others here", from how a paper was found. */
function linked(c, labels) {
  const say = (how, verb) => { const l = [...new Set(c.from.filter((o) => o.how === how && labels[o.paper]).map((o) => labels[o.paper]))]; return l.length ? `${verb} ${l.length > 2 ? `${l[0]} and ${l.length - 1} others here` : names(l)}.` : ""; };
  return [say("cites", "It cites"), say("cited", "It is cited by"), say("similar", "It resembles")].filter(Boolean).join(" ");
}
export function Found({ thread, show, setShow, suite, ready, widen }) {
  const [data, setData] = useState(null), [ticked, setTicked] = useState(new Set()), [order, setOrder] = useState("close"), [words, setWords] = useState(""), [much, setMuch] = useState(PAGE), [open, setOpen] = useState(null), { tell } = suite;
  useEffect(() => { let on = true; api.found(thread.id).then((d) => on && setData(d), tell); return () => { on = false; }; }, [thread.id, thread.pool?.rev]);
  useEffect(() => { setMuch(PAGE); setOpen(null); }, [show, words, order]); useEffect(() => { setTicked(new Set()); }, [thread.id]);
  useEffect(() => { if (show === "new" && thread.pool?.fresh) api.seenNew(thread.id); }, [show, thread.pool?.fresh]);
  const items = data?.items ?? [], w = data?.wide;
  const groups = useMemo(() => {
    const n = (k) => items.filter(group(k)).length, pairs = [...new Set(items.flatMap((c) => c.from.filter((o) => ["cites", "cited", "similar"].includes(o.how) && o.paper).map((o) => `${o.how}:${o.paper}`)))].filter((k) => thread.names[k.split(":")[1]]);
    return [["keep", "Passed your rules"], ["maybe", "May pass"], ["out", "Left out by your rules"], ["new", "New since you began watching"], ["unjudged", "Not judged"], ["all", "Every found paper"]].map(([k, l]) => [k, l, n(k)]).filter(([k, , c]) => c || k === "all").concat(pairs.map((k) => { const [how, p] = k.split(":"); return [k, `${HOW[how]} ${thread.names[p]}`, n(k)]; }));
  }, [items, thread.names]);
  const now = groups.some(([k]) => k === show) ? show : groups[0]?.[0] ?? "all";
  const list = useMemo(() => { const want = words.toLowerCase().split(/\s+/).filter(Boolean), l = items.filter(group(now)).filter((c) => { const t = `${c.title} ${c.abstract} ${c.authors.map((a) => a.family).join(" ")}`.toLowerCase(); return want.every((x) => t.includes(x)); }), links = (c) => new Set(c.from.map((o) => o.paper).filter(Boolean)).size; const by = { linked: (a, b) => links(b) - links(a), newest: (a, b) => (b.year ?? 0) - (a.year ?? 0), cited: (a, b) => (b.cited ?? -1) - (a.cited ?? -1) }[order]; return by ? [...l].sort(by) : l; }, [items, now, words, order]);
  const picks = [...ticked].filter((id) => items.some((c) => c.id === id)), tick = (id) => setTicked((s) => { const n = new Set(s); if (!n.delete(id)) n.add(id); return n; });
  const add = async () => { try { await api.addFound(thread.id, picks); setTicked(new Set()); } catch (e) { tell(e); } };
  const judged = items.filter((c) => c.verdict).length;
  return html`<div class="found-list"><div class="found-head">
      ${w ? html`<details><summary>Of ${count(judged, "paper")} judged by your rules, ${thread.pool?.keep ?? 0} passed, ${thread.pool?.maybe ?? 0} may pass and ${thread.pool?.out ?? 0} were left out.</summary><p class="soft">The wide search on ${date(w.when)} found ${count(w.unique, "different paper")} in ${names([...w.sources, "the citations of your studies"])}. ${w.known > 0 ? `${w.known} ${w.known === 1 ? "was" : "were"} in the table already. ` : ""}${w.short > 0 ? `${w.short} had no abstract to judge. ` : ""}${w.beyond > 0 ? `${w.beyond} that fit less well weren't judged. ` : ""}Papers you have added since are no longer counted.</p></details>${w.down.length > 0 && html`<p class="soft">${names(w.down)} didn't answer, so some may be missing.</p>`}<p><button class="link" disabled=${thread.busy || !ready} onClick=${widen}>Change the rules or search further</button></p>` : html`<p>These papers were found but aren't in the table. Tick the ones you want read closely. <button class="link" disabled=${thread.busy || !ready} onClick=${widen}>Search more widely</button></p>`}
      <div class="tools"><select aria-label="Which papers to show" value=${now} onChange=${(e) => setShow(e.target.value)}>${groups.map(([k, l, n]) => html`<option value=${k}>${l} (${n})</option>`)}</select><select aria-label="Sort the found papers" value=${order} onChange=${(e) => setOrder(e.target.value)}>${Object.entries(ORDERS).map(([k, l]) => html`<option value=${k}>${l}</option>`)}</select><input type="search" aria-label="Find words in these papers" placeholder="Find words" value=${words} onInput=${(e) => setWords(e.target.value)} /></div></div>
    <ul tabindex="0" aria-label="Found papers">${list.slice(0, much).map((c) => { const links = linked(c, thread.names); return html`<li key=${c.id} class=${ticked.has(c.id) ? "on" : ""}><input type="checkbox" aria-label=${`Tick ${c.title}`} checked=${ticked.has(c.id)} onChange=${() => tick(c.id)} /><div>
        <button class="cell" aria-expanded=${open === c.id} onClick=${() => setOpen(open === c.id ? null : c.id)}><strong>${c.title}</strong></button><small>${[byline(c), c.year, c.venue].filter(Boolean).join(", ")}${c.cited ? `. Cited ${count(c.cited, "time")}` : ""}</small><${Badges} p=${c} />
        ${c.verdict && html`<p class="why"><span class=${{ keep: "supports", maybe: "mixed", out: "soft" }[c.verdict]}>${c.byReader ? (c.verdict === "out" ? "You left it out" : "You kept it") : VERDICT[c.verdict]}</span>${c.why && !c.byReader ? `. ${c.why.replace(/\.$/, "")}.` : "."}${c.rule && w ? html` <span class="soft">${c.rule[0] === "i" ? "It doesn't meet" : "It meets"} the rule “${(c.rule[0] === "i" ? w.include : w.exclude)[Number(c.rule.slice(1)) - 1]?.replace(/\.$/, "")}”.</span>` : ""}</p>`}
        ${links && html`<small>${links}</small>`}
        ${open === c.id && html`<div class="more"><p>${c.abstract}</p><div class="row">${c.url && html`<a class="link" href=${c.url} target="_blank">Open the paper</a>`}${c.verdict && (c.verdict === "out" ? html`<button class="link" onClick=${() => api.verdict(thread.id, c.id, "keep").catch(tell)}>Keep it after all</button>` : html`<button class="link" onClick=${() => api.verdict(thread.id, c.id, "out").catch(tell)}>Leave it out</button>`)}</div></div>`}</div></li>`; })}
      ${data && !list.length && html`<li class="soft">${words ? "None of these papers has all those words." : "There are no papers here."}</li>`}${list.length > much && html`<li><button class="link" onClick=${() => setMuch(much + PAGE)}>Show ${Math.min(PAGE, list.length - much)} more of ${list.length}</button></li>`}</ul>
    <div class="found-foot"><span class="soft">${picks.length ? `${picks.length} ticked${picks.length > AT_ONCE ? `. Add at most ${AT_ONCE} at a time.` : "."}` : "Each paper you add is read closely, which uses your Claude plan."}</span>${picks.length > 0 && html`<button class="link" onClick=${() => setTicked(new Set())}>Clear</button>`}<button class="button main" disabled=${!picks.length || picks.length > AT_ONCE || thread.busy || !ready} onClick=${add}>Add to the table</button></div></div>`;
}
/** The rules for a wide search. Claude suggests them and the reader decides. */
export function Widen({ thread, open, close, suite, begun }) {
  const [rules, setRules] = useState(null), [size, setSize] = useState(150), lines = (s) => s.split("\n").map((x) => x.trim()).filter(Boolean), { tell } = suite;
  useEffect(() => {
    if (!open) return; let on = true; setRules(null);
    const set = (r) => on && setRules({ include: r.include.join("\n"), exclude: r.exclude.join("\n"), queries: r.queries.join("\n") });
    api.found(thread.id).then(async (d) => { if (d.wide) return set(d.wide); set(await api.suggestRules(thread.id)); }).catch((e) => { if (on) { tell(e); close(); } });
    return () => { on = false; };
  }, [open, thread.id]);
  const go = async (e) => { e.preventDefault(); try { await api.searchWidely(thread.id, { include: lines(rules.include), exclude: lines(rules.exclude) }, lines(rules.queries), size); close(); begun(); } catch (x) { tell(x); } };
  const box = (k, label, hint, rows) => html`<label class="area"><span>${label}</span><small class="soft">${hint}</small><textarea rows=${rows} value=${rules[k]} onInput=${(e) => setRules({ ...rules, [k]: e.target.value })}></textarea></label>`;
  return html`<${Modal} open=${open} close=${close} label="Search more widely"><h2>Search more widely</h2><p>The app gathers papers from several searches and from the citations of the studies in your table. Claude then judges each title and abstract by your rules. Nothing joins the table until you add it.</p>
    ${!rules ? html`<p class="working" role="status"><span class="pulse"></span><span>Suggesting rules for your question</span></p><div class="row"><button class="button" onClick=${close}>Cancel</button></div>` : html`<form onSubmit=${go}>${box("include", "A paper must meet each of these rules", "One rule on each line.", 3)}${box("exclude", "Leave a paper out if it meets one of these", "One rule on each line. This may stay empty.", 2)}<details><summary>Searches it will run</summary>${box("queries", "Searches", "One on each line, two to four words each. Every word must appear in a paper.", 4)}</details>
      <label class="field"><span>Papers to judge<small>More papers find more, take longer and use more of your Claude plan.</small></span><select value=${size} onChange=${(e) => setSize(Number(e.target.value))}><option value="60">Up to 60</option><option value="150">Up to 150</option><option value="300">Up to 300</option></select></label>
      <div class="row"><button class="button main" disabled=${!(lines(rules.include).length + lines(rules.exclude).length) || !lines(rules.queries).length}>Search and judge</button><button type="button" class="button" onClick=${close}>Cancel</button></div></form>`}<//>`;
}
