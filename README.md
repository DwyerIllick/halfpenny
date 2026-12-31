# The code of the Halfpenny apps

This is the code the downloads on the [Halfpenny website](https://dwyerillick.github.io/halfpenny/) are built from. It is here so that anybody can check what the apps do.

| Folder | App |
|---|---|
| [`apps/keep-awake`](apps/keep-awake) | Keep Awake |
| [`apps/second-look`](apps/second-look) | Second Look |
| [`apps/dictation`](apps/dictation) | Dictation |
| [`apps/minecraft`](apps/minecraft) | Companion for Minecraft |
| [`apps/markets`](apps/markets) | Markets |
| [`apps/filings`](apps/filings) | Filings |
| [`apps/papers`](apps/papers) | Papers |

## Where to look

- `src/main.ts` in an app's folder is where it starts. It does everything that reaches outside the app's own window. `ui` is the window itself.
- [`packages/engine`](packages/engine/src) finds and runs Claude Code, the program made by Anthropic that you sign in to yourself. The apps never see your login.
- [`packages/desktop`](packages/desktop/src) and [`packages/shell-ui`](packages/shell-ui) are the window, the settings and the look that all apps share.
- Keep Awake changes settings of your computer. [`src/power.ts`](apps/keep-awake/src/power.ts) is all it does to sleep, and [`src/hooks.ts`](apps/keep-awake/src/hooks.ts) is all it does to Claude Code's settings.

- [`packages/research`](packages/research/src) holds instructions for Claude that Markets and Filings share, and [`packages/market-data`](packages/market-data/src) is where Markets gets its prices. The code for a source of stock prices called Tiingo is there, but it isn't part of the released app.

## Building an app yourself

You need Node 22. Run `npm install` here, and once more in `apps/minecraft/agent` for Companion. Then run `npm run package:mac` on a Mac or `npm run package:win` on Windows in the app's folder. The result appears in its `release` folder. It won't have the same SHA-256 code as the download, because the packaging adds dates and signatures.

`npm test` runs the tests. A few need sample documents that belong to other people, which aren't included.

The work of others that the apps contain is listed, with its licenses, in each app's `LICENSES` file.
