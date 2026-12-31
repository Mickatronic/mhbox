// 💰 La Cagnotte : chaîne de gains, mise à l'abri, perte sur erreur, vote d'élimination
// (égalité = le moins bon part), duel final et attribution de la cagnotte au vainqueur.
const { connectHost, connectPlayer } = require('./helpers');
const { LADDER, loadQuestions } = require('../server/games/cagnotte');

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

// Le test retrouve la bonne réponse en relisant les paquets (le serveur ne l'envoie jamais avant).
const bank = loadQuestions([], 'mixte');
function correctIndex(act) {
  const same = (x) => x.q === act.question && x.choices.length === act.choices.length && x.choices.every((c) => act.choices.includes(c));
  const q = bank.find(same);
  return q ? act.choices.indexOf(q.choices[q.correct]) : -1;
}

function unitTests() {
  console.log('▶ Contenu');
  check(bank.length > 1000, `questions jouables chargées depuis Quiz Duel (${bank.length})`);
  check(bank.every((q) => q.choices.length >= 2 && Number.isInteger(q.correct) && q.choices[q.correct] !== undefined), 'chaque question a une bonne réponse valide');
  check(loadQuestions([], 'difficile').every((q) => q.hard), 'niveau difficile : questions 🔥 seulement');
  check(LADDER.every((v, i) => !i || v > LADDER[i - 1]), 'la chaîne de gains est croissante');
}

