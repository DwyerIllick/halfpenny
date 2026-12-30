# How this interface is put together

Plain JavaScript modules and CSS, loaded as they are. There is no build step. `shell/preact.js` provides `html` (JSX-like templates), `render` and the hooks.

| File | What it holds |
|---|---|
| `app.js` | The window: panels, saved layout, the start page, settings that belong to this app |
| `table.js` | The table of studies: columns, sorting, hiding, adding a column or a PDF, exporting |
| `details.js` | One study with the passage behind each entry, and copying its citation |
| `answer.js` | Written answers and follow-up questions. `[P3]` in an answer becomes a link to that paper |
| `format.js` | Names, sort orders, and what each type of study means |
| `style.css` | This app's styles. Its colors are variables on the first line |
| `shell/` | Top bar, panels, conversation, Settings, Customize, icons and markdown, shared with the other apps |

## Calls the interface can make (`window.suite`)

All return promises unless noted. The interface can't reach the internet or files any other way.

- `ready()` must be called once at startup, or the app treats the change as broken. `useSuite` does it.
- `ask(threadId or null, question)` starts a question, or a follow-up when given an id. `finishAnswer(threadId)`, `readRest(threadId)` reads papers that were left unread. `addColumn(threadId, description)` and `addPdf(threadId)` add to the table. These use the owner's Claude plan, so call them only when the owner asks. `stop(threadId)` stops any of them.
- `removeColumn(threadId, columnId)`, `hide(threadId, paperId, true or false)`.
- `cite(threadId, paperId, "apa" or "mla")` returns text with `*asterisks*` around italics. `exportTable(threadId, "csv" or "bibtex", [paperIds in order])` opens a save window and returns the file name, or null.
- `threads()`, `thread(id)`, `deleteThread(id)`, `onThread(callback)`, `onUsage(callback)`. The last two return an unsubscribe function.
- `settings()` includes `hasKey`. `saveSettings({thinking})`, `saveKey(key)`, `removeKey()`, `claude()`, `customize.*`.

A thread is `{id, title, busy, claim, items, papers, columns, progress, problem, search, strength}`. A paper is `{id, title, authors: [{family, given}], year, venue, url, abstract, read: "none"|"abstract"|"full", state, retracted, preprint, hidden, own, cited, cells}`. `cells[columnId]` is `{value, quotes: [{text, before, after, from, section}], label?, n?}`, `null` when nothing was found, and missing when the paper hasn't been read for that column. Never show a guess where a cell is `null`.

Personalization: `editPreferences(request)` returns `{changed, preferences, note, before}`, `instructions()` returns `[{title, when, text}]` with the exact text Claude gets, and `onPreferences(callback)` reports a change made in a chat. Keep the Personalization tab, so the owner can always see and undo what was remembered.
- `connectClaude()` opens a window that installs Claude Code if needed and signs the owner in. Call it only when the owner presses a button. `shell/shell.js` exports `useConnect` for that.
- `shell/os.js` says which system this is: `WIN`, `PC` ("PC" or "Mac") and `SYSTEM`. Words for keys and settings differ between the two.
