// The companion itself: joins the world, keeps its body alive, and passes what it is told to its mind.
import settings from '../settings.js';
import { canCommand, readPermissions } from '../permissions.js';
import { tell } from '../mind/bridge.js';
import { Mind } from '../mind/index.js';
import { sendSplit } from '../mind/chat/split.js';
import { initBot } from '../utils/mcdata.js';
import { ActionManager } from './action_manager.js';
import { readChat } from './chat_source.js';
import { guardFights } from './fight_guard.js';
import { initModes } from './modes.js';
import { installReflexes } from './reflexes.js';
import { watchAggro, isHostile } from './library/mobs.js';
import { SkillLibrary as SkillDocs } from './library/skill_docs.js';
import { LiveView } from '../view/live_view.js';
import * as world from './library/world.js';
import { watchDeaths } from './self.js';
import { seedOf } from '../mind/memory/worlds.js';
import { MAX_MESSAGES, chunkFor } from '../mind/chat/split.js';

export const APP_VOICE = 'You, from the app';

/** Which of its automatic habits are on, for how careful it should be. */
function habits(care) {
    return { modes: { self_preservation: true, unstuck: true, cowardice: care === 'careful', self_defense: care !== 'careful', aggression: care === 'bold', hunting: false,
        item_collecting: true, torch_placing: true, elbow_room: true, idle_staring: true, cheat: false } };
}

export class Agent {
    constructor() {
        this.name = settings.username;
        this.shut_up = false;
        this.actions = new ActionManager(this);
        this.prompter = { profile: habits(settings.personality.care), getInitModes: () => habits(settings.personality.care).modes };
        this.skillDocs = new SkillDocs(this, null);
        this.marked = false; // whether this server says who sent each line of chat
        this.leaving = false;
    }

    /** A line for the app's activity list. */
    report(kind, text, extra = {}) { tell('log', { entry: { at: Date.now(), kind, text: String(text), ...extra } }); }

    mayCommand(name) { return name === APP_VOICE || canCommand(settings.permissions, name); }

    async start() {
        await this.skillDocs.initSkillLibrary();
        const bot = this.bot = initBot(this.name);
        let joined = false, why = null;
        const ended = (kind, reason) => {
            if (why) return;
            why = kind;
            try { this.mind?.saveState(); this.mind?.diary?.add('world', `lost the connection to this world (${kind}${reason ? `: ${readable(reason).slice(0, 120)}` : ''})`); } catch { /* it ends either way */ }
            tell('ended', { kind, reason: readable(reason), joined });
            // the message above has to get out first
            setTimeout(() => process.exit(0), 150);
        };
        this.ended = ended;
        const late = setTimeout(() => ended('timeout', ''), settings.spawn_timeout * 1000);
        bot.once('kicked', (reason) => ended('kicked', reason));
        bot.on('error', (err) => {
            if (!joined) ended('error', err.code ? `${err.code}: ${err.message}` : err);
            else console.warn('[connection]', err.message);
        });
        bot.once('end', (reason) => ended('end', reason));
        // the world is known by its seed's hash, which comes with every login and every change of world
        const seeds = (packet) => { const seed = seedOf(packet), was = this.seed; if (!seed || seed === was) return; this.seed = seed; if (was && this.mind?.world) setTimeout(() => { if (this.seed === seed) this.mind.changeWorld(); }, 1500); };
        bot._client.on('login', seeds); bot._client.on('respawn', seeds);
        bot._client.once('success', () => { this.name = bot._client.username ?? this.name; });
        let refusedAt = 0;
        guardFights(bot, () => settings.permissions, (what) => {
            bot.output = `${bot.output ?? ''}Refused to ${what}: fighting players is switched off.\n`;
            this.refusedAt = Date.now();
            // whatever is swinging at a player should stop trying
            if (Date.now() - refusedAt > 5000) { refusedAt = Date.now(); this.report('refused', `Did not ${what}, because fighting players is switched off`); }
            setImmediate(() => { this.requestInterrupt(); });
        });
        noServerCommands(bot);
        watchAggro(bot);
        watchDeaths(bot);
        installReflexes(bot);
        initModes(this);
        bot.once('spawn', async () => {
            clearTimeout(late);
            joined = true;
            this.name = bot.username;
            await new Promise((done) => setTimeout(done, 1000));
            if (why) return;
            this.clearBotLogs();
            this.listen();
            this.live();
            this.mind = new Mind(this);
            await this.mind.init();
            this.view = new LiveView(bot, (frame) => tell('frame', frame));
            if (settings.view) this.view.start();
            tell('joined', { name: this.name, version: bot.version });
            setInterval(() => tell('state', { state: this.state() }), 1000);
            tell('state', { state: this.state() });
            this.tellSkills();
        });
    }

