// 📅 Frise Express : événements valides (années entières, aucune date dans l'intitulé), cartes
// d'années différentes, ordre envoyé validé, points (cartes bien placées, frise parfaite, première).
const { connectHost, connectPlayer } = require('./helpers');
const { loadEvents } = require('../server/games/frise');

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
const events = loadEvents([]);
const yearOf = (label) => events.find((e) => e.label === label).year;

async function main() {
  console.log('▶ Contenu');
  check(events.length >= 120, `événements chargés (${events.length})`);
  check(events.every((e) => Number.isInteger(e.year)), 'chaque événement a une année entière');
  check(events.every((e) => !/\b(1\d{3}|20\d{2})\b/.test(e.label)), 'aucun intitulé ne donne sa date');

  console.log('▶ Partie à 2 joueurs');
  const host = await connectHost();
  const { code } = await new Promise((r) => host.emit('host:create', r));
  const socks = [connectPlayer(), connectPlayer()];
  await Promise.all(socks.map((p) => new Promise((r) => p.on('connect', r))));
  for (const [i, n] of ['Alice', 'Bob'].entries()) await new Promise((r) => socks[i].emit('player:join', { code, name: n }, r));
  const send = (i, order) => socks[i].emit('player:action', { code, action: 'order', payload: { order } });

  const orderP = nextEvent(host, 'game:activate', (d) => d.type === 'frise' && d.phase === 'order');
  host.emit('host:startParty', { code, playlist: ['frise'], config: { frise: { rounds: 1, cards: 5, roundSeconds: 60, revealSeconds: 5 } } });
  const o = await orderP;
  check(o.cards.length === 5 && o.cards.every((c) => !('year' in c)), '5 cartes, sans leurs dates');
  check(new Set(o.cards.map((c) => yearOf(c.label))).size === 5, 'les 5 cartes ont des années différentes');
  const truth = o.cards.slice().sort((a, b) => yearOf(a.label) - yearOf(b.label)).map((c) => c.id);

  send(1, truth.slice(0, 3));                                  // incomplet : refusé
  const swapped = [truth[1], truth[0], ...truth.slice(2)];      // 3 bien placées
  const revealP = nextEvent(host, 'game:activate', (d) => d.phase === 'reveal');
  send(0, truth);
  send(1, swapped);
  const r = await revealP;
  const res = Object.fromEntries(r.results.map((x) => [x.name, x]));
  check(res.Alice.points === 5 * 40 + 100 + 50 && res.Alice.perfect && res.Alice.first, `Alice : frise parfaite et première = ${res.Alice.points}`);
  check(res.Bob.correct === 3 && res.Bob.points === 120, `Bob : 3 cartes bien placées = ${res.Bob.points}`);
  check(r.cards.every((c, i) => !i || c.year > r.cards[i - 1].year), 'révélation : la frise dans l\'ordre, avec les années');
  const end = await nextEvent(host, 'game:reveal', (d) => d.type === 'frise' && d.phase === 'end', 9000);
  check(end.ranking[0].name === 'Alice' && end.ranking[0].perfect === 1, 'fin : Alice 1re');
  [host, ...socks].forEach((s) => s.close());
  await new Promise((r) => setTimeout(r, 300));
  if (failures) { console.log(`\n❌ ${failures} vérification(s) en échec`); process.exit(1); }
  console.log('\n✅ Frise Express : tout est OK');
  process.exit(0);
}
main().catch((e) => { console.error('❌', e); process.exit(1); });
