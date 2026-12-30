// The companion's process. The app starts it, sends it one "start" message, and it plays until it is told to
// leave or the app goes away. It has no accounts and no tokens, and the app runs it with no access to the
// user's files (see src/companion.ts in the app).
import { Worker } from 'worker_threads';
import { onlyOwnThreads } from './threads.js';
import path from 'path';
import { fileURLToPath } from 'url';

if (!process.send) { console.error('This program is started by the Halfpenny Companion app.'); process.exit(1); }

// If the app goes away without saying so, this thread notices, also when the main one is stuck in a loop.
new Worker(`const parent = ${process.ppid}; setInterval(() => { let gone = process.ppid !== parent; try { process.kill(parent, 0); } catch (e) { gone ||= e.code === 'ESRCH'; } if (gone) process.kill(process.pid, 'SIGKILL'); }, 1000);`, { eval: true, resourceLimits: { maxOldGenerationSizeMb: 16 } }).unref();
onlyOwnThreads(new URL('.', import.meta.url).href);
process.on('disconnect', () => process.exit(0));

const { default: settings } = await import('./settings.js');
const { answered, tell } = await import('./mind/bridge.js');
let agent = null;

process.on('unhandledRejection', (err) => console.error('[unhandled]', err?.stack ?? err));
process.on('uncaughtException', (err) => {
    console.error('[uncaught]', err?.stack ?? err);
    tell('ended', { kind: 'crash', reason: String(err?.message ?? err), joined: !!agent?.mind });
    setTimeout(() => process.exit(1), 150);
});

const handlers = {
    async start(message) {
        if (agent) return;
        const { readPermissions } = await import('./permissions.js');
        const app = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
        Object.assign(settings, { appDir: app }, message.settings, { permissions: readPermissions(message.settings.permissions) });
        const { Agent } = await import('./body/agent.js');
        agent = new Agent();
        await agent.start();
    },
    answer: answered,
    update: (m) => { agent?.mind?.router?.rested(); agent?.update(m); },
    say: (m) => agent?.fromApp(m.text),
    speak: (m) => agent?.openChat(m.text),
    stop: () => agent?.mind?.fastPath('stop', 'You'),
    skills: () => { agent?.mind?.library.load(); agent?.mind?.runner.compiled.clear(); },
    forget: () => { agent?.mind?.extensions.memory?.reset(); },
    ping: () => tell('pong'),
    leave: () => (agent ? agent.leave() : process.exit(0)),
};
process.on('message', (message) => {
    Promise.resolve().then(() => handlers[message?.type]?.(message)).catch((err) => { console.error(`[${message?.type}]`, err); tell('ended', { kind: 'crash', reason: err.message, joined: false }); setTimeout(() => process.exit(1), 150); });
});
tell('ready');
