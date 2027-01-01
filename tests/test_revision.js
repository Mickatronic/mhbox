// 🎓 Révisions Flash : contenu (fiches complètes, niveaux), chaque fiche interrogeable sous
// plusieurs angles avec 4 choix distincts, points (100 + rapidité, rien si faux), fiche complète à
// la révélation, fiche ratée qui revient sous un autre angle (« Rappel »), fiches à revoir en fin.
const { connectHost, connectPlayer } = require('./helpers');
const { loadCards, buildQuestion } = require('../server/games/revision');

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
const pool = loadCards([]);

async function main() {
  console.log('▶ Contenu');
  check(pool.length >= 140, `fiches chargées (${pool.length})`);
  check(pool.every((c) => [1, 2, 3].includes(c.level) && c.idea.length >= 20), 'chaque fiche a un niveau et une idée clé');
  const packs = new Set(pool.map((c) => c.pack));
  check(['Théories économiques', 'Théories du management', 'Management des SI', 'Rhétorique', 'Influence & manipulation'].every((p) => packs.has(p)), 'les 5 paquets sont là');
  let bad = 0;
  for (const c of pool) for (const m of ['idea', 'author', 'example', 'concept']) {
    const q = buildQuestion(c, pool, m);
    if (!q || q.choices.length !== 4 || new Set(q.choices).size !== 4 || !q.choices.includes(q.answer)) bad++;
    if (q && m === 'author' && c.author && q.mode !== 'author') bad++;
  }
  check(!bad, 'chaque fiche donne une question à 4 choix distincts, sous chaque angle possible');

  console.log('▶ Partie à 2 joueurs, 5 questions, angle « notion → auteur »');
  const host = await connectHost();
  const { code } = await new Promise((r) => host.emit('host:create', r));
  const socks = [connectPlayer(), connectPlayer()];
  await Promise.all(socks.map((p) => new Promise((r) => p.on('connect', r))));
  for (const [i, n] of ['Alice', 'Bob'].entries()) await new Promise((r) => socks[i].emit('player:join', { code, name: n }, r));
  host.emit('host:startParty', { code, playlist: ['revision'], config: { revision: { rounds: 5, mode: 'author', packNames: ['Théories du management'], answerSeconds: 15, revealSeconds: 10 } } });

  const q1 = await nextEvent(host, 'game:activate', (d) => d.type === 'revision' && d.phase === 'answer' && d.index === 1, 9000);
  check(q1.choices.length === 4 && q1.total === 5 && q1.mode === 'author', 'question « notion → auteur », 4 choix, 5 questions');
  const card = pool.find((c) => c.concept === q1.prompt);
  const good = q1.choices.indexOf(card.author);
  check(good >= 0 && card.pack === 'Théories du management', 'la bonne réponse est l\'auteur de la fiche, du paquet choisi');
  socks[0].emit('player:action', { code, action: 'answer', payload: { choice: good } });
  socks[0].emit('player:action', { code, action: 'answer', payload: { choice: (good + 1) % 4 } }); // ignorée
  await new Promise((r) => setTimeout(r, 100));
  socks[1].emit('player:action', { code, action: 'answer', payload: { choice: (good + 1) % 4 } });
  const r1 = await nextEvent(host, 'game:activate', (d) => d.type === 'revision' && d.phase === 'reveal' && d.index === 1);
  const ra = r1.results.find((r) => r.name === 'Alice'), rb = r1.results.find((r) => r.name === 'Bob');
  check(ra.ok && ra.points >= 140 && ra.points <= 150 && !rb.ok && rb.points === 0, `Alice juste (+${ra.points}), Bob faux (0)`);
  check(r1.fiche.concept === card.concept && r1.fiche.idea === card.idea && r1.fiche.author === card.author, 'la révélation montre la fiche complète');
  check(r1.willReturn === true, 'ratée par la moitié des joueurs : la fiche reviendra');

  host.emit('host:action', { code, action: 'skipPhase' });
  const seen = [q1];
  let recall = null;
  for (let i = 2; i <= 5; i++) {
    const q = await nextEvent(host, 'game:activate', (d) => d.type === 'revision' && d.phase === 'answer' && d.index === i);
    seen.push(q);
    if (q.recall && !recall) recall = q;
    host.emit('host:action', { code, action: 'skipPhase' });
    await nextEvent(host, 'game:activate', (d) => d.type === 'revision' && d.phase === 'reveal' && d.index === i);
    host.emit('host:action', { code, action: 'skipPhase' });
  }
  check(recall && recall.index === 4 && recall.mode !== 'author', `la fiche ratée revient en question 4 sous un autre angle (${recall && recall.mode})`);
  const end = await nextEvent(host, 'game:reveal', (d) => d.type === 'revision' && d.phase === 'end');
  check(end.ranking[0].name === 'Alice' && end.ranking[0].good === 1 && end.total === 5, `fin : Alice 1re avec 1/5 (${end.ranking[0].points} pts)`);
  check(end.review.some((f) => f.concept === card.concept) && end.ranking.find((r) => r.name === 'Bob').missed.includes(card.concept), 'les fiches ratées sont listées à revoir');

  [host, ...socks].forEach((s) => s.close());
  await new Promise((r) => setTimeout(r, 300));
  if (failures) { console.log(`\n❌ ${failures} vérification(s) en échec`); process.exit(1); }
  console.log('\n✅ Révisions Flash : tout est OK');
  process.exit(0);
}
main().catch((e) => { console.error('❌', e); process.exit(1); });