async function fullGame() {
  console.log('▶ Partie complète à 3 joueurs');
  const host = await connectHost();
  const { code } = await new Promise((r) => host.emit('host:create', r));
  const names = ['Alice', 'Bob', 'Chloé'];
  const socks = names.map(() => connectPlayer());
  await Promise.all(socks.map((p) => new Promise((r) => p.on('connect', r))));
  const ids = [];
  for (let i = 0; i < socks.length; i++) ids.push((await new Promise((r) => socks[i].emit('player:join', { code, name: names[i] }, r))).playerId);
  const sockOf = (id) => socks[ids.indexOf(id)];
  const act = (id, action, payload) => sockOf(id).emit('player:action', { code, action, payload });

  let first = nextEvent(host, 'game:activate', (d) => d.type === 'cagnotte' && d.phase === 'chain');
  host.emit('host:startParty', { code, playlist: ['cagnotte'], config: { cagnotte: { roundSeconds: 60, answerSeconds: 10, voteSeconds: 15, finalQuestions: 2, revealSeconds: 3, level: 'mixte' } } });
  let a = await first;
  check(a.step === 0 && a.banked === 0 && ids.includes(a.activeId), 'manche 1 : chaîne à zéro, un joueur au tour');
  check(!('correct' in a) && !JSON.stringify(a).includes('"correct"'), 'la bonne réponse n\'est pas envoyée avec la question');

  // Deux bonnes réponses : la chaîne monte à LADDER[1].
  for (let k = 0; k < 2; k++) {
    const fb = nextEvent(host, 'game:activate', (d) => d.phase === 'chain' && d.feedback);
    act(a.activeId, 'answer', { choice: correctIndex(a) });
    const f = await fb;
    check(f.feedback.ok && f.step === k + 1, `bonne réponse n°${k + 1} : la chaîne monte (étape ${f.step})`);
    a = await nextEvent(host, 'game:activate', (d) => d.phase === 'chain' && !d.feedback && !d.bankedNow);
  }
  // Un autre joueur que celui au tour ne peut pas répondre.
  const other = ids.find((id) => id !== a.activeId);
  act(other, 'bank');
  act(a.activeId, 'bank');
  const banked = await nextEvent(host, 'game:activate', (d) => d.phase === 'chain' && d.bankedNow);
  check(banked.banked === LADDER[1] && banked.step === 0 && banked.bankedNow.id === a.activeId, `mise à l'abri : ${LADDER[1]} dans la cagnotte, chaîne remise à zéro`);

  // Bonne réponse puis erreur : la chaîne non protégée est perdue.
  let fb = nextEvent(host, 'game:activate', (d) => d.phase === 'chain' && d.feedback);
  act(a.activeId, 'answer', { choice: correctIndex(a) });
  await fb;
  a = await nextEvent(host, 'game:activate', (d) => d.phase === 'chain' && !d.feedback);
  fb = nextEvent(host, 'game:activate', (d) => d.phase === 'chain' && d.feedback);
  const wrong = (correctIndex(a) + 1) % a.choices.length;
  act(a.activeId, 'answer', { choice: wrong });
  const f = await fb;
  check(!f.feedback.ok && f.step === 0 && f.banked === LADDER[1], 'mauvaise réponse : chaîne perdue, la cagnotte à l\'abri reste');

  // Fin de manche forcée par l'hôte puis vote.
  const end = nextEvent(host, 'game:activate', (d) => d.phase === 'roundEnd');
  host.emit('host:action', { code, action: 'skipPhase' });
  const re = await end;
  check(re.pot === LADDER[1] && re.stats.length === 3, 'fin de manche : la cagnotte de la soirée est créditée, stats des 3 joueurs');
  const voteP = nextEvent(host, 'game:activate', (d) => d.phase === 'vote');
  host.emit('host:action', { code, action: 'skipPhase' });
  const v = await voteP;
  check(v.candidates.length === 3, 'vote : 3 candidats');
  // Égalité 1-1-1 : le moins bon de la manche part.
  const [x, y, z] = ids;
  const elimP = nextEvent(host, 'game:activate', (d) => d.phase === 'eliminated');
  act(x, 'vote', { target: x }); // vote contre soi-même : refusé
  act(x, 'vote', { target: y }); act(y, 'vote', { target: z }); act(z, 'vote', { target: x });
  const el = await elimP;
  const st = Object.fromEntries(re.stats.map((s) => [s.id, s]));
  const worst = [...ids].sort((p, q) => (st[p].correct - st[q].correct) || (st[q].wrong - st[p].wrong) || (st[p].banked - st[q].banked))[0];
  check(el.tie && el.out.id === worst, 'égalité des votes : le moins bon de la manche est écarté');
  check(el.finalNext && el.alive.length === 2, 'il reste 2 joueurs : duel final annoncé');

  // Duel final : 2 questions chacun ; le premier répond juste, le second se trompe.
  const finP = nextEvent(host, 'game:activate', (d) => d.phase === 'final' && !d.feedback);
  host.emit('host:action', { code, action: 'skipPhase' });
  let fa = await finP;
  const [f1, f2] = fa.finalists.map((p) => p.id);
  check(!fa.finalists.some((p) => p.id === el.out.id), 'l\'éliminé ne joue pas la finale');
  const scoresBefore = new Map();
  const endP = nextEvent(host, 'game:reveal', (d) => d.type === 'cagnotte' && d.phase === 'end', 30000);
  for (let turn = 0; turn < 4; turn++) {
    const me = fa.activeId;
    const choice = me === f1 ? correctIndex(fa) : (correctIndex(fa) + 1) % fa.choices.length;
    const next = Promise.race([
      nextEvent(host, 'game:activate', (d) => d.phase === 'final' && !d.feedback, 8000).catch(() => null),
      endP.then(() => null),
    ]);
    act(me, 'answer', { choice });
    fa = await next;
    if (!fa) break;
  }
  const result = await endP;
  check(result.winner && result.winner.id === f1, 'le finaliste qui a le plus de bonnes réponses gagne (victoire assurée avant la fin)');
  const winnerScore = result.scores.find((s) => s.id === f1).score;
  check(winnerScore >= result.pot + 100, `le vainqueur empoche la cagnotte (${result.pot}) en plus de ses points`);
  check(result.ranking[0].id === f1 && result.ranking[2].id === el.out.id, 'classement : vainqueur, finaliste, puis éliminés');
  scoresBefore.clear();

  const finished = nextEvent(host, 'game:finished', () => true);
  host.emit('host:action', { code, action: 'finish' });
  await finished;
  check(true, 'fin du jeu : retour à la soirée');
  [host, ...socks].forEach((s) => s.close());
}

async function main() {
  unitTests();
  await fullGame();
  if (failures) { console.log(`\n❌ ${failures} vérification(s) en échec`); process.exit(1); }
  console.log('\n✅ La Cagnotte : tout est OK');
  process.exit(0);
}
main().catch((e) => { console.error('❌', e); process.exit(1); });
