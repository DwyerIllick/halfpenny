// What the app tells the companion. start.js fills this in before anything else is loaded, and the parts a
// person can change while it plays (personality, permissions, view) are replaced here while it runs.
const settings = {
    host: '127.0.0.1',
    port: 25565,
    username: 'Companion',
    minecraft_version: 'auto',
    handover: false, // a newer world is reached through the app's translator: see utils/mcdata.js
    account: null, // {name, id, profileKeys} when it plays on a Microsoft account. Never a token: see mind/bridge.js
    bot_view_distance: 8,
    block_place_delay: 0,
    narrate_behavior: false,
    spawn_timeout: 90,
    personality: {},
    permissions: {},
    place: null, // {kind, name, host, port, realm, known}: which world the app sent it to
    webSearch: true,
};
export default settings;
