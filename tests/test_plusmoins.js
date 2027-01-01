// ⚖️ Plus ou moins : contenus (écart suffisant, bon gagnant, plus petit pour les dates), points
// (rapidité + série), une seule réponse, fin.
const { check, nextEvent, room, done } = require('./lib_game');
const { loadPacksPM, buildDuels, distinct } = require('../server/games/plusmoins');

async function main() {
  console.log('▶ Contenu');
  const packs = loadPacksPM([]);
  check(packs.length >= 7 && packs.reduce((s, p) => s + p.items.length, 0) >= 200, `${packs.length} paquets, ${packs.reduce((s, p) => s + p.items.length, 0)} éléments`);
  const duels = buildDuels(packs, 200);
  check(duels.every(d => distinct(d.pack, d.a, d.b)), 'chaque duel a un écart suffisant');
  check(duels.every(d => { const w = d.winner === 0 ? d.a : d.b, l = d.winner === 0 ? d.b : d.a; return d.pack.more ? w.value > l.value : w.value < l.value; }), 'le gagnant est toujours le bon (plus grand / plus ancien)');
  console.log('▶ Partie à 2 joueurs');
  const r = await room(['Alice', 'Bob']);
  r.start('plusmoins', { rounds: 5, answerSeconds: 20, revealSeconds: 10 });
  let alice = 0;
  for (let i = 1; i <= 5; i++) {
    const q = await nextEvent(r.host, 'game:activate', d => d.type === 'plusmoins' && d.phase === 'answer' && d.index === i, 9000);
    if (i === 1) check(q.items.length === 2 && !('value' in q.items[0]) && !('winner' in q), 'les valeurs ne sont pas envoyées pendant la question');
    r.act(0, 'answer', { choice: 0 });
    r.act(0, 'answer', { choice: 1 }); // ignorée
    r.act(1, 'answer', { choice: 1 });
    const rv = await nextEvent(r.host, 'game:activate', d => d.type === 'plusmoins' && d.phase === 'reveal' && d.index === i);
    const a = rv.results.find(x => x.name === 'Alice'), b = rv.results.find(x => x.name === 'Bob');
    check(a.ok === (rv.winner === 0) && b.ok === (rv.winner === 1) && a.ok !== b.ok, `duel ${i} : ${rv.items[rv.winner].name} l'emporte`);
    const w = a.ok ? a : b;
    check(w.points >= 100 && w.points <= 150 + Math.min(50, (w.streak - 1) * 10), `points ${w.points} (série ${w.streak})`);
    if (a.ok) alice += a.points;
    if (i < 5) r.hostAct('skipPhase');
  }
  r.hostAct('skipPhase');
  const end = await nextEvent(r.host, 'game:reveal', d => d.type === 'plusmoins' && d.phase === 'end');
  check(end.ranking.find(x => x.name === 'Alice').points === alice, 'fin : total cohérent');
  await r.close();
  done('Plus ou moins');
}
main().catch((e) => { console.error('❌', e); process.exit(1); });
