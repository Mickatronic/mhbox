// Petits outils communs aux tests de mini-jeux : vérifications, attente d'événement, salle prête.
const { connectHost, connectPlayer } = require('./helpers');

let failures = 0;
function check(cond, label) {
  if (cond) console.log(`  ✅ ${label}`);
  else { failures++; console.log(`  ❌ ${label}`); }
}
function nextEvent(socket, event, pred = () => true, timeout = 6000) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => { socket.off(event, h); reject(new Error(`timeout ${event}`)); }, timeout);
    function h(d) { if (pred(d)) { clearTimeout(t); socket.off(event, h); resolve(d); } }
    socket.on(event, h);
  });
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// Crée une salle avec les joueurs nommés ; renvoie { host, code, socks, ids, act(i, action, payload), hostAct(action) }.
async function room(names) {
  const host = await connectHost();
  const { code } = await new Promise((r) => host.emit('host:create', r));
  const socks = names.map(() => connectPlayer());
  await Promise.all(socks.map((p) => new Promise((r) => p.on('connect', r))));
  const ids = [];
  for (const [i, n] of names.entries()) {
    const res = await new Promise((r) => socks[i].emit('player:join', { code, name: n }, r));
    ids.push(res.playerId || res.id);
  }
  return {
    host, code, socks, ids,
    act: (i, action, payload = {}) => socks[i].emit('player:action', { code, action, payload }),
    hostAct: (action) => host.emit('host:action', { code, action }),
    start: (type, config) => host.emit('host:startParty', { code, playlist: [type], config: { [type]: config } }),
    close: async () => { [host, ...socks].forEach((s) => s.close()); await wait(300); },
  };
}
function done(label) {
  if (failures) { console.log(`\n❌ ${failures} vérification(s) en échec`); process.exit(1); }
  console.log(`\n✅ ${label} : tout est OK`);
  process.exit(0);
}
module.exports = { check, nextEvent, wait, room, done };
