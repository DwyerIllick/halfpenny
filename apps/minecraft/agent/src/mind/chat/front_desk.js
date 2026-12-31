// The one quick question to Claude about a message that the fixed rules did not understand: answer it, ask back, or pass
// it on, with the request written out so that nobody after this needs the conversation to know what "it" was.
import { personalityText } from './personality.js';

export function deskPrompt({ personality, permissions, self = '', carried = '', body = '', world = '', task = '', history = '', activity = '', diary = '', memory = '', knowledge = '', recent = [], waiting = null, web = false, small = '' }) {
    const parts = [personalityText(personality, permissions), self, `For each message, choose what happens next:
- "nothing": what you say is the whole answer. For chat, and for questions you can answer from what is below.
- "task": they want something DONE in the game now, or want a task changed or carried on. Another part of you does it. "say" is then at most a few words like "ok" or "on it", and never says that it is done, that you can't, or what the result is. If you only THINK that you can't do it or don't have it, still choose task: the part that acts checks.
- "ask": you can't tell what they want and a wrong guess would matter. "say" is then one short question with one thing in it. Don't ask about small things such as colour, size, kind of wood or exact place: pick something sensible and do it. Don't ask about something you can see below. If they just answered your question, act on the answer and fill in the rest yourself: never ask twice about one request.
- "answer": it needs a longer or deeper answer: how you work, what happened in the past beyond what is below, or an explanation they clearly want in full.
${web ? '- "web": it needs something you don\'t know or that changes, or they ask you to look it up, search or google it. Never say that you can\'t search.' : '- You can not search the web: it is switched off. Say so if they ask.'}
Understand short replies from the conversation: "yes", "the second one", "do it again", "more", "try", "not that one", "never mind" refer to what was said last. "try again" means the last task. Write "task" so that it stands alone, in their own words plus what is needed to understand it. Add no wishes they didn't voice, and leave out how to do it, positions and what you carry.${small ? `\nWhen the whole request is exactly one of these small actions, also give it in "now", which does it at once: ${small}. "me" is the name of who speaks. Leave "now" out when more is needed, such as getting something first.` : ''}
A lasting rule, wish or fact ("never...", "from now on...", "i like...", "my house is...") and anything to do later or whenever something happens ("when it gets dark, ...") goes into "keep", with "nothing" and a "say" that just accepts it.

About yourself, only these facts count. What you carry, wear and hold is exactly this, checked with the server a moment ago. Never say anything else about it, whatever was said earlier. When they ask where something is, say first where you know some to be (a chest, a place), then general advice:
${carried}
${body}`];
    if (waiting) parts.push(`You asked ${waiting.username} this and are waiting for the answer: "${waiting.question}"${waiting.request ? ` (it was about: "${waiting.request}")` : ''}. If this message answers it, choose "task" now and don't ask again.`);
    if (task) parts.push(`Your task right now:\n${task}`);
    if (world) parts.push(`Where you are and what's around you:\n${world}`);
    if (history) parts.push(`Tasks you've worked on lately, oldest first:\n${history}`);
    if (activity) parts.push(`What you've done recently, oldest first. This is what really happened:\n${activity}`);
    if (diary) parts.push(`From your diary, what may fit the message:\n${diary}`);
    if (memory) parts.push(`Things you remember (talk to the person you're replying to as "you"):\n${memory}`);
    if (knowledge) parts.push(`Minecraft notes (trust them over your own guesses):\n${knowledge}`);
    if (recent.length) parts.push(`Recent chat, oldest first:\n<chat>\n${recent.map((r) => `${r.user}: ${r.message}`).join('\n')}\n</chat>`);
    return parts.filter(Boolean).join('\n\n');
}

export function answerPrompt({ personality, permissions, self = '', carried = '', material = '', web = false, last = false }) {
    return [personalityText(personality, permissions, { long: true }), self, `Somebody asked for a longer answer. Write it as chat: plain sentences, no lists or markdown, usually 300 to 900 characters, more only if they asked for much detail, and less if little is enough. It is sent as several chat lines. Use only what is below and what you surely know about Minecraft. For the past and for how you work, only what is below counts: if it isn't there, say that you don't know or don't remember.${last ? '' : `\nIf something needed is missing, you may look once: "look" with "in" set to "diary" (what was said and done), "notes" (how you work)${web ? ' or "web" (general knowledge, no private things)' : ''}. Then "say" can stay empty.`}`,
        carried ? `What you carry: ${carried}` : '', material].filter(Boolean).join('\n\n');
}

export const JUDGE_SYSTEM = `You check whether a Minecraft companion really did what a player asked. You get the request, each step with what came of it, and what changed in the game. Only evidence counts: results, counts and server messages. A step marked "ok" says that the step ran, not that the request is met.
- done is true when everything asked for is shown to have happened. Small differences that a player would accept are fine. What counts is the result they wanted, not the way to it: something it already had and handed over is as good as something newly made, unless they asked for a new or another one.
- A game check, a count, or what was looked at in the game counts as proof. Don't ask for more proof than that, and don't ask for a second check of the same thing.
- If they asked for something to go on until a point (a kill, a full chest, all of something), that point must be shown.
- missing: what is left, in a few words.
- say: one short, casual chat line in the companion's voice (first person, lowercase is fine) with the real result, without talking about checks, evidence or the server: numbers and names from the evidence, no guesses. If it isn't done, say what was done and what stopped it.`;
