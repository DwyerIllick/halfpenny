// Pulls the first JSON object out of model text (fenced or not), tolerating chatter around it.
export function extractJSON(text) {
    if (text == null) return null;
    let t = String(text).replace(/<think>[\s\S]*?<\/think>/g, '');
    const fence = t.match(/```(?:json)?\s*\n?([\s\S]*?)```/);
    const candidates = [];
    if (fence) candidates.push(fence[1]);
    candidates.push(t);
    for (const c of candidates) {
        const start = c.indexOf('{');
        if (start < 0) continue;
        let depth = 0, inStr = false, esc = false;
        for (let i = start; i < c.length; i++) {
            const ch = c[i];
            if (inStr) {
                if (esc) esc = false;
                else if (ch === '\\') esc = true;
                else if (ch === '"') inStr = false;
                continue;
            }
            if (ch === '"') inStr = true;
            else if (ch === '{') depth++;
            else if (ch === '}' && --depth === 0) {
                try { return JSON.parse(c.slice(start, i + 1)); } catch { break; }
            }
        }
    }
    return null;
}
