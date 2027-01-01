// ⚖️ Plaidoirie : deux avocats pour / contre avec procédés imposés, prêt, « j'ai fini », vote du
// public (les avocats ne votent pas), points (+50 par vote, +50 procédé réussi), fin.
const { check, nextEvent, room, done } = require('./lib_game');
const { loadMotions, DEVICES } = require('../server/games/plaidoirie');

async function main() {
  console.log('▶ Contenu');
  check(loadMotions([]).length >= 60 && DEVICES.length >= 12 && DEVICES.every(d => d.name && d.def && d.ex), `motions (${loadMotions([]).length}) et procédés (${DEVICES.length})`);
  console.log('▶ Partie à 4 joueurs');
  const r = await room(['Alice', 'Bob', 'Chloé', 'Dan']);
  r.start('plaidoirie', { rounds: 1, prepSeconds: 60, pleadSeconds: 60, voteSeconds: 30, revealSeconds: 10 });
  const p = await nextEvent(r.host, 'game:activate', d => d.type === 'plaidoirie' && d.phase === 'prep', 9000);
  check(p.sides.length === 2 && p.sides[0].side === 'Pour' && p.sides[1].side === 'Contre' && p.sides.every(s => s.device && s.device.name), 'un POUR, un CONTRE, chacun son procédé');
  check(p.sides[0].device.name !== p.sides[1].device.name, 'procédés différents');
  const s0 = r.ids.indexOf(p.sides[0].id), s1 = r.ids.indexOf(p.sides[1].id);
  const jury = [0, 1, 2, 3].filter(i => i !== s0 && i !== s1);
  r.act(s0, 'done'); r.act(s1, 'done');
  const pl0 = await nextEvent(r.host, 'game:activate', d => d.type === 'plaidoirie' && d.phase === 'plead' && d.speaker === 0);
  check(pl0.activeId === r.ids[s0], 'les deux avocats prêts : le POUR commence');
  r.act(s1, 'done'); // pas son tour : ignoré
  r.act(s0, 'done');
  await nextEvent(r.host, 'game:activate', d => d.type === 'plaidoirie' && d.phase === 'plead' && d.speaker === 1);
  r.act(s1, 'done');
  const v = await nextEvent(r.host, 'game:activate', d => d.type === 'plaidoirie' && d.phase === 'vote');
  check(v.expected === 2, 'seul le public vote (2 jurés)');
  r.act(s0, 'vote', { best: 0, dev: [true, true] }); // avocat : ignoré
  r.act(jury[0], 'vote', { best: 0, dev: [true, false] });
  r.act(jury[1], 'vote', { best: 0, dev: [true, true] });
  const rv = await nextEvent(r.host, 'game:activate', d => d.type === 'plaidoirie' && d.phase === 'reveal');
  check(rv.winner === 0 && rv.results[0].votes === 2 && rv.results[0].devOk && rv.results[0].points === 150, `POUR : 2 votes + procédé réussi = ${rv.results[0].points}`);
  check(rv.results[1].votes === 0 && !rv.results[1].devOk && rv.results[1].points === 0, 'CONTRE : procédé non validé (1 oui sur 2), 0 point');
  r.hostAct('skipPhase');
  const end = await nextEvent(r.host, 'game:reveal', d => d.type === 'plaidoirie' && d.phase === 'end');
  check(end.ranking[0].id === r.ids[s0] && end.ranking[0].devices === 1, 'fin : le POUR en tête');
  await r.close();
  done('Plaidoirie');
}
main().catch((e) => { console.error('❌', e); process.exit(1); });
