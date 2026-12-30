# How this interface is put together

Plain JavaScript modules and CSS, loaded as they are. There is no build step. `shell/preact.js` provides `html` (JSX-like templates), `render` and the hooks.

| File | What it holds |
|---|---|
| `app.js` | The window: the moon, the status, the two boxes, the help, and this app's part of Settings |
| `setup.js` | The first steps, one at a time |
| `words.js` | What the window says in each situation, and the text of the help |
| `moon.js`, `awake.svg`, `asleep.svg` | The moon in the window |
| `style.css` | This app's colors and styles. Shared ones are in `shell/shell.css` and `shell/layout.css` |
| `awake.png`, `asleep.png`, `*Template.png`, `tray-*.png` | Pictures for the Dock, the menu bar and the Windows taskbar |
| `shell/` | Top bar, Settings, Customize and icons, shared with the other apps |

## Calls the interface can make (`window.suite`)

All return promises unless noted. The interface can't change the computer any other way.

- `ready()` must be called once at startup, or the app treats the change as broken. `useSuite` does it.
- `status()` and `onStatus(callback)`: `{auto, manual, sessions, wanted, lid: {held, ours, permission}, hooks, ready}`. `wanted` means this app wants the computer awake. `lid.held` means it stays awake with the lid closed, and `lid.ours` that this app asked for it. `lid.permission` is `ok`, `ask` or `none` (no lid). `hooks` is `ok`, `missing`, `off` or `unreadable`.
- `setAuto(true or false)` is the first box, `setManual(true or false)` the second. The second can be turned on only while the first is off.
- `allowLid()` makes macOS ask for the owner's password and returns whether it was given. Call it only when the owner presses a button.
- `finishSetup()` ends the first steps. `removeSetup()` undoes everything the app set up and closes it.
- `settings()`, `saveSettings({login})`.
- `claude()`, `customize.*`.
- `shell/os.js` says which system this is: `WIN`, `PC` ("PC" or "Mac") and `SYSTEM`.
