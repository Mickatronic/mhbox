// 🤥 Deux vérités, un mensonge : écriture (validation), votes sans l'auteur, points (+100 au
// détective, +50 au menteur par joueur berné), tous les auteurs passent, fin de partie.
const { check, nextEvent, wait, room, done } = require('./lib_game');

async function main() {
  console.log('▶ Partie à 3 joueurs');
  const r = await room(['Alice', 'Bob', 'Chloé']);
  r.start('verites', { writeSeconds: 60, voteSeconds: 20, revealSeconds: 10 });
  const w = await nextEvent(r.host, 'game:activate', (d) => d.type === 'verites' && d.phase === 'write', 9000);
  check(w.waiting.length === 3, 'tout le monde doit écrire');
  const err = nextEvent(r.socks[0], 'game:privateData', (d) => d.type === 'verites' && d.error);
  r.act(0, 'submit', { items: ['a', 'b', 'c'], lie: 1 });
  check(!!(await err).error, 'affirmations trop courtes : refusées');
  const sheets = {
    Alice: ['J\'ai vu une aurore boréale', 'Je parle japonais', 'J\'ai un chat nommé Pixel'],
    Bob: ['J\'ai couru un marathon', 'Je déteste le chocolat', 'J\'ai grandi à Lille'],
    Chloé: ['Je joue du violon', 'J\'ai sauté en parachute', 'Je collectionne les timbres'],
  };
  const lies = { Alice: 1, Bob: 1, Chloé: 2 };
  ['Alice', 'Bob', 'Chloé'].forEach((n, i) => r.act(i, 'submit', { items: sheets[n], lie: lies[n] }));
  const seen = [];
  for (let t = 1; t <= 3; t++) {
    const v = await nextEvent(r.host, 'game:activate', (d) => d.type === 'verites' && d.phase === 'vote' && d.turn === t);
    seen.push(v.authorName);
    const lieText = sheets[v.authorName][lies[v.authorName]];
    const lieIdx = v.items.indexOf(lieText);
    check(v.items.length === 3 && lieIdx >= 0 && v.expected === 2, `tour ${t} : ${v.authorName}, 3 affirmations, 2 votants`);
    const authorI = ['Alice', 'Bob', 'Chloé'].indexOf(v.authorName);
    r.act(authorI, 'vote', { choice: lieIdx }); // l'auteur ne vote pas
    const others = [0, 1, 2].filter((i) => i !== authorI);
    r.act(others[0], 'vote', { choice: lieIdx });
    r.act(others[1], 'vote', { choice: (lieIdx + 1) % 3 });
    const rv = await nextEvent(r.host, 'game:activate', (d) => d.type === 'verites' && d.phase === 'reveal' && d.turn === t);
    check(rv.items[lieIdx].lie && rv.found.length === 1 && rv.fooledCount === 1 && rv.authorPoints === 50, 'un détective (+100), un berné (+50 au menteur)');
    r.hostAct('skipPhase');
  }
  check(new Set(seen).size === 3, 'chaque joueur passe une fois');
  const end = await nextEvent(r.host, 'game:reveal', (d) => d.type === 'verites' && d.phase === 'end');
  const tot = end.ranking.reduce((s, x) => s + x.points, 0);
  check(tot === 3 * 150 && end.ranking.every((x) => x.fooled === 1), `fin : ${tot} points distribués, chacun a berné 1 joueur`);
  await r.close();
  done('Deux vérités, un mensonge');
}
main().catch((e) => { console.error('❌', e); process.exit(1); });
