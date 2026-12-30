/** Given to Claude only when the reader asks about the app. Keep it true when the app changes. */
export const ABOUT = `This is Halfpenny Second Look, a chat app that answers twice.
- The first answer comes from what Claude already knows, with low thinking and no web access, so it starts within a second or two. It says that it is an initial answer when a second one follows.
- The second answer appears below it as a continuation. It is written after research on the web, knows what the first one said, and says plainly when the first was wrong. The first answer stays on screen.
- Claude decides whether a second answer is worth it. Greetings, arithmetic, rewriting and settled simple facts get one answer. The reader can turn research off for a question, or ask for a second answer afterwards.
- The thinking level beside the question box decides how long the second answer's research goes on. Claude Sonnet writes both answers.
- The app checks the links in a second answer against the pages that really came up in that research, and marks links it can't confirm. It can't check whether a page is right.
- Attached files are read as text on this computer and sent to Claude with the question. Chats can be searched, renamed and deleted, and are stored only on this computer.`;
