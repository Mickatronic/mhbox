// 🔗 Quatre à Quatre : grilles valides, groupe juste / faux / « presque », dernier groupe rangé
// automatiquement, limite d'erreurs, points (groupes, grille complète, premier à finir).
const { connectHost, connectPlayer } = require('./helpers');
const { loadPuzzles } = require('../server/games/quatre');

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
const puzzles = loadPuzzles([]);
const puzzleOf = (words) => puzzles.find((p) => p.groups.flatMap((g) => g.words).every((w) => words.includes(w)));

async function main() {
  console.log('▶ Contenu');
  check(puzzles.length >= 20, `grilles chargées (${puzzles.length})`);
  check(puzzles.every((p) => new Set(p.groups.flatMap((g) => g.words.map((w) => w.toLowerCase()))).size === 16), 'chaque grille a 16 mots différents');

  console.log('▶ Partie à 2 joueurs');
  const host = await connectHost();
  const { code } = await new Promise((r) => host.emit('host:create', r));
  const socks = [connectPlayer(), connectPlayer()];
  await Promise.all(socks.map((p) => new Promise((r) => p.on('connect', r))));
  const ids = [];
  for (const [i, n] of ['Alice', 'Bob'].entries()) ids.push((await new Promise((r) => socks[i].emit('player:join', { code, name: n }, r))).playerId);
  const guess = (i, words) => socks[i].emit('player:action', { code, action: 'guess', payload: { words } });
  const priv = (i, pred) => nextEvent(socks[i], 'game:privateData', (d) => d.type === 'quatre' && pred(d));

  const playP = nextEvent(host, 'game:activate', (d) => d.type === 'quatre' && d.phase === 'play');
  host.emit('host:startParty', { code, playlist: ['quatre'], config: { quatre: { rounds: 1, roundSeconds: 120, maxMistakes: 2, revealSeconds: 5 } } });
  const play = await playP;
  const pz = puzzleOf(play.words);
  check(play.words.length === 16 && pz, 'grille de 16 mots affichée');
  check(!JSON.stringify(play).includes(pz.groups[0].label), 'les libellés des groupes ne sont pas envoyés pendant le jeu');
  const [g0, g1, g2] = pz.groups;

  // Alice : un groupe juste, un « presque », puis deux justes → le 4e se range tout seul.
  let p = priv(0, (d) => d.last && d.last.result === 'ok');
  guess(0, g0.words);
  let d = await p;
  check(d.found.length === 1 && d.remaining.length === 12, 'groupe juste : rangé, 12 mots restants');
  p = priv(0, (d) => d.last && d.last.result === 'near');
  guess(0, [...g1.words.slice(0, 3), g2.words[0]]);
  d = await p;
  check(d.mistakes === 1, '3 mots sur 4 : « presque », une erreur');
  p = priv(0, (d) => d.last && d.last.result === 'already');
  guess(0, [...g1.words.slice(0, 3), g2.words[0]]);
  check(!!(await p), 'la même combinaison n\'est pas comptée deux fois');
  guess(0, g1.words);
  p = priv(0, (d) => d.done);
  guess(0, g2.words);
  d = await p;
  check(d.found.length === 4 && d.remaining.length === 0, '3 groupes trouvés : le 4e se range tout seul, grille terminée');

  // Bob : deux erreurs → plus d'essais → fin de la grille pour tous.
  const revealP = nextEvent(host, 'game:activate', (d) => d.phase === 'reveal');
  const wrong = [g0.words[0], g1.words[0], g2.words[0], pz.groups[3].words[0]];
  guess(1, wrong);
  await priv(1, (d) => d.mistakes === 1);
  guess(1, [g0.words[1], g1.words[1], g2.words[1], pz.groups[3].words[1]]);
  const r = await revealP;
  const res = Object.fromEntries(r.results.map((x) => [x.name, x]));
  check(res.Alice.points === 550 && res.Alice.first, `Alice : 4 groupes (400) + complète (100) + première (50) = ${res.Alice.points}`);
  check(res.Bob.points === 0 && res.Bob.mistakes === 2, 'Bob : 2 erreurs, plus d\'essais, 0 point');
  check(r.groups.length === 4 && r.groups[0].label, 'révélation : les 4 groupes et leurs liens');
  const end = await nextEvent(host, 'game:reveal', (d) => d.type === 'quatre' && d.phase === 'end', 9000);
  check(end.ranking[0].name === 'Alice' && end.ranking[0].perfect === 0, 'fin : Alice 1re (une erreur, donc pas de grille parfaite)');
  [host, ...socks].forEach((s) => s.close());
  await new Promise((r) => setTimeout(r, 300));
  if (failures) { console.log(`\n❌ ${failures} vérification(s) en échec`); process.exit(1); }
  console.log('\n✅ Quatre à Quatre : tout est OK');
  process.exit(0);
}
main().catch((e) => { console.error('❌', e); process.exit(1); });
