# How this interface is put together

Plain JavaScript modules and CSS, loaded as they are. There is no build step. `shell/preact.js` provides `html` (JSX-like templates), `render` and the hooks.

| File | What it holds |
|---|---|
| `app.js` | The window: tabs, and which page is showing |
| `home.js` | Status line, history list, the text being read |
| `setup.js` | First-run steps and permissions, one at a time |
| `practice.js` | The lesson at the end of the setup and the practice box on Home. Both use the real key. Nothing in them is pasted or kept |
| `files.js` | Dropping audio files on the window, the drop spot, and the files being written down |
| `how.js` | The page that explains what happens on this Mac and what needs Claude |
| `lists.js` | Dictionary and snippets pages |
| `styles.js` | Writing style for each kind of app |
| `options.js` | This app's part of Settings |
| `words.js` | Names of keys, styles and models, and date formats |
| `indicator.html`, `indicator.js` | The small floating indicator. It is 440 by 64 points and can't be clicked |
| `style.css` | This app's colors and styles. Shared ones are in `shell/shell.css` and `shell/layout.css` |
| `shell/` | Top bar, panels, Settings, Customize and icons, shared with the other apps |

## Calls the interface can make (`window.suite`)

All return promises unless noted. The interface can't reach the internet, the microphone, the keyboard or files any other way.

- `ready()` must be called once at startup, or the app treats the change as broken. `useSuite` does it.
- `status()` and `onStatus(callback)`: `{loaded, loading, trouble, permissions: {mic, keys}, download: {model, bytes} or null, models: {fast, accurate: {size, here}}, claudeToday, resting, ready, listening}`. `mic` is `granted`, `denied`, `restricted` or `ask`.
- `history(search)` returns short entries `{id, when, text, app, what, went}`. `entry(id)` returns one in full, with `raw` (what was heard), `text`, `by`, `note`, `seconds`, `tookMs`. `deleteEntry(id)`, `clearHistory()`, `showAudio(id)`, `onEntry(callback)`.
- `room(small)` makes the window small for the setup (`true`) or gives it its normal size (`false`).
- `copy(text)`, `toggle()` starts or ends a long recording.
- `practiceOpen(true or false)` says whether practice is on screen, so the key's text goes there. `cancelPractice()` drops a try. `onPractice(callback)` gets `{raw, local, text, by, note, tookMs, long}`, `onTap(callback)` says there was one short press, and `onNote(callback)` gets a message about something that went wrong. The setting `learned` is true once the lesson is done.
- `addFiles(files)` takes the `File` objects from a drop, and only those. `chooseFiles()` opens a file window. `status().files` lists files on their way: `{id, name, state, part, why}`, where `state` is `waiting`, `listening`, `tidying`, `done` or `failed`. `removeFile(id)` stops or dismisses one. `onWritten(callback)` gets `{id, name}` when a text is ready, and `entry(id)` returns it with `what: "file"` and `file`, its name.
- `words()`, `saveWords([{word, heard: []}])`, `snippets()`, `saveSnippets([{say, text}])`. Saving returns the list as it was stored.
- `getModel("fast" or "accurate")`, `stopModel()`, `removeModel(name)`.
- `askPermission("mic" or "keys")`, `openPermission("mic" or "keys")`. Call these only when the owner presses a button.
- `settings()`, `saveSettings({cleanup, tidy, dictateKey, commandKey, model, keep, saveAudio, login, line, styles})`. `cleanup` is `ask`, `local` or `claude`. Set it to `claude` only when the owner chooses it.
- For the indicator: `indicator()`, `onIndicator(callback)`, `onLevel(callback)` with the loudness from 0 to 1.
- `claude()`, `onUsage(callback)`, `customize.*`.
- `connectClaude()` opens a window that installs Claude Code if needed and signs the owner in. Call it only when the owner presses a button. `shell/shell.js` exports `useConnect` for that.
- `shell/os.js` says which system this is: `WIN`, `PC` ("PC" or "Mac") and `SYSTEM`. Words for keys and settings differ between the two.
