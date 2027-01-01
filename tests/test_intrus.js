// 🕵️ L'Intrus caché : un seul intrus sans le lieu, chaîne de questions (pas de retour immédiat),
// demande de vote à la majorité, vote, dernière chance de l'intrus, points, fin.
const { check, nextEvent, wait, room, done } = require('./lib_game');
const { loadPlaces } = require('../server/games/intrus');

async function main() {
  console.log('▶ Contenu');
  check(loadPlaces([]).length >= 60, `lieux (${loadPlaces([]).length})`);
  console.log('▶ Partie à 4 joueurs');
  const r = await room(['Alice', 'Bob', 'Chloé', 'Dan']);
  const roles = r.socks.map(() => null);
  r.socks.forEach((s, i) => s.on('game:privateData', d => { if (d.type === 'intrus' && 'intrus' in d) roles[i] = d; }));
  r.start('intrus', { rounds: 1, discussSeconds: 120, voteSeconds: 30, revealSeconds: 10 });
  const d1 = await nextEvent(r.host, 'game:activate', d => d.type === 'intrus' && d.phase === 'discuss', 9000);
  await wait(200);
  const spy = roles.findIndex(x => x && x.intrus);
  check(roles.filter(x => x && x.intrus).length === 1, 'un seul intrus');
  const place = roles.find(x => x && !x.intrus).place.name;
  check(roles.every(x => x.intrus || x.place.name === place), `les civils ont tous le même lieu (${place})`);
  check(roles[spy].choices.length === 16 && roles[spy].choices.some(p => p.name === place), 'l\'intrus a une liste de 16 lieux dont le bon');
  check(!JSON.stringify(d1).includes(place), 'le lieu n\'est pas envoyé à la TV');
  const a = r.ids.indexOf(d1.activeId), b = (a + 1) % 4;
  r.act(b, 'ask', { target: r.ids[a] }); // pas son tour : ignoré
  r.act(a, 'ask', { target: r.ids[b] });
  const d2 = await nextEvent(r.host, 'game:activate', d => d.type === 'intrus' && d.phase === 'discuss' && d.asks === 1);
  check(d2.activeId === r.ids[b] && d2.lastAskerId === r.ids[a], 'celui qui a répondu interroge à son tour');
  r.act(b, 'ask', { target: r.ids[a] }); // retour immédiat interdit
  await wait(200);
  r.act(0, 'wantVote'); r.act(1, 'wantVote');
  await wait(200);
  r.act(2, 'wantVote'); // 3/4 > moitié
  await nextEvent(r.host, 'game:activate', d => d.type === 'intrus' && d.phase === 'vote');
  r.ids.forEach((id, i) => { if (i !== spy) r.act(i, 'vote', { target: r.ids[spy] }); });
  r.act(spy, 'vote', { target: r.ids[(spy + 1) % 4] });
  const g = await nextEvent(r.host, 'game:activate', d => d.type === 'intrus' && d.phase === 'guess');
  check(g.caught && g.activeId === r.ids[spy], 'intrus démasqué, il tente le lieu');
  r.act(spy, 'guess', { name: place });
  const rv = await nextEvent(r.host, 'game:activate', d => d.type === 'intrus' && d.phase === 'reveal');
  const gains = Object.fromEntries(rv.gains.map(x => [x.name, x.points]));
  const names = ['Alice', 'Bob', 'Chloé', 'Dan'];
  check(rv.found && gains[names[spy]] === 150 && names.filter((n, i) => i !== spy).every(n => gains[n] === 100), 'civils +100, intrus qui devine le lieu +150');
  r.hostAct('skipPhase');
  const end = await nextEvent(r.host, 'game:reveal', d => d.type === 'intrus' && d.phase === 'end');
  check(end.ranking.length === 4 && end.ranking.find(x => x.name === names[spy]).found === 1, 'fin : statistiques');
  await r.close();
  done("L'Intrus caché");
}
main().catch((e) => { console.error('❌', e); process.exit(1); });
