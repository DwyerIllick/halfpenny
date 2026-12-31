# How this interface is put together

Plain JavaScript modules and CSS, loaded as they are. There is no build step. `shell/preact.js` provides `html` (JSX-like templates), `render` and the hooks.

| File | What it holds |
|---|---|
| `app.js` | The window: panels, the bar above the report, the question box, saved layout, settings that belong to this app |
| `sidebar.js` | Company search, the list of reports, saved companies, recently opened reports, past questions |
| `document.js` | The report itself. `createDocument(element, {select, place, jump, hand})` returns `show`, `go`, `passage`, `marks` (passages Claude highlighted), `find`, `step`, `place`, `keep` (holds the place when the letters change size), `clearCited`, `position`, `restore` |
| `match.js` | Finding quoted or searched words inside a paragraph |
| `changes.js` | "What changed": differences from the earlier report, together or side by side |
| `figures.js` | The table of key figures over the years |
| `answers.js` | Explanations, their quotes, and the parts of the report that were read |
| `contact.js` | The email address SEC (the US Securities and Exchange Commission) asks for |
| `style.css` | This app's colors and styles |
| `shell/kit.js` | Top bar, resizable panels, saved layout, settings state |
| `shell/conversation.js`, `shell/layout.css` | Answers, the follow-up box, past questions, and their styles |
| `shell/` | Also Settings, Customize, icons and markdown. All of it is shared with the other apps |

A report is a list of blocks. Each has `k` (`p` paragraph, `h` heading, `li` list item, `t` table, `pre` typewriter text, `img` a left-out picture), `html`, which is already cleaned, and `text`. Block numbers are positions in that list, and passages, sections and quotes all use them. Each block's element has its number in `data-i`.

Links in answers that start with `https://filing.invalid/` are checked quotes: a letter for the report, then the block number, then the number of the quote in `cites`. `c` is the report a conversation is about and `e` the one from a year earlier. Other letters are in the conversation's `docs`, as `{filing, doc, company, title}`. Keep the wording that says when a quote was not found.

An answer can also have `marks`, a list of `{side, from, to, text, why}` for the passages Claude highlighted, and `needs: "contact"` when it has to ask for the SEC contact email, so keep the button for that.

## What Claude can do on screen

`usePerform({...})` in `app.js` holds one function for each thing Claude may do in the window: `screen`, `refresh`, `open`, `mark`, `clear`, `find`, `changes`, `figures`, `back` and `layout`. The main program calls them while Claude answers and waits for what they return. `screen` describes what the reader sees. The others get `{thread, ...}` and return `{shown: true}` or `{shown: false, why}`. Keep all of them when you change the interface, or Claude can no longer open reports or highlight passages. They do nothing when the reader has moved to another conversation or report (`took`), so that Claude never pulls the page away from someone who is reading.

## Calls the interface can make (`window.suite`)

All return promises unless noted. The interface can't reach the internet or files any other way.

- `ready()` must be called once at startup, or the app treats the change as broken.
- `searchCompanies(text)` returns `[{cik, symbol, name}]`. `cik` is SEC's number for a company.
- `company(cik, older?)` returns `{cik, name, symbol, industry, filings, more}`. Pass a kind (`annual`, `quarterly`, `news`, `main` for the first two, `all`) as `older` to load more of that kind.
- `openFiling(filing, attachment?)` returns `{filing, doc, company, title, about, group, event, blocks, outline, sections, source, page}`.
- `findFiling(cik, accession)`, `attachments(filing)`, `figures(cik)`, which gives null when a company has no labelled figures.
- `compare({filing, doc, section})` or `compare({filing, doc, from, to})` returns `{earlier, earlierTitle, title, matched, counts, changes}`. `ops` in a change is a list of `[kind, text]`: 0 kept, 1 added, -1 removed.
- `explain({filing, doc, from, to, text, question})`, `askReport({filing, doc, question})`, `explainChanges({filing, section or from and to, question})`, `ask(threadId or null, question)`, `retry(threadId, n)`, `stop(threadId)`. `retry` finishes answer number `n` in the thread after a plan limit or an error, keeping what was already written, so keep its button. These use the owner's Claude plan, so call them only when the owner asks.
- `threads()`, `thread(id)`, `deleteThread(id)`, `onThread(callback)`, `onUsage(callback)`. The last two return an unsubscribe function.
- `settings()`, `saveSettings({thinking, saved, recent})`, `saveContact(email)`, `clearDownloads()`, `claude()`, `customize.*`.

Personalization: `editPreferences(request)` returns `{changed, preferences, note, before}`, `instructions()` returns `[{title, when, text}]` with the exact text Claude gets, and `onPreferences(callback)` reports a change made in a chat. Keep the Personalization tab, so the owner can always see and undo what was remembered.
- `connectClaude()` opens a window that installs Claude Code if needed and signs the owner in. Call it only when the owner presses a button. `shell/shell.js` exports `useConnect` for that.
- `shell/os.js` says which system this is: `WIN`, `PC` ("PC" or "Mac") and `SYSTEM`. Words for keys and settings differ between the two.
