// 🗣️ Qui a dit ça ? : questions privées distribuées, réponses anonymes, l'auteur ne vote pas,
// pas de vote pour soi, points (+100 bonne devinette, +50 à l'auteur par joueur dérouté).
const { connectHost, connectPlayer } = require('./helpers');
const { loadPrompts } = require('../server/games/quiadit');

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
  check(loadPrompts([]).length >= 60, `questions chargées (${loadPrompts([]).length})`);

  console.log('▶ Partie à 3 joueurs, 1 question chacun');
  const host = await connectHost();
  const { code } = await new Promise((r) => host.emit('host:create', r));
  const names = ['Alice', 'Bob', 'Chloé'];
  const socks = names.map(() => connectPlayer());
  await Promise.all(socks.map((p) => new Promise((r) => p.on('connect', r))));
  const ids = [];
  for (const [i, n] of names.entries()) ids.push((await new Promise((r) => socks[i].emit('player:join', { code, name: n }, r))).playerId);
  const act = (i, action, payload) => socks[i].emit('player:action', { code, action, payload });

  const privs = socks.map((s) => nextEvent(s, 'game:privateData', (d) => d.type === 'quiadit' && d.phase === 'write'));
  host.emit('host:startParty', { code, playlist: ['quiadit'], config: { quiadit: { questionsPerPlayer: 1, writeSeconds: 60, voteSeconds: 30, revealSeconds: 4 } } });
  const own = await Promise.all(privs);
  check(own.every((o) => o.prompts.length === 1) && new Set(own.map((o) => o.prompts[0].text)).size === 3, 'chaque joueur reçoit sa propre question');
  const answers = ['Les endives', 'Le brocoli', 'Les épinards'];
  const firstVote = nextEvent(host, 'game:activate', (d) => d.type === 'quiadit' && d.phase === 'vote');
  own.forEach((o, i) => act(i, 'answer', { promptId: o.prompts[0].id, text: answers[i] }));
  let v = await firstVote;
  check(!JSON.stringify(v).includes('author') && answers.includes(v.answer), 'la réponse est affichée sans son auteur');
  check(v.expected === 2, 'l\'auteur ne compte pas parmi les votants');

  const totals = Object.fromEntries(names.map((n) => [n, 0]));
  for (let k = 0; k < 3; k++) {
    if (k) v = await nextEvent(host, 'game:activate', (d) => d.phase === 'vote' && d.index === k + 1, 9000);
    const author = answers.indexOf(v.answer);
    const others = [0, 1, 2].filter((i) => i !== author);
    // Le premier votant trouve l'auteur, le second se trompe (vote pour le premier votant).
    const revealP = nextEvent(host, 'game:activate', (d) => d.phase === 'reveal' && d.index === k + 1);
    act(author, 'vote', { target: ids[others[0]] });      // l'auteur ne peut pas voter
    act(others[1], 'vote', { target: ids[others[1]] });   // pas de vote pour soi : ignoré
    act(others[0], 'vote', { target: ids[author] });
    act(others[1], 'vote', { target: ids[others[0]] });
    const r = await revealP;
    check(r.authorName === names[author] && r.votes.length === 2, `réponse ${k + 1} : auteur ${names[author]} révélé, 2 votes comptés`);
    totals[names[others[0]]] += 100;
    totals[names[author]] += 50;
  }
  const end = await nextEvent(host, 'game:reveal', (d) => d.type === 'quiadit' && d.phase === 'end', 9000);
  const pts = Object.fromEntries(end.ranking.map((r) => [r.name, r.points]));
  check(names.every((n) => pts[n] === totals[n]), `points : ${JSON.stringify(pts)}`);
  check(end.sphinx && end.sphinx.fooled === 1, 'fin : le plus mystérieux est désigné');
  [host, ...socks].forEach((s) => s.close());
  await new Promise((r) => setTimeout(r, 300));
  if (failures) { console.log(`\n❌ ${failures} vérification(s) en échec`); process.exit(1); }
  console.log('\n✅ Qui a dit ça ? : tout est OK');
  process.exit(0);
}
main().catch((e) => { console.error('❌', e); process.exit(1); });
