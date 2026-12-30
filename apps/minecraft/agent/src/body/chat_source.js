// Works out who really said a line of chat. mineflayer's own chat event reads the name out of the text, and
// text can be made to look like another player ("/me", a server's broadcast, a renamed item in a death message).
// The server marks real player chat with the sender's id, so that is what is believed.

// The kind of message, by its name or by the English pattern newer versions send in its place.
const SPOKEN = new Set(['chat.type.text', '<%s> %s', 'chat.type.team.text', '%s <%s> %s']);
const WHISPER = new Set(['commands.message.display.incoming', '%s whispers to you: %s']);
const LINE = /^(?:(?:\([^)]{1,15}\)|\[[^\]]{1,15}\]|<[^>]{1,15}>)\s?){0,3}<?(\w{1,16})>?\s?(?:[>:»]\s?|\s)(.+)$/s;

const text = (part) => part == null ? '' : typeof part === 'string' ? part : part.toString();

/**
 * @param {object} said - {message: a chat message object, position: 'chat'|'system'|..., sender: uuid or null}
 * @param {object} known - {nameOf(uuid), online(name), marked: whether this server has ever marked a sender}
 * @returns {{name: string, text: string, whisper: boolean} | null}
 */
export function readChat({ message, position, sender }, { nameOf, online, marked }) {
    if (position === 'game_info' || !message) return null;
    const key = message.translate ?? null, parts = message.with ?? [];
    const marking = sender && !/^0{8}-?0{4}-?0{4}-?0{4}-?0{12}$/.test(sender) ? nameOf(sender) : undefined;
    if (sender && marking === undefined && !/^[0-]+$/.test(sender)) return null;
    if (key) {
        // The server put this together itself: the name and the words are separate parts, so a player's words can
        // not pass for the name. "/me", "/say", command output and death messages are other kinds, and not speech.
        const whisper = WHISPER.has(key);
        if ((!whisper && !SPOKEN.has(key)) || parts.length < 2) return null;
        const name = marking ?? text(parts.at(-2)).trim();
        return online(name) || marking ? { name, text: text(parts.at(-1)).trim(), whisper } : null;
    }
    // Chat rewritten by a server's plugins arrives as one piece of text. With a sender, the name has to agree.
    const line = LINE.exec(message.toString());
    if (!line) return null;
    if (marking) return line[1].toLowerCase() === marking.toLowerCase() ? { name: marking, text: line[2].trim(), whisper: false } : null;
    // A server that marks its players' chat has no reason to send some of it unmarked.
    return !marked && online(line[1]) ? { name: line[1], text: line[2].trim(), whisper: false } : null;
}
