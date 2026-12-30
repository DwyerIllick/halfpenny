// Requests answered without any LLM: stop, come here, follow me, status.

const RULES = [
    { name: 'stop', re: /^(stop|cancel|halt|abort|freeze|nvm|never ?mind|quit it|stop it)\b[\s!.]*$/i },
    { name: 'stop', re: /^(stop|cancel)\s+(that|it|everything|what you'?re doing|all)\b[\s!.]*$/i },
    { name: 'come', re: /^(come\s*(here|over|to me|back)?|get over here|over here|tp to me)\b[\s!.]*$/i },
    { name: 'follow', re: /^(follow( me)?|come with me)\b[\s!.]*$/i },
    { name: 'status', re: /^(status|stats|what'?re you doing|what are you doing|wyd|inv(entory)?|how are you doing)\b[\s?!.]*$/i },
];

/** @returns {'stop'|'come'|'follow'|'status'|null} */
export function matchFastPath(text) {
    const t = String(text || '').trim();
    for (const rule of RULES) if (rule.re.test(t)) return rule.name;
    return null;
}

/** A short status line from plain data (so it can be unit tested). */
export function formatStatus({ task = null, step = null, inventory = {}, health = 20, food = 20, position = null }) {
    const items = Object.entries(inventory).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]).slice(0, 8)
        .map(([k, n]) => `${n} ${k.replace(/_/g, ' ')}`);
    const doing = task ? `doing: ${task}${step ? ` (${step})` : ''}` : 'just chilling';
    const pos = position ? ` @ ${Math.round(position.x)} ${Math.round(position.y)} ${Math.round(position.z)}` : '';
    return `${doing}. hp ${Math.round(health)}/20, food ${Math.round(food)}/20${pos}. inv: ${items.length ? items.join(', ') : 'empty'}`;
}
