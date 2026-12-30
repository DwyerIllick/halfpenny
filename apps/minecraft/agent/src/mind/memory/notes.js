// Picks durable facts about a player out of what they say to the bot. Regex only: cheap and predictable.
const VERB = { love: 'loves', like: 'likes', hate: 'hates', prefer: 'prefers', enjoy: 'enjoys', "can't stand": "can't stand", 'cant stand': "can't stand", 'dont like': "doesn't like", "don't like": "doesn't like" };

const PATTERNS = [
    [/\bcall me ([a-z0-9_ ]{2,20}?)(?:[.!,]|$)/i, (m) => `wants to be called ${m[1].trim()}`],
    [/\bmy fav(?:ou?rite)? ([a-z ]{2,20}?) is ([a-z0-9_ ]{2,30}?)(?:[.!,]|$)/i, (m) => `favorite ${m[1].trim()}: ${m[2].trim()}`],
    [/\bi (?:really |kinda |kind of )?(love|like|hate|prefer|enjoy|can't stand|cant stand|dont like|don't like) ([a-z0-9_ ]{2,40}?)(?:[.!,]|$)/i, (m) => `${VERB[m[1].toLowerCase()]} ${m[2].trim()}`],
    [/\bremember (?:that )?(?!this as|here as|this spot|this place)(.{4,120}?)(?:[.!]|$)/i, (m) => m[1].trim().replace(/^i /i, 'they ').replace(/\bmy\b/gi, 'their').replace(/\bi'm\b/gi, "they're")],
];

/** Returns notes (third person) to store about the speaker. */
export function extractNotes(text) {
    const notes = [];
    for (const [re, fmt] of PATTERNS) {
        const m = String(text || '').match(re);
        if (m) notes.push(fmt(m).replace(/\s+/g, ' ').slice(0, 120));
    }
    return notes.filter(n => !/\b(you|mind)\b/i.test(n)); // "i like you" is chat, not a fact worth storing
}
