// 🔔 Buzzer : seul le premier qui buzze répond ; erreur = pénalité et blocage, les autres peuvent
// rebuzzer ; bonne réponse = +100 ; fin de partie.
const { check, nextEvent, wait, room, done } = require('./lib_game');

async function main() {
  console.log('▶ Partie à 3 joueurs, 3 questions');
  const r = await room(['Alice', 'Bob', 'Chloé']);
  r.start('buzzer', { rounds: 3, buzzSeconds: 20, answerSeconds: 5, revealSeconds: 10 });
  const q = await nextEvent(r.host, 'game:activate', (d) => d.type === 'buzzer' && d.phase === 'buzz' && d.index === 1, 9000);
  check(!q.choices && q.q, 'la question s\'affiche sans les propositions');
  r.act(1, 'buzz');
  r.act(0, 'buzz'); // trop tard
  const a1 = await nextEvent(r.host, 'game:activate', (d) => d.type === 'buzzer' && d.phase === 'answer');
  check(a1.activeId === r.ids[1] && a1.buzzerName === 'Bob' && a1.choices.length >= 3, 'Bob a buzzé le premier : lui seul répond');
  r.act(0, 'answer', { choice: 0 }); // pas son tour : ignoré
  // Bob se trompe exprès : on cherche la bonne réponse via la révélation plus tard, donc on choisit au hasard
  // puis on vérifie la cohérence avec la révélation.
  r.act(1, 'answer', { choice: 0 });
  const after = await nextEvent(r.host, 'game:activate', (d) => d.type === 'buzzer' && (d.phase === 'buzz' || d.phase === 'reveal'));
  if (after.phase === 'reveal') {
    check(after.correct === 0 && after.winner && after.winner.name === 'Bob', 'Bob avait la bonne réponse : +100 et révélation');
  } else {
    check(after.locked.some((l) => l.name === 'Bob') && after.reopened, 'Bob s\'est trompé : bloqué, les buzzers rouvrent');
    r.act(1, 'buzz'); // bloqué : ignoré
    await wait(80);
    r.act(2, 'buzz');
    const a2 = await nextEvent(r.host, 'game:activate', (d) => d.type === 'buzzer' && d.phase === 'answer');
    check(a2.buzzerName === 'Chloé', 'Bob bloqué ne peut pas rebuzzer ; Chloé prend la main');
    r.hostAct('skipPhase');
    const rv = await nextEvent(r.host, 'game:activate', (d) => d.type === 'buzzer' && d.phase === 'reveal');
    check(!rv.winner && rv.tries.length === 1 && rv.tries[0].name === 'Bob' && !rv.tries[0].ok, 'révélation : l\'essai raté de Bob est listé');
  }
  r.hostAct('skipPhase');
  await nextEvent(r.host, 'game:activate', (d) => d.type === 'buzzer' && d.phase === 'buzz' && d.index === 2);
  r.act(0, 'buzz');
  const a3 = await nextEvent(r.host, 'game:activate', (d) => d.type === 'buzzer' && d.phase === 'answer' && d.index === 2);
  const p3 = nextEvent(r.host, 'game:activate', (d) => d.type === 'buzzer' && d.index === 2 && (d.phase === 'buzz' || d.phase === 'reveal'), 9000);
  check(a3.answerDeadline - Date.now() <= 5200, 'le temps de réponse est limité');
  const t3 = await p3; // Alice ne répond pas : trop lente
  check(t3.phase === 'buzz' ? t3.locked.some((l) => l.name === 'Alice') : true, 'sans réponse à temps : Alice est bloquée');
  r.hostAct('skipPhase');
  if (t3.phase === 'buzz') await nextEvent(r.host, 'game:activate', (d) => d.type === 'buzzer' && d.phase === 'reveal' && d.index === 2);
  r.hostAct('skipPhase');
  await nextEvent(r.host, 'game:activate', (d) => d.type === 'buzzer' && d.phase === 'buzz' && d.index === 3);
  r.hostAct('skipPhase');
  await nextEvent(r.host, 'game:activate', (d) => d.type === 'buzzer' && d.phase === 'reveal' && d.index === 3);
  r.hostAct('skipPhase');
  const end = await nextEvent(r.host, 'game:reveal', (d) => d.type === 'buzzer' && d.phase === 'end');
  const alice = end.ranking.find((x) => x.name === 'Alice');
  check(alice.wrong === 1 && alice.points === -50 && alice.buzzes === 1, `fin : Alice 1 buzz raté, −50 (${alice.points})`);
  await r.close();
  done('Buzzer');
}
main().catch((e) => { console.error('❌', e); process.exit(1); });
