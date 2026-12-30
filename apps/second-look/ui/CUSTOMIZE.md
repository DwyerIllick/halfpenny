# How this interface is put together

Plain JavaScript modules and CSS, loaded as they are. There is no build step. `shell/preact.js` provides `html` (JSX-like templates), `render` and the hooks.

| File | What it holds |
|---|---|
| `app.js` | The window: which chat is open, drafts, keyboard shortcuts, settings that belong to this app |
| `chat.js` | One conversation: questions, first answers, second answers, sources, research steps, Copy, Edit, Look deeper |
| `composer.js` | The question box: attached files, the research switch, the thinking level, Send and Stop |
| `sidebar.js` | Past chats: search, rename, delete |
| `markdown.js` | Turns an answer's markdown into page elements |
| `icons.js` | Icons that only this app uses |
| `style.css` | This app's colors, at the top, and its layout. `--read` is the reading size |
| `shell/kit.js` | Top bar, resizable panels, saved layout, settings state |
| `shell/` | Also Settings, Customize, shared icons and styles, used by the other apps too |

## A chat
`{id, title, when, busy, items}`. Items are in the order they are read:
- `{type: "question", text, research, when, files?: [{id, name, chars, pages?, cut}]}`
- `{type: "answer", phase: "first" | "second", text, status: "working" | "done" | "stopped" | "error", activity: [step], error?, errorKind?}`

A first answer that has no second one says why in `skipped`: `"simple"` or `"off"`. A second answer has `sources: [{url, label, opened}]` and `removed`, the number of links taken out because they matched no page from the research.
The first answer always stays on screen as it is, and the second always goes below it.

## Calls the interface can make (`window.suite`)

All return promises unless noted. The interface can't reach the internet or files any other way.

- `ready()` must be called once at startup, or the app treats the change as broken. `useSuite` does it.
- `ask(threadId or null, text, {research, files: [id]})`, `resend(threadId, text)` replaces the last question and its answers, `deepen(threadId, question.when)` writes or rewrites the second answer, `stop(threadId)`. These use the owner's Claude plan, so call them only when the owner asks.
- `attach(name, Uint8Array)` reads a text file or PDF and returns `{id, name, chars, pages?, cut}`. Pictures are refused.
- `threads()` returns `[{id, title, when, busy}]`, `thread(id)`, `renameThread(id, title)`, `deleteThread(id)`, `findThreads(text)` returns `[{id, snippet}]`.
- `onThread(callback)` gets the whole chat each time it changes, and `onUsage(callback)`. Both return an unsubscribe function.
- `settings()`, `saveSettings({thinking})`, `claude()`, `customize.*`.

Personalization: `editPreferences(request)` returns `{changed, preferences, note, before}`, `instructions()` returns `[{title, when, text}]` with the exact text Claude gets, and `onPreferences(callback)` reports a change made in a chat. Keep the Personalization tab, so the owner can always see and undo what was remembered.
- `connectClaude()` opens a window that installs Claude Code if needed and signs the owner in. Call it only when the owner presses a button. `shell/shell.js` exports `useConnect` for that.
- `shell/os.js` says which system this is: `WIN`, `PC` ("PC" or "Mac") and `SYSTEM`. Words for keys and settings differ between the two.
