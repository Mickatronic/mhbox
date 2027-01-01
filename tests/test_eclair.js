// 🚦 Vrai ou Faux Éclair : contenu (packs + vrai/faux du Quiz Duel), une seule réponse,
// points (50 + bonus de rapidité, −20 sans passer sous 0), série, sans réponse = 0.
const { connectHost, connectPlayer } = require('./helpers');
const { loadStatements, pickStatements } = require('../server/games/eclair');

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
const all = loadStatements([], true);
const truthOf = (q) => all.find((s) => s.q === q).correct;

async function main() {
  console.log('▶ Contenu');
  const own = loadStatements([], false);
  check(own.length >= 50 && all.length >= own.length + 150, `affirmations : ${own.length} propres, ${all.length} avec le Quiz Duel`);
  check(all.every((s) => typeof s.correct === 'boolean'), 'chaque affirmation est vraie ou fausse');
  const ownTrue = own.filter((s) => s.correct).length;
  check(ownTrue / own.length > 0.4 && ownTrue / own.length < 0.6, `contenu équilibré : ${ownTrue} vraies / ${own.length - ownTrue} fausses`);

  console.log('▶ Tirage');
  let balanced = true, runsOk = true;
  for (let k = 0; k < 30; k++) {
    const p = pickStatements(all, 20);
    const t = p.filter((s) => s.correct).length;
    if (p.length !== 20 || t < 8 || t > 12) balanced = false;
    for (let i = 3; i < p.length; i++) if ([1, 2, 3].every((d) => p[i - d].correct === p[i].correct)) runsOk = false;
  }
  check(balanced, 'chaque partie de 20 contient entre 8 et 12 VRAI (40 à 60 %)');
  check(runsOk, 'jamais plus de 3 réponses identiques d\'affilée');
  const seen = new Set(), batches = Math.floor(own.length / 20);
  let repeat = 0;
  for (let k = 0; k < batches; k++) pickStatements(own, 20).forEach((s) => { if (seen.has(s.q)) repeat++; seen.add(s.q); });
  // l'équilibrage peut épuiser une des deux couleurs un peu avant l'autre : on tolère quelques reprises en fin de cycle
  check(repeat <= 20, `${batches} parties d'affilée : ${seen.size} affirmations différentes, ${repeat} reprise(s) seulement`);

  console.log('▶ Partie à 3 joueurs, 3 affirmations');
  const host = await connectHost();
  const { code } = await new Promise((r) => host.emit('host:create', r));
  const names = ['Alice', 'Bob', 'Chloé'];
  const socks = names.map(() => connectPlayer());
  await Promise.all(socks.map((p) => new Promise((r) => p.on('connect', r))));
  for (const [i, n] of names.entries()) await new Promise((r) => socks[i].emit('player:join', { code, name: n }, r));
  const ans = (i, value) => socks[i].emit('player:action', { code, action: 'answer', payload: { value } });

  let aP = nextEvent(host, 'game:activate', (d) => d.type === 'eclair' && d.phase === 'answer');
  host.emit('host:startParty', { code, playlist: ['eclair'], config: { eclair: { count: 5, answerSeconds: 6, revealSeconds: 2 } } });
  let a = await aP;
  check(a.total === 5 && !('correct' in a), '5 affirmations, la réponse n\'est pas envoyée avant la fin');

  // 1 : Alice juste (vite), Bob faux (à 0 : pas de négatif), Chloé ne répond pas → minuteur.
  let t = truthOf(a.statement);
  let rP = nextEvent(host, 'game:activate', (d) => d.phase === 'reveal' && d.index === 1, 9000);
  ans(0, t); ans(0, !t); ans(1, !t);
  let r = await rP;
  let res = Object.fromEntries(r.results.map((x) => [x.name, x]));
  check(res.Alice.ok && res.Alice.points >= 90 && res.Alice.points <= 100, `1 : Alice juste et rapide = ${res.Alice.points} (2e réponse ignorée)`);
  check(res.Bob.points === 0 && !res.Bob.ok, '1 : Bob se trompe à 0 pt : pas de score négatif');
  check(!res.Chloé.answered && res.Chloé.points === 0, '1 : Chloé sans réponse : 0');
  check(r.fastest && r.fastest.name === 'Alice', '1 : Alice la plus rapide');

  // 2 et 3 : Bob juste puis faux → −20 ; Alice juste ×3 → série.
  for (const k of [2, 3]) {
    a = await nextEvent(host, 'game:activate', (d) => d.phase === 'answer' && d.index === k, 9000);
    t = truthOf(a.statement);
    rP = nextEvent(host, 'game:activate', (d) => d.phase === 'reveal' && d.index === k);
    ans(0, t); ans(1, k === 2 ? t : !t); ans(2, t);
    r = await rP;
  }
  res = Object.fromEntries(r.results.map((x) => [x.name, x]));
  check(res.Bob.points === -20, '3 : Bob se trompe avec des points en poche : −20');
  check(res.Alice.streak === 3, '3 : Alice a une série de 3');
  host.emit('host:action', { code, action: 'skipPhase' });
  await nextEvent(host, 'game:activate', (d) => d.phase === 'answer' && d.index === 4);
  host.emit('host:action', { code, action: 'skipPhase' });
  await nextEvent(host, 'game:activate', (d) => d.phase === 'reveal' && d.index === 4);
  const end = await nextEvent(host, 'game:reveal', (d) => d.type === 'eclair' && d.phase === 'end', 12000);
  check(end.ranking[0].name === 'Alice' && end.ranking[0].good === 3 && end.ranking[0].best === 3, 'fin : Alice 1re, 3 justes, série de 3');
  check(end.ranking.every((x) => x.points >= 0), 'aucun total négatif');
  [host, ...socks].forEach((s) => s.close());
  await new Promise((r) => setTimeout(r, 300));
  if (failures) { console.log(`\n❌ ${failures} vérification(s) en échec`); process.exit(1); }
  console.log('\n✅ Vrai ou Faux Éclair : tout est OK');
  process.exit(0);
}
main().catch((e) => { console.error('❌', e); process.exit(1); });
