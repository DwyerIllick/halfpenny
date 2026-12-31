// Which world this is, so what it remembers belongs to the world and not to an address. A world opened to the network
// gets a new port each time, and the same world can move to another computer. What stays is its seed: the server sends
// a scrambled form of it (a hash) to every player. Servers too old to send one, and those that hide it, are known by
// their address or name instead.
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs';
import { randomBytes } from 'crypto';
import path from 'path';

/** The seed's hash as text, from a login or respawn packet of any version. Null when there is none. */
export function seedOf(packet) {
    const s = packet?.worldState?.hashedSeed ?? packet?.hashedSeed;
    if (s == null) return null;
    const n = Array.isArray(s) ? (BigInt(s[0]) << 32n) | BigInt(s[1] >>> 0) : BigInt(s);
    return n === 0n ? null : BigInt.asUintN(64, n).toString(16);
}

export function readJson(file, fallback) {
    for (const f of [file, `${file}.bak`]) {
        if (!existsSync(f)) continue;
        try { return JSON.parse(readFileSync(f, 'utf8')); }
        catch (err) {
            // never written over: a file that can't be read is put aside, and the copy from before is used
            console.warn(`[memory] ${path.basename(f)} could not be read: ${err.message}`);
            try { renameSync(f, `${f}.unreadable-${Date.now()}`); } catch { /* stays where it is */ }
        }
    }
    return fallback;
}
/** Written whole or not at all, with the version before kept beside it. */
export function writeJson(file, data) {
    mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp-${process.pid}`;
    writeFileSync(tmp, JSON.stringify(data, null, 1));
    if (existsSync(file)) try { copyFileSync(file, `${file}.bak`); } catch { /* the new one still counts */ }
    renameSync(tmp, file);
}

const addressOf = (p) => (p?.kind === 'realm' ? `realm:${p.realm}` : p?.kind === 'server' && p.host ? `${String(p.host).toLowerCase()}:${p.port}` : null);

/**
 * Finds the world among the ones it knows, or makes a new entry.
 * @param {string} dir - the companion's data folder
 * @param {{seed: string|null, place: {kind, name, host, port, realm, known}}} now
 * @returns {{id, dir, isNew, name}}
 */
export function openWorld(dir, { seed, place = {} }) {
    const file = path.join(dir, 'worlds.json'), book = readJson(file, { worlds: [] }), address = addressOf(place), stamp = new Date().toISOString();
    book.worlds = Array.isArray(book.worlds) ? book.worlds : [];
    const latest = (list) => list.sort((a, b) => String(b.last).localeCompare(String(a.last)))[0];
    // Without a seed on either side the address or the name decides. With two different seeds they never do.
    const open = (w) => !seed || !w.seeds?.length;
    let world = (seed && latest(book.worlds.filter((w) => w.seeds?.includes(seed))))
        || (address && latest(book.worlds.filter((w) => open(w) && w.addresses?.includes(address))))
        || (!address && place.name && latest(book.worlds.filter((w) => open(w) && w.kind === 'lan' && w.name === place.name)));
    const isNew = !world;
    if (!world) { world = { id: randomBytes(5).toString('hex'), first: stamp, seeds: [], addresses: [] }; book.worlds.push(world); }
    Object.assign(world, { name: place.name || world.name || '', kind: place.kind || world.kind || '', last: stamp });
    if (seed && !world.seeds.includes(seed)) world.seeds.push(seed);
    if (address && !world.addresses.includes(address)) world.addresses = [...world.addresses, address].slice(-20);
    const home = path.join(dir, 'worlds', world.id);
    mkdirSync(home, { recursive: true });
    adopt(dir, home, book, { isNew, known: place.known !== false });
    writeJson(file, book);
    return { id: world.id, dir: home, isNew, name: world.name };
}

/**
 * What it remembered before memories were kept by world came from the worlds it had been to. The first of those it comes
 * back to gets all of it. The old files stay where they are, with a new ending.
 */
function adopt(dir, home, book, { isNew, known }) {
    if (book.adopted || !isNew || !known || !existsSync(path.join(dir, 'memory.json'))) return;
    for (const f of ['memory.json', 'state.json', 'world.json']) {
        const from = path.join(dir, f);
        if (!existsSync(from)) continue;
        copyFileSync(from, path.join(home, f));
        renameSync(from, `${from}.before-worlds`);
    }
    book.adopted = path.basename(home);
}
