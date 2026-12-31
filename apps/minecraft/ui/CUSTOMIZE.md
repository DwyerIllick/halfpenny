# How this interface is put together

Plain JavaScript modules and CSS, loaded as they are. There is no build step. `shell/preact.js` provides `html` (JSX-like templates), `render` and the hooks.

| File | What it holds |
|---|---|
| `setup.js` | The small window: connecting Claude, signing the companion in, finding its world, and what went wrong |
| `version.js` | The Minecraft version and the translator, in Settings |
| `app.js` | The window: when to show the setup or the full view, pages, panels, saved layout, everything the companion reports, settings that belong to this app |
| `translator.js` | The button and progress bar for the optional translator that joins worlds newer than the companion plays itself |
| `view.js` | Middle: status, live view, health, task and inventory |
| `activity.js` | Right panel: chat, actions and reasoning, and the box to tell it something |
| `character.js` | The Personality and Permissions pages |
| `skills.js` | The Skills page |
| `words.js` | Turns the game's values into words |
| `style.css` | This app's colors (first line) and styles |
| `shell/` | Top bar, resizable panels, Settings, Customize and icons, shared with the other apps |

Keep the notice in Settings that this is not an official Minecraft product.

## Calls the interface can make (`window.suite`)

All return promises unless noted. The interface can't reach the internet or files any other way.

- `ready()` must be called once at startup, or the app treats the change as broken.
- `now()` returns `{status, log, state, use, worlds, lanProblem, account, versions, newest}`, the current value of everything the events below report. `account` is `{name, id}` or null.
- `wake(place)` sends the companion to a world, also when it is in another one. `place` is `{kind: "lan" or "server", host, port?, name?}` or `{kind: "realm", realm, name}`. `sleep()` takes it out.
- `tell(text)` tells it something, `stopTask()` stops what it is doing, `forget()` erases its memory of the world it is in.
- `signIn()` starts Microsoft's sign-in and ends when it is done. `cancelSignIn()`, `signOut()`, `openPage("sign-in")`, `realms()` returns `{realms: [{id, name, owner, open}], invitations: [{id, name, owner}]}`.
- `skills()` returns `[{name, description, author, origin, kind: "code" or "builtin", enabled, runs, worked, needsWork, changed}]`. `skill(name)` returns `{info, code, params, examples, effects, problem}`. `turnSkill(name, on)`, `deleteSkill(name)`.
- `findHere()` returns open worlds on this Mac as `[{name, host, port, version}]`. `check(place)` tests a connection without joining and returns `{steps: [{ok, text}], trouble, version}`. `report()` returns text for a problem report. `acceptInvitation(id)` accepts a Realm invitation from `realms()`, which returns `{realms, invitations}`.
- `room(small)` makes the window small for the setup (`true`) or gives it its normal size (`false`).
- `resumeClaude()` ends a pause after the plan's limit was reached.
- `settings()`, `saveSettings({gameVersion, preferences, account, offlineName, personality, permissions, view, hourly, recent, thinking, webSearch})`, `claude()`, `customize.*`. Permissions are enforced outside the interface. `webSearch` (true or false) says whether it may look things up on the web.
- `status.phase` is `asleep`, `waking`, `awake` or `waiting`. While `waiting`, `status.retryAt` is the time of the next attempt, or null when it waits for a world on the network to be opened again.

Each of these takes a callback and returns an unsubscribe function: `onStatus`, `onLog` (one entry), `onState` (each second, or null), `onFrame` (a picture as a data URL, or null), `onClaudeUse`, `onWorlds`, `onSignIn` (`{code, page, until}` or null), `onSkills`, `onUsage`.

Personalization: `editPreferences(request)` returns `{changed, preferences, note, before}`, `instructions()` returns `[{title, when, text}]` with the exact text Claude gets, and `onPreferences(callback)` reports a change made in a chat. Keep the Personalization tab, so the owner can always see and undo what was remembered.
- `connectClaude()` opens a window that installs Claude Code if needed and signs the owner in. Call it only when the owner presses a button. `shell/shell.js` exports `useConnect` for that.
- `shell/os.js` says which system this is: `WIN`, `PC` ("PC" or "Mac") and `SYSTEM`. Words for keys and settings differ between the two.
