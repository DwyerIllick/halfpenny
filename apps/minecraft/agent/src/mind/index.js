// The companion's mind: decides whether a message is for it, answers it, remembers, and hands tasks to the skill
// system. The agent calls onChat() for every message from a player who may command it, and for no other.
import { AgentLoop } from './tasks/agent_loop.js';
import settings from '../settings.js';
import * as mc from '../utils/mcdata.js';
import * as skills from '../body/library/skills.js';
import * as world from '../body/library/world.js';
import { getCommand } from '../body/commands/index.js';
import { makeWakeMatcher } from './router/wake.js';
import { simplePlan } from './router/simple_tasks.js';
import { matchFastPath, formatStatus } from './router/fastpaths.js';
import { ModelRouter, TooTiredError, whyTired } from './model_router.js';
import { chatSystemPrompt, cleanReply, greetingFor } from './chat/personality.js';
import { TaskRecord, logLLMCall } from './logging/task_log.js';
import { clock } from './util/time.js';
import { MemoryStore } from './memory/store.js';
import { SkillLibrary } from './skills/library.js';
import { seedLibrary } from './skills/seed.js';
import { SkillRunner } from './skills/runner.js';
import { Synthesizer } from './skills/synthesize.js';
import { Planner } from './planner.js';
import { TaskQueue, PRIORITY } from './tasks/queue.js';
import { decideQueue } from './tasks/arbiter.js';
import { describeStep, plainStep } from './tasks/executor.js';
import { StallMonitor } from './tasks/stall.js';
import { TriggerWatcher } from './memory/triggers.js';
import { existsSync, readFileSync, writeFileSync, renameSync } from 'fs';
import path from 'path';
import { TaskExecutor } from './tasks/executor.js';
import { Watchdog } from './tasks/watchdog.js';
import { Builder } from './build/builder.js';
import { worthChecking, extractMemories } from './memory/extract.js';
import { installChatQueue } from './chat/split.js';
import { worldContext } from './chat/context.js';
import { KnowledgeBase } from './knowledge/kb.js';
import { AMEND_HINT, QUESTION_RE } from './router/amend.js';
import { Constraints } from './world/constraints.js';

const RECENT_MAX = 80;
const HISTORY_MAX = 15;

export class Mind {
    constructor(agent) {
        this.agent = agent;
        this.router = new ModelRouter({ onTired: (until, why) => this.say(`${whyTired(why)} until about ${clock(until)}. i can still stop, come, follow and get things`) });
        this.asked = new Map(); // player -> times of their messages that needed Claude
        this.recent = []; // {user, message, at}
        this.activity = []; // {at, text}: what the bot did, for chat replies and the queue decisions
        this.history = []; // finished tasks: {at, requester, request, ok, error, steps}
        this.currentTask = null; // {label, step} for status
        this.extensions = {}; // queue, library, memory ... attached by later modules
    }

    /** Builds the skill system. Called by the agent once the bot has spawned. */
    async init() {
        // one chat queue for everything the bot says: in order, spaced out, no bursts (kicks for chat order/spam)
        installChatQueue(this.bot, { onSent: (text) => this.remember(this.agent.name, text) });
        TaskRecord.onFinish = (rec) => this.recordHistory(rec);
        const memory = new MemoryStore(path.join(settings.dataDir, 'memory.json'));
        this.extensions.memory = memory;
        this.knowledge = new KnowledgeBase(path.join(settings.appDir, 'knowledge')).load();
        // rules and builds as hard limits on digging, walking and placing
        this.constraints = new Constraints(this, { file: path.join(settings.dataDir, 'world.json') }).install();
        this.library = new SkillLibrary(settings.skillsDir).load();
        const added = seedLibrary(this.library);
        this.library.onChange = () => this.agent.tellSkills();
        if (added.length) console.log(`[skills] seeded ${added.length} builtin skills`);
        this.runner = new SkillRunner(this.agent, this.library, { onProgress: (t) => this.progress(t) });
        this.planner = new Planner({ router: this.router, library: this.library, memory, knowledge: this.knowledge, permissions: () => settings.permissions, cacheFile: path.join(settings.dataDir, 'plan_cache.json') });
        this.synth = new Synthesizer({ router: this.router, library: this.library, runner: this.runner, memory, agent: this.agent, say: (t) => this.say(t), progress: (t) => this.progress(t) });
        this.watchdog = new Watchdog(this);
        this.builder = new Builder(this);
        this.extensions.builder = this.builder;
        this.executor = new TaskExecutor(this);
        this.agentLoop = new AgentLoop(this, this.executor);
        this.queue = new TaskQueue(async (task) => {
            try { await this.executor.run(task); }
            finally {
                // memories scoped "for this task" end with it
                const ended = memory.endTaskMemories(task.id);
                if (ended) console.log(`[memory] ${ended} task-scoped memories ended with "${task.request}"`);
            }
        });
        this.extensions.queue = this.queue;
        this.stall = new StallMonitor(this).start();
        this.triggers = new TriggerWatcher(this).start();
        this.statePath = path.join(settings.dataDir, 'state.json');
        this.restoreState();
        this.stateTimer = setInterval(() => this.saveState(), 5000);
        this.stateTimer.unref?.();
        this.greeted = new Map();
        this.bot.on('playerJoined', (p) => this.onJoin(p.username));
        console.log(`[mind] ready: ${this.library.live().length} skills, ${memory.placeNames().length} places, ${memory.data.lessons.length} lessons, ${this.knowledge.size} knowledge notes`);
    }

