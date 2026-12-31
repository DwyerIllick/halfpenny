# How this interface is put together

Plain JavaScript modules and CSS, loaded as they are. There is no build step. `shell/preact.js` provides `html` (JSX-like templates), `render` and the hooks.

| File | What it holds |
|---|---|
| `app.js` | The window: tabs, panels, chart controls, saved layout, settings that belong to this app |
| `chart.js` | The canvas chart: drawing, highlighting, zooming. `createChart(element, callbacks)` returns `set`, `x`, `width`, `summary`, `select`, `biggest`, `zoomTo`, `destroy` |
| `timeline.js` | Dated causes below the chart |
| `keys.js` | Steps for getting free data keys, and the part of Settings about prices |
| `reader.js` | Written answers and follow-up questions |
| `sidebar.js` | Search, saved markets, past questions |
| `format.js` | Prices, dates and time zones |
| `style.css` | This app's styles. Colors and type are variables at the top of `shell/shell.css` |
| `shell/kit.js` | Top bar, resizable panels, saved layout, settings state |
| `shell/conversation.js`, `shell/layout.css` | Answers, the follow-up box, past questions, and their styles |
| `shell/` | Also Settings, Customize, icons and markdown. All of it is shared with the other apps |

## Calls the interface can make (`window.suite`)

All return promises unless noted. The interface can't reach the internet or files any other way.

- `ready()` must be called once at startup, or the app treats the change as broken.
- `tabs()` returns `[{id, ready, years}]`. `ready` is false when a tab still needs a key. An edition without stock prices has no `stocks` tab, but old conversations can still be about one. `search(tab, text)` returns instruments `{tab, id, name, symbol, unit, note?, every?}`. `every` is `day`, `week` or `month` when prices exist only that often. `unit` is `usd` or `probability` (0 to 1).
- `candles(instrument, from, to)` returns `{candles: [{t, o, h, l, c, v}], step, from, to, quality, source}`. Times are unix seconds. The candle size is chosen to suit the span. `source` is `{name, url, notice?, restricted?}`, and its name must stay visible next to the chart, because the sources require that.
- `session(instrument)` returns `[from, to]` of the last day the stock exchange was open.
- `explain({instrument, from, to, viewFrom, viewTo, question, shown: {open, close}})`, `again(threadId)`, `ask(threadId or null, question)`, `stop(threadId)`. These use the owner's Claude plan, so call them only when the owner asks.
- `threads()`, `thread(id)`, `deleteThread(id)`, `onThread(callback)`, `onUsage(callback)`. The last two return an unsubscribe function.
- `settings()`, `saveSettings({thinking, zone, watch, claudeReads})`, `saveKeys({name: key})` with the names in `settings().sources`, `claude()`, `customize.*`.

Personalization: `editPreferences(request)` returns `{changed, preferences, note, before}`, `instructions()` returns `[{title, when, text}]` with the exact text Claude gets, and `onPreferences(callback)` reports a change made in a chat. Keep the Personalization tab, so the owner can always see and undo what was remembered.
- `connectClaude()` opens a window that installs Claude Code if needed and signs the owner in. Call it only when the owner presses a button. `shell/shell.js` exports `useConnect` for that.
- `shell/os.js` says which system this is: `WIN`, `PC` ("PC" or "Mac") and `SYSTEM`. Words for keys and settings differ between the two.

## What Claude can do in the window

While it answers, Claude can use the app: open a chart, highlight a stretch, save a market and so on. `usePerform({...})` in `app.js` holds one function for each of these: `look`, `show`, `highlight`, `save`, `open` and `explain`. Keep their names and what they return. Each waits for its turn and stops when the reader has used the chart since asking, which `touch()` records. Call `touch()` in anything new the reader can do with the chart.

An answer with `gone: true` was left out when the app closed, because its prices may not be stored. `reader.js` says so and offers to explain the move again.
