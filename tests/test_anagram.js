// 🔀 Anagrammes Express : lettres mélangées (jamais le mot lui-même), points selon l'ordre
// d'arrivée, accents et casse ignorés, indices progressifs, fin de partie.
const { check, nextEvent, wait, room, done } = require('./lib_game');
const { loadWords, letters } = require('../server/games/anagram');

async function main() {
  console.log('▶ Contenu');
  const all = loadWords([]);
  check(all.length >= 180, `mots chargés (${all.length})`);
  check(letters('Éléphant') === 'ELEPHANT' && letters('canoë') === 'CANOE', 'accents retirés pour comparer');
  console.log('▶ Partie à 3 joueurs');
  const r = await room(['Alice', 'Bob', 'Chloé']);
  r.start('anagram', { rounds: 3, answerSeconds: 12, revealSeconds: 10 });
  const q = await nextEvent(r.host, 'game:activate', (d) => d.type === 'anagram' && d.phase === 'answer' && d.index === 1, 9000);
  const w = all.find((x) => x.letters.split('').sort().join('') === q.mixed.split('').sort().join('') && x.theme === q.theme);
  check(w && q.mixed !== w.letters, `lettres mélangées « ${q.mixed} » (thème ${q.theme})`);
  const hint = nextEvent(r.host, 'game:update', (d) => d.type === 'anagram' && d.kind === 'hint', 5000);
  r.act(1, 'answer', { text: 'nimportequoi' });
  await wait(60);
  r.act(1, 'answer', { text: w.word.toLowerCase() });
  await wait(60);
  r.act(0, 'answer', { text: w.word.toUpperCase() });
  const h = await hint.catch(() => null);
  check(!!h && h.mask[0] === w.letters[0], `indice : ${h && h.mask}`);
  r.hostAct('skipPhase');
  const rv = await nextEvent(r.host, 'game:activate', (d) => d.type === 'anagram' && d.phase === 'reveal' && d.index === 1);
  check(rv.found.length === 2 && rv.found[0].name === 'Bob' && rv.found[0].points === 150 && rv.found[1].name === 'Alice' && rv.found[1].points === 120, 'Bob premier (+150), Alice deuxième (+120), Chloé rien');
  for (let i = 2; i <= 3; i++) {
    r.hostAct('skipPhase');
    await nextEvent(r.host, 'game:activate', (d) => d.type === 'anagram' && d.phase === 'answer' && d.index === i);
    r.hostAct('skipPhase');
    await nextEvent(r.host, 'game:activate', (d) => d.type === 'anagram' && d.phase === 'reveal' && d.index === i);
  }
  r.hostAct('skipPhase');
  const end = await nextEvent(r.host, 'game:reveal', (d) => d.type === 'anagram' && d.phase === 'end');
  check(end.ranking[0].name === 'Bob' && end.ranking[0].firsts === 1, 'fin : Bob 1er');
  await r.close();
  done('Anagrammes Express');
}
main().catch((e) => { console.error('❌', e); process.exit(1); });