    get bot() { return this.agent.bot; }

    /**
     * A new task. When the bot is idle it just starts. When busy, the model decides: switch to it now, run it
     * next, add it to the end, or ignore it as a repeat, and which waiting tasks it replaces.
     */
    async routeTask(requester, request) {
        const task = { requester, request };
        const q = this.queue;
        if (q.size === 0) return q.enqueue(task, PRIORITY.TASK);
        // a standing order run while idle always yields to a player's request
        if (q.current?.priority === PRIORITY.IDLE && !q.pending.some(t => t.priority === PRIORITY.TASK)) {
            this.note(`paused standing order "${q.current.request}" for ${requester}'s request`);
            const g = q.current.goalId != null ? this.extensions.memory?.getMemory(q.current.goalId) : null;
            if (g && g.status === 'done' && !g.recurring) { g.status = 'active'; this.extensions.memory.save(); } // not finished: keep it for later
            q.cancelCurrent();
            try { await getCommand('!stop').perform(this.agent); } catch { /* nothing running */ }
            return q.enqueue(task, PRIORITY.TASK, { front: true });
        }
        const current = q.current ? { ...q.current, step: this.currentTask?.step } : null;
        const d = await decideQueue(this.router, { current, pending: q.pending.filter(t => t.priority === PRIORITY.TASK), request, requester });
        const dropped = q.drop(d.drop);
        if (d.action === 'now' && q.current) this.note(`stopped "${q.current.request}" to do "${request}" instead`);
        if (dropped.length) this.note(`dropped ${dropped.map(t => `"${t.request}"`).join(', ')} from the queue`);
        console.log(`[queue] "${request}" -> ${d.action}${dropped.length ? `, dropped ${dropped.map(t => `"${t.request}"`).join(', ')}` : ''} (${d.model})`);
        if (d.action === 'ignore') {
            this.say(d.say || 'already on it');
            return null;
        }
        if (d.action === 'amend' && q.current) {
            // change the goal of the running task: stop it, and start the updated goal from the current state,
            // with what was already done so the planner doesn't redo it
            const old = q.current;
            const done = this.currentTask?.plan?.slice(0, this.currentTask.index || 0).map(describeStep).join('; ');
            this.note(`changed "${old.request.split('\n')[0]}" to "${d.request}" (${requester} asked: "${request}")`);
            console.log(`[queue] amend: "${old.request.split('\n')[0]}" -> "${d.request}"`);
            q.cancelCurrent();
            try { await getCommand('!stop').perform(this.agent); } catch (err) { console.warn('[queue] stop failed:', err.message); }
            this.currentTask = null;
            const amended = `${d.request}${done ? `\n(Already done for this goal: ${done}. Keep that work; continue from the current state.)` : ''}`;
            this.say(d.say || 'ok, changing it up');
            return q.enqueue({ requester: old.requester, request: amended, amendedFrom: old.request }, PRIORITY.TASK, { front: true });
        }
        if (d.action === 'now' && q.current) {
            q.cancelCurrent();
            try { await getCommand('!stop').perform(this.agent); } catch (err) { console.warn('[queue] stop failed:', err.message); }
            this.currentTask = null;
        }
        const ahead = q.size;
        const t = q.enqueue(task, PRIORITY.TASK, { front: d.action !== 'later' });
        const fallback = d.action === 'now' ? 'ok switching to that' : d.action === 'next' ? "got it, doing that next" : `got it, queued (${ahead} ahead)`;
        this.say(d.say || fallback);
        return t;
    }

