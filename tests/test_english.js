// 🎩 So British ! : contenu (bonne version + 3 pièges distincts, niveaux), une seule réponse
// comptée, points (100 + bonus de rapidité, rien si faux), filtre de difficulté, fin de partie.
const { connectHost, connectPlayer } = require('./helpers');
const { loadItems } = require('../server/games/english');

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
const all = loadItems([]);
const itemOf = (fr) => all.find((x) => x.fr === fr);

async function main() {
  console.log('▶ Contenu');
  check(all.length >= 120, `phrases chargées (${all.length})`);
  check(all.every((x) => x.traps.length === 3 && new Set([x.en, ...x.traps]).size === 4), 'chaque phrase a 3 pièges distincts de la bonne réponse');
  check(all.every((x) => [1, 2, 3].includes(x.level)), 'chaque phrase a un niveau');
  check(all.filter((x) => x.note).length >= all.length - 5, 'presque toutes les phrases ont une explication');

  console.log('▶ Partie à 2 joueurs, 3 phrases, difficulté facile');
  const host = await connectHost();
  const { code } = await new Promise((r) => host.emit('host:create', r));
  const socks = [connectPlayer(), connectPlayer()];
  await Promise.all(socks.map((p) => new Promise((r) => p.on('connect', r))));
  const ids = [];
  for (const [i, n] of ['Alice', 'Bob'].entries()) {
    const res = await new Promise((r) => socks[i].emit('player:join', { code, name: n }, r));
    ids.push(res.playerId || res.id);
  }
  host.emit('host:startParty', { code, playlist: ['english'], config: { english: { rounds: 3, difficulty: 'facile', answerSeconds: 15, revealSeconds: 10 } } });

  const q1 = await nextEvent(host, 'game:activate', (d) => d.type === 'english' && d.phase === 'answer' && d.index === 1, 9000);
  check(q1.choices.length === 4 && q1.total === 3, '4 versions proposées, 3 phrases');
  const it = itemOf(q1.fr);
  check(it && it.level === 1, 'difficulté facile : phrase de niveau 1');
  const good = q1.choices.indexOf(it.en);
  const bad = (good + 1) % 4;
  socks[0].emit('player:action', { code, action: 'answer', payload: { choice: good } });
  socks[0].emit('player:action', { code, action: 'answer', payload: { choice: bad } }); // ignorée
  await new Promise((r) => setTimeout(r, 100));
  socks[1].emit('player:action', { code, action: 'answer', payload: { choice: bad } });
  const r1 = await nextEvent(host, 'game:activate', (d) => d.type === 'english' && d.phase === 'reveal' && d.index === 1);
  const ra = r1.results.find((r) => r.name === 'Alice'), rb = r1.results.find((r) => r.name === 'Bob');
  check(ra.ok && ra.points >= 140 && ra.points <= 150, `Alice juste et rapide : +${ra.points}`);
  check(!rb.ok && rb.points === 0, 'Bob faux : 0 point, sans pénalité');
  check(r1.choices[good].correct && r1.choices[good].voters.includes('Alice') && r1.choices[bad].voters.includes('Bob'), 'la révélation montre qui a voté quoi');
  check(!!r1.note, 'une explication est affichée');

  host.emit('host:action', { code, action: 'skipPhase' });
  await nextEvent(host, 'game:activate', (d) => d.type === 'english' && d.phase === 'answer' && d.index === 2);
  host.emit('host:action', { code, action: 'skipPhase' });
  const r2 = await nextEvent(host, 'game:activate', (d) => d.type === 'english' && d.phase === 'reveal' && d.index === 2);
  check(r2.results.every((r) => !r.answered && r.points === 0), 'sans réponse : 0 point');
  host.emit('host:action', { code, action: 'skipPhase' });
  await nextEvent(host, 'game:activate', (d) => d.type === 'english' && d.phase === 'answer' && d.index === 3);
  host.emit('host:action', { code, action: 'skipPhase' });
  await nextEvent(host, 'game:activate', (d) => d.type === 'english' && d.phase === 'reveal' && d.index === 3);
  host.emit('host:action', { code, action: 'skipPhase' });
  const end = await nextEvent(host, 'game:reveal', (d) => d.type === 'english' && d.phase === 'end');
  check(end.ranking[0].name === 'Alice' && end.ranking[0].good === 1 && end.total === 3, `fin : Alice 1re avec 1/3 (${end.ranking[0].points} pts)`);

  [host, ...socks].forEach((s) => s.close());
  await new Promise((r) => setTimeout(r, 300));
  if (failures) { console.log(`\n❌ ${failures} vérification(s) en échec`); process.exit(1); }
  console.log('\n✅ So British ! : tout est OK');
  process.exit(0);
}
main().catch((e) => { console.error('❌', e); process.exit(1); });
