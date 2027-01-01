// 🚫 Mot interdit : rôles (orateur / arbitre / devineurs), la carte n'est envoyée qu'à l'orateur et
// à l'arbitre, Trouvé (+100 orateur, +50 devineur), Passer, Buzz de l'arbitre, fin de tour, fin.
const { check, nextEvent, wait, room, done } = require('./lib_game');
const { loadCards } = require('../server/games/motinterdit');

async function main() {
  console.log('▶ Contenu');
  const cards = loadCards([]);
  check(cards.length >= 120 && cards.every(c => c.forbidden.length === 5), `cartes à 5 mots interdits (${cards.length})`);
  check(cards.every(c => !c.forbidden.some(f => f.toLowerCase() === c.word.toLowerCase())), 'aucun mot interdit identique au mot à deviner');
  console.log('▶ Partie à 4 joueurs');
  const r = await room(['Alice', 'Bob', 'Chloé', 'Dan']);
  const priv = r.socks.map(() => []);
  r.socks.forEach((s, i) => s.on('game:privateData', d => { if (d.type === 'motinterdit') priv[i].push(d); }));
  r.start('motinterdit', { turnSeconds: 60, turnsPerPlayer: 1, revealSeconds: 10 });
  const rd = await nextEvent(r.host, 'game:activate', d => d.type === 'motinterdit' && d.phase === 'ready' && d.index === 1, 9000);
  check(rd.total === 4 && !!rd.refereeName && rd.refereeName !== rd.speakerName, `4 tours, orateur ${rd.speakerName}, arbitre ${rd.refereeName}`);
  const sp = r.ids.indexOf(rd.activeId);
  r.act(sp, 'ready');
  const pl = await nextEvent(r.host, 'game:activate', d => d.type === 'motinterdit' && d.phase === 'play' && d.index === 1);
  await wait(200);
  const last = priv.map(a => a[a.length - 1]);
  const ref = last.findIndex(p => p.role === 'referee');
  const guessers = last.map((p, i) => p.role === 'guesser' ? i : -1).filter(i => i >= 0);
  check(!!last[sp].card && !!last[ref].card && guessers.every(i => last[i].card === null), 'carte visible seulement par l\'orateur et l\'arbitre');
  check(!('card' in pl) && !JSON.stringify(pl).includes(last[sp].card.word), 'le mot n\'est jamais envoyé à la TV');
  check(last[sp].guessers.length === 2, 'l\'orateur reçoit la liste des devineurs');
  const w1 = last[sp].card.word;
  r.act(sp, 'found', { by: r.ids[guessers[0]] });
  const u1 = await nextEvent(r.host, 'game:update', d => d.type === 'motinterdit' && d.kind === 'score');
  check(u1.found === 1 && u1.last.word === w1 && u1.last.by === ['Alice', 'Bob', 'Chloé', 'Dan'][guessers[0]], `trouvé : ${w1} par ${u1.last.by}`);
  r.act(ref, 'found', {}); // l'arbitre ne peut pas valider
  r.act(sp, 'pass');
  const u2 = await nextEvent(r.host, 'game:update', d => d.type === 'motinterdit' && d.kind === 'score');
  check(u2.found === 1 && u2.passed === 1, 'passer : carte perdue');
  r.act(sp, 'buzz'); // seul l'arbitre peut buzzer
  r.act(ref, 'buzz');
  const u3 = await nextEvent(r.host, 'game:update', d => d.type === 'motinterdit' && d.kind === 'score');
  check(u3.buzzed === 1 && u3.passed === 1 && u3.found === 1, 'buzz de l\'arbitre : faute');
  r.hostAct('skipPhase');
  const te = await nextEvent(r.host, 'game:activate', d => d.type === 'motinterdit' && d.phase === 'turnEnd' && d.index === 1);
  check(te.log.length === 4 && te.log[3].kind === 'left', 'récapitulatif du tour (3 cartes + celle en cours)');
  for (let t = 2; t <= 4; t++) {
    r.hostAct('skipPhase');
    await nextEvent(r.host, 'game:activate', d => d.type === 'motinterdit' && d.phase === 'ready' && d.index === t);
    r.hostAct('skipPhase');
    await nextEvent(r.host, 'game:activate', d => d.type === 'motinterdit' && d.phase === 'play' && d.index === t);
    r.hostAct('skipPhase');
    await nextEvent(r.host, 'game:activate', d => d.type === 'motinterdit' && d.phase === 'turnEnd' && d.index === t);
  }
  r.hostAct('skipPhase');
  const end = await nextEvent(r.host, 'game:reveal', d => d.type === 'motinterdit' && d.phase === 'end');
  const pts = Object.fromEntries(end.ranking.map(x => [x.name, x.points]));
  const names = ['Alice', 'Bob', 'Chloé', 'Dan'];
  check(pts[names[sp]] === 100 && pts[names[guessers[0]]] === 50, `fin : orateur 100, devineur 50`);
  await r.close();
  done('Mot interdit');
}
main().catch((e) => { console.error('❌', e); process.exit(1); });