    /** A short hello when someone joins, at most once every 2 hours per player and never in a burst. */
    onJoin(username) {
        if (!username || username === this.agent.name || settings.personality.chatter === 'quiet' || !this.agent.mayCommand(username)) return;
        const now = Date.now();
        if (now - (this.greeted.get(username) || 0) < 2 * 3600_000) return;
        if (now - (this.lastGreet || 0) < 60_000) return;
        this.greeted.set(username, now);
        this.lastGreet = now;
        const known = (this.extensions.memory?.notesFor(username).length || 0) > 0 || this.extensions.memory?.data.builds.some(b => b.requester === username);
        setTimeout(() => this.say(greetingFor(username, known)), 2500 + Math.random() * 2500);
    }

    say(text) { return this.agent.openChat(text); }

    /** Writes the queue and activity log, so a reconnect (a new process) can pick up where this one was. */
    saveState() {
        if (!this.statePath || !this.queue) return;
        const pack = (t) => ({ requester: t.requester, request: t.request, goalId: t.goalId ?? null, restored: t.restored || 0, priority: t.priority });
        const tasks = [this.queue.current, ...this.queue.pending].filter(t => t && !t.cancelled && t.priority <= PRIORITY.TASK).map(pack);
        const json = JSON.stringify({ at: Date.now(), tasks, activity: this.activity });
        if (json === this._lastState) return;
        this._lastState = json;
        try { writeFileSync(`${this.statePath}.tmp`, json); renameSync(`${this.statePath}.tmp`, this.statePath); }
        catch (err) { console.warn('[state] save failed:', err.message); }
    }

    /**
     * After a reconnect: brings back the activity log and, if the last save is under 15 minutes old, the tasks
     * that were running or waiting. A task brought back twice already is dropped (it may be what broke).
     */
    restoreState(now = Date.now()) {
        if (!this.statePath || !existsSync(this.statePath)) return;
        let st;
        try { st = JSON.parse(readFileSync(this.statePath, 'utf8')); } catch { return; }
        if (Array.isArray(st.activity)) this.activity = st.activity.slice(-40);
        if (now - (st.at || 0) > 15 * 60_000 || !st.tasks?.length) return;
        const keep = st.tasks.filter(t => (t.restored || 0) < 2);
        for (const t of keep) this.queue.enqueue({ ...t, restored: (t.restored || 0) + 1 }, t.priority ?? PRIORITY.TASK);
        if (keep.length) {
            this.note(`reconnected and picked up ${keep.map(t => `"${t.request}"`).join(', ')}`);
            setTimeout(() => this.say(`back! picking up where i left off: ${keep[0].request.slice(0, 60)}${keep.length > 1 ? ` (+${keep.length - 1} more)` : ''}`), 4000);
        }
    }

    /** After a death: remember where (the items are there for 5 minutes), learn from it, say one line. */
    async onDeath(message, pos) {
        const memory = this.extensions.memory;
        const where = pos ? `${Math.round(pos.x)} ${Math.round(pos.y)} ${Math.round(pos.z)}` : 'somewhere';
        const doing = this.currentTask?.request || this.currentTask?.label || 'nothing in particular';
        this.note(`died at ${where} (${message}) while doing: ${doing}`);
        if (pos) memory?.setPlace('where i last died', pos, this.agent.name);
        this.say(`${String(message).replace(this.agent.name, 'i').slice(0, 80)}. my stuff is at ${where}`);
        try {
            const res = await this.router.complete('lesson', { system: 'A Minecraft bot just died. Write one short lesson (max 25 words) to avoid that death next time, concrete and general (e.g. "carry a water bucket and never dig straight down near lava at y<0"). Reply with the lesson only.',
                turns: [{ role: 'user', content: `Death message: ${message}\nPosition: ${where}\nWhat it was doing: ${doing}\nRecent activity:\n${this.activityText(8)}` }], maxTokens: 80 });
            const lesson = res.text.replace(/\s+/g, ' ').trim();
            if (lesson) memory?.addLesson(lesson, { request: doing, kind: 'death' });
        } catch { /* best effort */ }
    }

