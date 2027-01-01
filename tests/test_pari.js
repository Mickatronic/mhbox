// 🎯 Pari tenu : paris secrets, le plus gros (premier arrivé à égalité) relève le défi, le parieur
// peut finir plus tôt, les autres jugent, points (tenu : 50 + 25 × pari ; raté : +50 aux autres).
const { check, nextEvent, wait, room, done } = require('./lib_game');

async function main() {
  console.log('▶ Partie à 3 joueurs, 2 catégories');
  const r = await room(['Alice', 'Bob', 'Chloé']);
  r.start('pari', { rounds: 2, bidSeconds: 20, challengeSeconds: 30, judgeSeconds: 15, revealSeconds: 10 });
  const b1 = await nextEvent(r.host, 'game:activate', (d) => d.type === 'pari' && d.phase === 'bid' && d.index === 1, 9000);
  check(!!b1.cat, `catégorie : ${b1.cat}`);
  r.act(0, 'bid', { bid: 6 });
  await wait(60);
  r.act(1, 'bid', { bid: 6 });
  r.act(1, 'bid', { bid: 20 }); // ignoré
  r.act(2, 'bid', { bid: 3 });
  const c1 = await nextEvent(r.host, 'game:activate', (d) => d.type === 'pari' && d.phase === 'challenge');
  check(c1.activeId === r.ids[0] && c1.target === 6, 'égalité à 6 : Alice (arrivée la première) relève le défi');
  r.act(1, 'done'); // pas le parieur : ignoré
  r.act(0, 'done');
  const j1 = await nextEvent(r.host, 'game:activate', (d) => d.type === 'pari' && d.phase === 'judge');
  check(j1.expected === 2, 'Alice a fini plus tôt : les 2 autres jugent');
  r.act(0, 'judge', { ok: true }); // la parieuse ne juge pas
  r.act(1, 'judge', { ok: true });
  r.act(2, 'judge', { ok: false });
  const v1 = await nextEvent(r.host, 'game:activate', (d) => d.type === 'pari' && d.phase === 'reveal' && d.index === 1);
  check(v1.held && v1.yes === 1 && v1.no === 1 && v1.gains[0].points === 200, 'égalité des votes : bénéfice du doute, pari tenu (+200)');
  r.hostAct('skipPhase');
  await nextEvent(r.host, 'game:activate', (d) => d.type === 'pari' && d.phase === 'bid' && d.index === 2);
  const got = nextEvent(r.host, 'game:update', (d) => d.type === 'pari' && d.kind === 'progress' && d.received === 1);
  r.act(2, 'bid', { bid: 12 });
  await got; // le pari doit être arrivé avant que l'hôte passe (deux connexions différentes)
  r.hostAct('skipPhase');
  await nextEvent(r.host, 'game:activate', (d) => d.type === 'pari' && d.phase === 'challenge' && d.index === 2);
  r.hostAct('skipPhase');
  await nextEvent(r.host, 'game:activate', (d) => d.type === 'pari' && d.phase === 'judge' && d.index === 2);
  r.act(0, 'judge', { ok: false });
  r.act(1, 'judge', { ok: false });
  const v2 = await nextEvent(r.host, 'game:activate', (d) => d.type === 'pari' && d.phase === 'reveal' && d.index === 2);
  check(!v2.held && v2.gains.length === 2 && v2.gains.every((g) => g.points === 50), 'pari raté : +50 pour chacun des autres');
  r.hostAct('skipPhase');
  const end = await nextEvent(r.host, 'game:reveal', (d) => d.type === 'pari' && d.phase === 'end');
  const s = Object.fromEntries(end.ranking.map((x) => [x.name, x.points]));
  check(s.Alice === 250 && s.Bob === 50 && s.Chloé === 0, `fin : Alice ${s.Alice}, Bob ${s.Bob}, Chloé ${s.Chloé}`);
  await r.close();
  done('Pari tenu');
}
main().catch((e) => { console.error('❌', e); process.exit(1); });
