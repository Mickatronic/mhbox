// 📏 À Vue de Nez : niveaux de difficulté (chaque question a un niveau, le réglage filtre bien).
const { connectHost, connectPlayer } = require('./helpers');
const { loadQuestions } = require('../server/games/estimation');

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
const all = loadQuestions([]);
const levelOf = (q) => all.find((x) => x.q === q).level;

async function firstQuestions(difficulty) {
  const host = await connectHost();
  const { code } = await new Promise((r) => host.emit('host:create', r));
  const socks = [connectPlayer(), connectPlayer()];
  await Promise.all(socks.map((p) => new Promise((r) => p.on('connect', r))));
  for (const [i, n] of ['Alice', 'Bob'].entries()) await new Promise((r) => socks[i].emit('player:join', { code, name: n }, r));
  const levels = [];
  host.on('game:activate', (d) => { if (d.type === 'estimation' && d.phase === 'answer') levels.push(levelOf(d.question)); });
  host.emit('host:startParty', { code, playlist: ['estimation'], config: { estimation: { variant: 'proche', difficulty, rounds: 4, answerSeconds: 10, revealSeconds: 5 } } });
  for (let k = 0; k < 4; k++) {
    await nextEvent(host, 'game:activate', (d) => d.type === 'estimation' && d.phase === 'answer' && d.round === k + 1, 9000);
    host.emit('host:action', { code, action: 'skipPhase' });
    await nextEvent(host, 'game:activate', (d) => d.type === 'estimation' && d.phase !== 'answer' && d.round === k + 1, 9000);
    host.emit('host:action', { code, action: 'skipPhase' });
  }
  [host, ...socks].forEach((s) => s.close());
  return levels;
}

async function main() {
  console.log('▶ Contenu');
  check(all.length >= 250, `questions chargées (${all.length})`);
  check(all.every((q) => [1, 2, 3].includes(q.level)), 'chaque question a un niveau de 1 à 3');
  check([1, 2, 3].every((l) => all.filter((q) => q.level === l).length >= 40), 'au moins 40 questions par niveau');
  for (const [diff, ok] of [['facile', [1]], ['expert', [3]], ['difficile', [2, 3]]]) {
    console.log(`▶ Difficulté « ${diff} »`);
    const lv = await firstQuestions(diff);
    check(lv.length === 4 && lv.every((l) => ok.includes(l)), `4 questions de niveau ${ok.join(' ou ')} (${lv.join(', ')})`);
  }
  await new Promise((r) => setTimeout(r, 300));
  if (failures) { console.log(`\n❌ ${failures} vérification(s) en échec`); process.exit(1); }
  console.log('\n✅ À Vue de Nez · niveaux : tout est OK');
  process.exit(0);
}
main().catch((e) => { console.error('❌', e); process.exit(1); });