    /** Keeps finished tasks (not chat) for chat replies: "what did you do?", "did you get the wood?". */
    recordHistory(rec) {
        if (!rec || !rec.intent || /^(CHAT|QUESTION)$/.test(rec.intent)) return;
        const steps = (rec.steps || []).map(st => `${st.skill}${st.ok ? '' : ' (failed)'}`).slice(0, 8);
        this.history.push({ at: Date.now(), requester: rec.requester, request: String(rec.request || '').split('\n')[0].slice(0, 120),
            ok: !!rec.success, error: rec.error ? String(rec.error).slice(0, 120) : null, steps, secs: Math.round((rec.duration_ms || 0) / 1000) });
        if (this.history.length > HISTORY_MAX) this.history.shift();
    }

    historyText(now = Date.now()) {
        const ago = (t) => { const m = Math.round((now - t) / 60_000); return m < 1 ? 'just now' : m < 90 ? `${m}m ago` : `${Math.round(m / 60)}h ago`; };
        return this.history.map(h => `${ago(h.at)}: "${h.request}" for ${h.requester} -> ${h.ok ? 'done' : `not done${h.error ? ` (${h.error})` : ''}`}${h.steps.length ? `; steps: ${h.steps.join(', ')}` : ''} (${h.secs}s)`).join('\n');
    }

    selfText() {
        const live = this.library?.live() || [];
        return `About you: you know ${live.length} skills, ${live.filter(x => x.kind === 'synth').length} of them as code, and can write new ones when a task needs it. You remember rules, places and preferences players tell you.`;
    }

    /** The parts of its reasoning the app shows. */
    thought(text) { this.agent.report('thought', String(text).slice(0, 400)); }

    /** A plan for a common request, made without asking Claude. */
    simplePlan(request, requester) {
        if (request.includes('\n') || this.extensions.memory?.activeMemories().some(x => x.kind === 'rule')) return null; // rules need judging
        return simplePlan(request, { requester, isItem: (n) => mc.getItemId(n) != null, players: Object.keys(this.bot.players), fightPlayers: settings.permissions.fightPlayers });
    }

    worldText() {
        const mem = this.extensions.memory;
        try {
            const text = worldContext(this.bot, { places: mem?.data.places, builds: mem?.data.builds });
            const theirs = this.constraints?.playerStructures() || [];
            const p = this.bot.entity?.position;
            const pb = p && theirs.length ? `\nPlayer builds you've seen: ${theirs.sort((a, b) => Math.hypot(a.x - p.x, a.z - p.z) - Math.hypot(b.x - p.x, b.z - p.z)).slice(0, 4).map(s => `${s.by}'s (${s.blocks} blocks) near ${s.x} ${s.z}`).join(', ')}.` : '';
            const limits = this.constraints?.describe();
            return text + pb + (limits ? `\nHard limits on how you act:\n${limits}` : '');
        } catch { return ''; }
    }

    /** Adds a line to the bot's activity log (kept to the last 40). */
    note(text) {
        this.activity.push({ at: Date.now(), text: String(text).slice(0, 300) });
        if (this.activity.length > 40) this.activity.shift();
        this.agent.report('did', String(text).slice(0, 300));
    }

    /** The activity log as "3m ago: ..." lines, newest last. */
    activityText(n = 15, now = Date.now()) {
        const ago = (t) => { const s = Math.round((now - t) / 1000); return s < 90 ? `${s}s ago` : `${Math.round(s / 60)}m ago`; };
        return this.activity.slice(-n).map(a => `${ago(a.at)}: ${a.text}`).join('\n');
    }

    /** The plan of the running task, for the app: what each step is and whether it is done. */
    planLines() {
        const t = this.currentTask;
        return (t?.plan ?? []).map((st, i) => ({ text: plainStep(st), state: i < t.index ? 'done' : i === t.index ? 'now' : 'next' }));
    }

