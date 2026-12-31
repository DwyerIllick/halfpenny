// Questions for the web. The search is done by a Claude that has web access and nothing else, so what leaves here must say
// nothing about this world or its people. This takes it out, and the app takes out more on its side (src/web.ts).

/** The question without names, places in the world and addresses. */
export function publicQuestion(text, names = []) {
    let q = String(text ?? '').replace(/[\p{Cc}<>]+/gu, ' ');
    q = q.replace(/\b(?:https?|ftp|file):\/\/\S+/gi, ' ').replace(/\b\S+@\S+\.\S+\b/g, ' ').replace(/\b\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?\b/g, ' ').replace(/\b(?:[\da-f]{0,4}:){3,}[\da-f]{0,4}\b/gi, ' ').replace(/\blocalhost(?::\d+)?\b/gi, ' ');
    q = q.replace(/(?:\b[xyz]\s*[:=]?\s*)?-?\d{1,8}(?:\.\d+)?\s*[, /]\s*(?:[xyz]\s*[:=]?\s*)?-?\d{1,3}(?:\.\d+)?\s*[, /]\s*(?:[xyz]\s*[:=]?\s*)?-?\d{1,8}(?:\.\d+)?\b/gi, ' ');
    for (const n of [...new Set(names)].filter((x) => x && x.length > 2).sort((a, b) => b.length - a.length)) q = q.replace(new RegExp(`(?<![\\w])@?${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:'s)?(?![\\w])`, 'gi'), 'a player');
    return q.replace(/\s+/g, ' ').trim().slice(0, 300);
}
/** Whether somebody plainly asks for a search. */
export const WEB_RE = /\b(?:google|search (?:up|the web|online|for|it up|the internet)|look (?:it |this |that )?up|look up|on the (?:web|internet)|online|browse|latest (?:news|version|update)|search)\b/i;