    listen() {
        const { bot } = this;
        const known = { nameOf: (id) => bot.uuidToUsername?.[id] ?? Object.values(bot.players).find((p) => p.uuid === id)?.username, online: (name) => Object.hasOwn(bot.players, name) };
        bot.on('message', (message, position, sender) => {
            const said = readChat({ message, position, sender }, { ...known, marked: this.marked });
            if (sender && position === 'chat') this.marked = true;
            if (!said || !said.text || said.name.toLowerCase() === this.name.toLowerCase()) return;
            this.hear(said);
        });
        const since = Date.now(); let asked = false;
        bot.on('messagestr', (text, position, json, sender) => {
            if (!asked && position !== 'chat' && !sender && Date.now() - since < 60_000 && /(?:^|\s)\/(?:login|register|reg|l)\b/i.test(text)) { asked = true; this.report('problem', 'This server asks players to log in with a password typed as a command. The companion never uses commands, so it may not be able to move or may be sent away. Ask the owner to exempt it.'); }
            if (json?.translate?.startsWith('death') && text.startsWith(this.name)) died(text);
        });
        // servers can write their own death messages, or none: the death itself counts as well
        let at = null, told = 0;
        const died = (text) => { if (Date.now() - told < 5000) return; told = Date.now(); void this.mind?.onDeath(text, at ?? bot.entity?.position?.clone()); at = null; };
        bot.on('death', () => { at = bot.entity?.position?.clone() ?? null; setTimeout(() => { died(`${this.name} died`); at = null; }, 1500); });
    }

    /**
     * One line of chat. The only door from other players to the companion: nothing said by somebody who may not
     * command it goes past here, not even as background for a later answer.
     */
    hear({ name, text, whisper = false }) {
        const allowed = this.mayCommand(name);
        this.report('heard', text.slice(0, 300), { who: name, whisper, ignored: !allowed });
        if (!allowed) return;
        this.mind?.onChat(name, text.slice(0, 400), { direct: whisper }).catch((err) => {
            console.error('[mind]', err);
            this.report('problem', `Something went wrong while handling a message: ${err.message}`);
        });
    }

    /** Something typed in the app by the person who runs the companion. */
    fromApp(text) {
        this.report('heard', text, { who: 'You' });
        const near = this.owner();
        this.mind?.onChat(near ?? APP_VOICE, text, { direct: true }).catch((err) => this.report('problem', err.message));
    }

    /** The owner's own player, when it is in the world, so "come here" typed in the app works. */
    owner() {
        const name = String(settings.personality.owner ?? '').toLowerCase();
        return name ? Object.keys(this.bot.players).find((p) => p.toLowerCase() === name) : null;
    }

    update({ personality, permissions, view, webSearch }) {
        if (typeof webSearch === 'boolean') settings.webSearch = webSearch;
        if (personality) {
            const care = settings.personality.care;
            settings.personality = personality;
            if (personality.care !== care) for (const [mode, on] of Object.entries(habits(personality.care).modes)) this.bot?.modes?.setOn?.(mode, on);
        }
        if (permissions) {
            settings.permissions = readPermissions(permissions);
            // tasks from somebody who has just been shut out are dropped too
            const q = this.mind?.queue;
            if (q) {
                q.drop(q.pending.filter((t) => !this.mayCommand(t.requester)).map((t) => t.id));
                if (q.current && !this.mayCommand(q.current.requester)) { q.cancelCurrent(); this.requestInterrupt(); }
            }
        }
        if (view !== undefined) { settings.view = view; view ? this.view?.start() : this.view?.stop(); }
    }

    tellSkills() { if (this.mind?.library) tell('skills-changed', {}); }

    openChat(text) {
        if (this.shut_up) return;
        const line = String(text ?? '').replace(/\s*\n+\s*/g, ' ').replace(/^[\s/]+/, '').trim();
        if (!line) return;
        this.report('said', line);
        return sendSplit(line, (part) => this.bot.chat(part), { max: chunkFor(this.bot.protocolVersion), maxMessages: MAX_MESSAGES, gapMs: 0 });
    }

    requestInterrupt() {
        const { bot } = this;
        bot.interrupt_code = true;
        if (!bot.entity) return;
        for (const stop of [() => bot.stopDigging(), () => bot.collectBlock.cancelTask(), () => bot.pathfinder.stop(), () => bot.pvp.stop()]) { try { stop(); } catch { /* nothing to stop */ } }
    }

    clearBotLogs() { this.bot.output = ''; this.bot.interrupt_code = false; }

    isIdle() { return !this.actions.executing && !this.actions.waiting; }

    /** An action that will not stop is ended with the process. The app starts it again. */
    cleanKill(message) { this.ended('stuck', message); }