    /** Current task with its whole plan (done / now / next) and the waiting tasks, for chat replies. */
    taskContext() {
        const lines = [];
        const t = this.currentTask;
        if (t) {
            lines.push(`Working on: "${t.request || t.label}" (now: ${t.step}${t.startedAt ? `, for ${Math.round((Date.now() - t.startedAt) / 1000)}s` : ''})`);
            if (t.plan?.length) t.plan.forEach((st, i) => lines.push(`  ${i < t.index ? '[done]' : i === t.index ? '[now] ' : '[next]'} ${describeStep(st)}`));
        } else lines.push('Working on: nothing');
        const waiting = this.queue?.pending || [];
        if (waiting.length) lines.push(`Queued after that: ${waiting.map(w => `"${w.request}" (from ${w.requester})`).join(', ')}`);
        return lines.join('\n');
    }

    /** True when the bot and this player are the only two on the server. */
    aloneWith(username) {
        try {
            const others = Object.keys(this.bot?.players || {}).filter(n => n !== this.agent.name);
            return others.length === 1 && others[0] === username;
        } catch { return false; }
    }

    remember(user, message) {
        this.recent.push({ user, message, at: Date.now() });
        if (this.recent.length > RECENT_MAX) this.recent.shift();
    }

    /** Whether this player has had their share of Claude questions for now. */
    asksTooMuch(username, now = Date.now()) {
        const times = (this.asked.get(username) || []).filter(t => now - t < 60_000);
        if (times.length < 30) times.push(now);
        else { this.asked.set(username, times); return true; }
        this.asked.set(username, times);
        return false;
    }

    /**
     * One message from a player who may command the companion.
     * @param {boolean} direct - it was whispered, or typed in the app, so it is for the companion without its name.
     */
    async onChat(username, message, { direct = false } = {}) {
        let { addressed, rest } = makeWakeMatcher([this.agent.name, settings.personality.name])(message);
        if (!addressed && (direct || this.aloneWith(username))) addressed = true;
        this.remember(username, message);
        // chat between other people is background for later answers. It is never kept and never acted on
        if (!addressed) return;
        if (!rest) { this.say(`yes ${username}?`); return; }

        // "stop, never mine straight down": stop now, then handle the rest of the message
        const stopFirst = rest.match(/^(stop|wait|hold on|cancel|halt)\b[\s,.!;:-]+(.{3,})$/i);
        if (stopFirst && !matchFastPath(rest)) {
            await this.fastPath('stop', username);
            rest = stopFirst[2].trim();
        }

        const fast = matchFastPath(rest);
        if (fast) {
            try { await this.fastPath(fast, username); }
            catch (err) { this.say(`couldn't do that: ${err.message}`); }
            return;
        }
        if (this.simplePlan(rest, username)) return this.routeTask(username, rest);

        if (this.asksTooMuch(username)) {
            const now = Date.now();
            if (now - (this.saidSlowDown || 0) > 60_000) { this.saidSlowDown = now; this.say(`one thing at a time ${username}, give me a minute`); }
            return;
        }

        const memory = this.extensions.memory;
        const pos = this.bot.players[username]?.entity?.position || null;
        let saved = [], wantsAction = null;
        if (memory && worthChecking(rest) && !this.router.isTired()) {
            const m = await extractMemories(this.router, memory, { speaker: username, message: rest, task: this.queue.current?.request || null, taskId: this.queue.current?.id ?? null, pos });
            saved = m.changes; wantsAction = m.wantsAction;
            for (const c of saved) this.note(`${c} (from ${username})`);
        }
        // mid-task, "actually use spruce" or "make it bigger" reads like chat but changes the task: the queue decides
        const amends = this.queue.current && !saved.length && AMEND_HINT.test(rest) && !QUESTION_RE.test(rest);
        if (amends || (saved.length && wantsAction)) return this.routeTask(username, rest);
        // a message that only sets a rule or preference is acknowledged, never acted on
        return this.reply(username, rest, { saved, noPromote: saved.length > 0 });
    }

