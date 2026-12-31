// 🔥 Sondage Maison : vote pour un joueur (soi compris), un seul vote, majorité et égalités,
// points (+100 aux votants de la majorité, +50 aux élus).
const { connectHost, connectPlayer } = require('./helpers');
const { loadQuestions } = require('../server/games/sondage');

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

async function main() {
  console.log('▶ Contenu');
  check(loadQuestions([]).length >= 70, `questions chargées (${loadQuestions([]).length})`);

  console.log('▶ Partie à 4 joueurs, 3 questions');
  const host = await connectHost();
  const { code } = await new Promise((r) => host.emit('host:create', r));
  const names = ['Alice', 'Bob', 'Chloé', 'David'];
  const socks = names.map(() => connectPlayer());
  await Promise.all(socks.map((p) => new Promise((r) => p.on('connect', r))));
  const ids = [];
  for (const [i, n] of names.entries()) ids.push((await new Promise((r) => socks[i].emit('player:join', { code, name: n }, r))).playerId);
  const voteAll = (targets) => targets.forEach((t, i) => socks[i].emit('player:action', { code, action: 'vote', payload: { target: ids[t] } }));

  let voteP = nextEvent(host, 'game:activate', (d) => d.type === 'sondage' && d.phase === 'vote');
  host.emit('host:startParty', { code, playlist: ['sondage'], config: { sondage: { rounds: 3, voteSeconds: 30, revealSeconds: 4 } } });
  let v = await voteP;
  check(v.candidates.length === 4 && /^Qui /.test(v.question), 'question « Qui… ? » et 4 candidats');

  // Q1 : Bob majoritaire (Alice, Bob lui-même, Chloé) ; David vote Alice. Alice revote : ignoré.
  let rev = nextEvent(host, 'game:activate', (d) => d.phase === 'reveal' && d.round === 1);
  socks[0].emit('player:action', { code, action: 'vote', payload: { target: ids[1] } });
  socks[0].emit('player:action', { code, action: 'vote', payload: { target: ids[3] } });
  [1, 2, 3].forEach((i) => socks[i].emit('player:action', { code, action: 'vote', payload: { target: ids[[1, 1, 0][i - 1]] } }));
  let r = await rev;
  check(r.winners.length === 1 && r.winners[0] === 'Bob' && r.bars[0].votes === 3, 'Q1 : Bob élu avec 3 votes (on peut voter pour soi, un seul vote compté)');
  const pts1 = Object.fromEntries(r.gains.map((g) => [g.name, g.points]));
  check(pts1.Alice === 100 && pts1.Bob === 150 && pts1.Chloé === 100 && !pts1.David, `Q1 : points ${JSON.stringify(pts1)}`);

  // Q2 : égalité Alice / Chloé (2-2) → les deux sont élues, tout le monde gagne 100.
  await nextEvent(host, 'game:activate', (d) => d.phase === 'vote' && d.round === 2, 9000);
  rev = nextEvent(host, 'game:activate', (d) => d.phase === 'reveal' && d.round === 2);
  voteAll([0, 2, 2, 0]);
  r = await rev;
  check(r.winners.length === 2 && r.gains.filter((g) => g.points >= 100).length === 4, 'Q2 : égalité, deux élues, tout le monde avec la majorité');

  // Q3 : la manche passe au timer si personne ne vote → animateur « passer ».
  await nextEvent(host, 'game:activate', (d) => d.phase === 'vote' && d.round === 3, 9000);
  rev = nextEvent(host, 'game:activate', (d) => d.phase === 'reveal' && d.round === 3);
  host.emit('host:action', { code, action: 'skipPhase' });
  r = await rev;
  check(r.winners.length === 0 && r.gains.length === 0, 'Q3 : passée sans vote, aucun point');
  const end = await nextEvent(host, 'game:reveal', (d) => d.type === 'sondage' && d.phase === 'end', 9000);
  const pts = Object.fromEntries(end.ranking.map((x) => [x.name, x.points]));
  check(pts.Alice === 250 && pts.Bob === 250 && pts.Chloé === 250 && pts.David === 100, `fin : ${JSON.stringify(pts)}`);
  [host, ...socks].forEach((s) => s.close());
  await new Promise((r) => setTimeout(r, 300));
  if (failures) { console.log(`\n❌ ${failures} vérification(s) en échec`); process.exit(1); }
  console.log('\n✅ Sondage Maison : tout est OK');
  process.exit(0);
}
main().catch((e) => { console.error('❌', e); process.exit(1); });
