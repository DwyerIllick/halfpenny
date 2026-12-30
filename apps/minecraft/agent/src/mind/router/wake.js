// The companion answers a message that starts with its name: "Pip, get me some wood", "@pip stop".

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function makeWakeMatcher(names) {
    const words = [...new Set(names.map((n) => String(n ?? '').trim()).filter(Boolean))].sort((a, b) => b.length - a.length);
    const re = words.length ? new RegExp(`^\\s*(?:(?:hey|hi|ok|yo)\\s+)?@?(?:${words.map(escape).join('|')})(?![a-z0-9_])[\\s,:;!.?\\-]*`, 'i') : null;
    return function matchWake(message) {
        // "!stop" is how other bots take commands. Here it is just words
        const text = String(message ?? '').replace(/^\s*!+/, '');
        const m = re?.exec(text);
        return m ? { addressed: true, rest: text.slice(m[0].length).replace(/^!+/, '').trim() } : { addressed: false, rest: text.trim() };
    };
}