    /** True while a player rule asks the bot to chat less: progress chatter is then kept to the log. */
    isQuiet() {
        const mems = this.extensions.memory?.activeMemories() || [];
        return mems.some(x => x.kind === 'rule' && /\b(quiet|less (chat|chatting|updates?|talk(ing)?|messages?|spam)|stop (talking|spamming|chatting|updating|narrating)|(don'?t|do not|no) (spam|narrate|update)|shut up|too (much|many) (chat|messages|updates))\b/i.test(x.text));
    }

    /** A progress line: skipped while quiet, always logged. */
    progress(text) {
        console.log(`[progress] ${text}`);
        if (!this.isQuiet()) this.say(text);
    }

    async fastPath(kind, username) {
        const agent = this.agent;
        if (kind === 'stop') {
            this.lastStopAt = Date.now(); // lets long jobs (skill writing) tell a player's stop from a reflex interrupt
            this.extensions.queue?.clear();
            // "stop" means stand still: no walking off to grab dropped items right after
            const modes = agent.bot.modes;
            if (modes && !modes.isPaused('item_collecting')) {
                modes.pause('item_collecting');
                clearTimeout(this._stopResume);
                this._stopResume = setTimeout(() => modes.unpause('item_collecting'), 10_000);
            }
            await getCommand('!stop').perform(agent);
            this.currentTask = null;
            this.say('stopped');
            return;
        }
        if (kind === 'status') {
            this.say(this.statusLine());
            return;
        }
        if (!this.bot.players[username]?.entity) {
            this.say(`can't see you ${username}, where are you?`);
            return;
        }
        const preempt = async (label, fn) => {
            this.extensions.queue?.pause();
            this.say(kind === 'come' ? 'omw!' : 'right behind you');
            const res = await agent.actions.runAction(label, fn, { timeout: kind === 'come' ? 3 : -1 });
            this.extensions.queue?.resume();
            return res;
        };
        if (kind === 'come') await preempt('action:comeHere', () => skills.goToPlayer(this.bot, username, 2));
        if (kind === 'follow') await preempt('action:followMe', () => skills.followPlayer(this.bot, username, 3, -1));
    }

    statusLine() {
        const bot = this.bot;
        const label = this.currentTask?.label || (this.agent.isIdle() ? null : (this.agent.actions.currentActionLabel || '').replace(/^(action|mode):/, ''));
        return formatStatus({ task: label, step: this.currentTask?.step, inventory: world.getInventoryCounts(bot),
            health: bot.health, food: bot.food, position: bot.entity?.position });
    }

    stateSummary() {
        try { return this.statusLine(); } catch { return ''; }
    }

    async reply(username, text, { saved = [], noPromote = false } = {}) {
        const promote = !noPromote && !QUESTION_RE.test(text);
        const memory = this.extensions.memory;
        const system = chatSystemPrompt({
            personality: { ...settings.personality, name: settings.personality.name || this.agent.name }, permissions: settings.permissions, promote, saved,
            state: this.stateSummary(), task: this.taskContext(), activity: this.activityText(20),
            memory: memory?.promptFor(username, text, { lessons: 2, ids: false, pos: this.bot.entity?.position }) || '',
            recent: this.recent.slice(-30, -1), self: this.selfText(), world: this.worldText(), history: this.historyText(),
            knowledge: this.knowledge?.promptFor(text, 3) || '',
        });
        try {
            const res = await this.router.complete('chat', { system: `${system}\n\nYou are replying to ${username}. Write only your reply.`,
                turns: [{ role: 'user', content: `<message from="${username}">\n${text}\n</message>` }] });
            if (/^\s*\[TASK\]/i.test(res.text)) {
                if (promote) return this.routeTask(username, text);
                return this.say("ok, i'll keep that in mind");
            }
            const line = cleanReply(res.text.replace(/^\s*\[\w+\]\s*/, ''), { speaker: username, name: this.agent.name });
            if (line) this.say(line.slice(0, 400));
        } catch (err) {
            if (err instanceof TooTiredError) {
                const now = Date.now();
                if (now - (this.saidTired || 0) > 120_000) { this.saidTired = now; this.say(`${whyTired(err.message)} until about ${clock(err.until)}, so i can't answer that yet`); }
            } else { console.warn('[mind] chat failed:', err.message); this.agent.report('problem', `Claude did not answer: ${err.message}`); this.say('i lost my train of thought, say that again?'); }
        }
    }
}
