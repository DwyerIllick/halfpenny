// words that, said while a task runs, usually change that task
export const AMEND_HINT = /\b(instead|actually|rather|bigger|smaller|taller|wider|more|fewer|less|also|and add|add an?|change|switch|make (it|them|that)|use (an?|some|the)?\s*\w+|not (that|there|those)|over there|move it|put it|too (big|small|far|close))\b/i;

// a message asking about something (not asking for something): answered in chat, never promoted to a task.
// "can you / could you / will you ..." are requests, so they're not here.
export const QUESTION_RE = /^\s*(where|what|what's|whats|who|whose|why|when|how|which|did|do you|are you|were you|have you|is (it|there|that)|was|tell me (about|how|what|where|why))\b/i;
