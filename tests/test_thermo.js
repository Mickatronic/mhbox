// 🌡️ Thermomètre : avis + pari sur la moyenne, moyenne et répartition, points (100 − 25 par point
// d'écart), une seule réponse comptée, fin de partie.
const { check, nextEvent, room, done } = require('./lib_game');
const { loadQuestions } = require('../server/games/thermo');

async function main() {
  console.log('▶ Contenu');
  const qs = loadQuestions([]);
  check(qs.length >= 70 && qs.every((q) => q.low && q.high), `questions avec libellés des extrémités (${qs.length})`);
  console.log('▶ Partie à 3 joueurs');
  const r = await room(['Alice', 'Bob', 'Chloé']);
  r.start('thermo', { rounds: 3, answerSeconds: 20, revealSeconds: 10 });
  await nextEvent(r.host, 'game:activate', (d) => d.type === 'thermo' && d.phase === 'answer' && d.index === 1, 9000);
  r.act(0, 'answer', { opinion: 2, guess: 5 });
  r.act(0, 'answer', { opinion: 10, guess: 10 }); // ignorée
  r.act(1, 'answer', { opinion: 5, guess: 7 });
  r.act(2, 'answer', { opinion: 8, guess: 1 });
  const rv = await nextEvent(r.host, 'game:activate', (d) => d.type === 'thermo' && d.phase === 'reveal' && d.index === 1);
  check(rv.avg === 5, `moyenne des avis : ${rv.avg}`);
  check(rv.histo[2].includes('Alice') && rv.histo[5].includes('Bob') && rv.histo[8].includes('Chloé'), 'répartition des avis par valeur');
  const pts = Object.fromEntries(rv.results.map((x) => [x.name, x.points]));
  check(pts.Alice === 100 && pts.Bob === 50 && pts.Chloé === 0, `points : Alice ${pts.Alice}, Bob ${pts.Bob}, Chloé ${pts.Chloé}`);
  check(rv.best.name === 'Alice' && rv.best.diff === 0, 'meilleur pari : Alice, pile');
  for (let i = 2; i <= 3; i++) {
    r.hostAct('skipPhase');
    await nextEvent(r.host, 'game:activate', (d) => d.type === 'thermo' && d.phase === 'answer' && d.index === i);
    r.hostAct('skipPhase');
    await nextEvent(r.host, 'game:activate', (d) => d.type === 'thermo' && d.phase === 'reveal' && d.index === i);
  }
  r.hostAct('skipPhase');
  const end = await nextEvent(r.host, 'game:reveal', (d) => d.type === 'thermo' && d.phase === 'end');
  check(end.ranking[0].name === 'Alice' && end.ranking[0].bull === 1, 'fin : Alice 1re, 1 pari à 0,5 près');
  await r.close();
  done('Thermomètre');
}
main().catch((e) => { console.error('❌', e); process.exit(1); });