    async leave() {
        if (this.leaving) return;
        this.leaving = true;
        this.mind?.queue?.clear();
        this.mind?.saveState();
        this.mind?.constraints?.save?.();
        this.mind?.diary?.add('world', 'left this world');
        try { this.bot?.quit(); } catch { /* already gone */ }
        this.ended?.('left', '');
        setTimeout(() => process.exit(0), 400);
    }

    live() {
        const { bot } = this;
        let health = bot.health;
        bot.lastDamageTime = 0; bot.lastDamageTaken = 0;
        bot.on('health', () => {
            if (bot.health < health) { bot.lastDamageTime = Date.now(); bot.lastDamageTaken = health - bot.health; }
            health = bot.health;
        });
        bot.on('death', () => { this.actions.cancelResume(); this.actions.stop(); });
        bot.on('idle', () => {
            bot.clearControlStates();
            bot.pathfinder.stop();
            bot.modes.unPauseAll();
            setTimeout(() => { if (this.isIdle()) this.actions.resumeAction(); }, 1000);
        });
        bot.autoEat.options = { priority: 'foodPoints', startAt: 14, bannedFood: ['rotten_flesh', 'spider_eye', 'poisonous_potato', 'pufferfish', 'chicken'] };
        // a meal takes the sword out of the hand, so not with an enemy in reach unless it is starving
        const eat = bot.autoEat.eat;
        bot.autoEat.eat = async (...args) => {
            const danger = bot.in_combat || this.actions.currentActionLabel === 'action:attack' || Object.values(bot.entities).some((e) => e !== bot.entity && isHostile(e) && e.position.distanceTo(bot.entity.position) < 6);
            return bot.food > 6 && danger ? false : eat(...args);
        };
        const round = async () => {
            const began = Date.now();
            try { await bot.modes.update(); } catch (err) { console.error('[habits]', err.message); }
            setTimeout(round, Math.max(0, 300 - (Date.now() - began)));
        };
        setTimeout(round, 300);
        bot.emit('idle');
    }

    /** What the app shows. Everything here is plain data. */
    state() {
        const { bot, mind } = this, at = bot.entity?.position, task = mind?.currentTask;
        const quiet = (fn, other) => { try { return fn(); } catch { return other; } };
        return {
            name: this.name,
            health: bot.health ?? 0, food: bot.food ?? 0, air: bot.oxygenLevel ?? 20, level: bot.experience?.level ?? 0,
            position: at ? { x: Math.floor(at.x), y: Math.floor(at.y), z: Math.floor(at.z) } : null,
            dimension: String(bot.game?.dimension ?? '').replace('minecraft:', ''), gameMode: bot.game?.gameMode ?? '',
            biome: quiet(() => world.getBiomeName(bot), ''), time: bot.time?.timeOfDay ?? 0,
            doing: this.isIdle() ? '' : String(this.actions.currentActionLabel || '').replace(/^(action|mode):(skill:)?/, '').replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, (_, a, b) => `${a} ${b.toLowerCase()}`),
            thinking: (mind?.router.inflight ?? 0) > 0,
            task: task ? { request: String(task.request ?? task.label ?? '').split('\n')[0], step: task.step ?? '', who: mind.queue.current?.requester === APP_VOICE ? 'you' : mind.queue.current?.requester ?? '', plan: mind.planLines() } : null,
            waiting: (mind?.queue?.pending ?? []).map((t) => ({ request: String(t.request).split('\n')[0], who: t.requester })),
            held: bot.heldItem?.name ?? '',
            items: quiet(() => Object.entries(world.getInventoryCounts(bot)).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]), []),
            armor: quiet(() => [5, 6, 7, 8].map((i) => bot.inventory.slots[i]?.name).filter(Boolean), []),
            players: Object.keys(bot.players ?? {}).filter((n) => n !== this.name).map((n) => ({ name: n, away: bot.players[n].entity && at ? Math.round(bot.players[n].entity.position.distanceTo(at)) : null })),
        };
    }
}

/** Chat may never be used to run server commands, whatever a skill or a player says. */
function noServerCommands(bot) {
    const chat = bot.chat;
    bot.chat = (text) => { const line = String(text ?? '').trimStart(); if (line && !line.startsWith('/')) chat(line); };
}

/** The words in a kick message, whichever way the server wrote it. */
export function readable(reason) {
    if (reason == null) return '';
    if (reason instanceof Error) return reason.message;
    if (typeof reason === 'string') { try { return readable(JSON.parse(reason)); } catch { return reason; } }
    if (typeof reason !== 'object') return String(reason);
    if (Array.isArray(reason)) return reason.map(readable).join('');
    if (reason.type && 'value' in reason) return readable(reason.value); // NBT
    const own = [readable(reason.text), reason.translate ? readable(reason.translate) : ''].filter(Boolean).join(' ');
    const more = ['with', 'extra'].map((k) => (reason[k] ? readable(reason[k]) : '')).filter(Boolean).join(' ');
    return [own, more].filter(Boolean).join(' ').trim();
}
