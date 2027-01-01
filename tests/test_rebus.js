// 🧩 Rébus Emoji : contenu, mode « 4 propositions » (points, une seule réponse), mode « réponse
// tapée » (fautes tolérées, 3 essais, indice à mi-temps), fin de partie.
const { check, nextEvent, wait, room, done } = require('./lib_game');
const { loadItems, maskOf } = require('../server/games/rebus');
const { fuzzyMatch } = require('../server/shared/fuzzy');

async function main() {
  console.log('▶ Contenu et tolérance');
  const all = loadItems([]);
  check(all.length >= 120, `rébus chargés (${all.length})`);
  check(all.every((x) => [1, 2, 3].includes(x.level) && x.emoji && x.answer), 'chaque rébus a des emojis, une réponse et un niveau');
  check(fuzzyMatch('roi lion', ['Le Roi lion']) && fuzzyMatch('titanik', ['Titanic']) && fuzzyMatch('etre dans la lune', ['Être dans la lune']), 'accents, article et petite faute tolérés');
  check(!fuzzyMatch('Tita', ['Titanic']) && !fuzzyMatch('Rome', ['Paris']), 'une réponse trop différente est refusée');
  check(maskOf('Le Roi lion') === 'L_ R__ l___', `indice : ${maskOf('Le Roi lion')}`);

  console.log('▶ Mode 4 propositions');
  let r = await room(['Alice', 'Bob']);
  r.start('rebus', { rounds: 3, mode: 'choix', answerSeconds: 15, revealSeconds: 10 });
  let q = await nextEvent(r.host, 'game:activate', (d) => d.type === 'rebus' && d.phase === 'answer' && d.index === 1, 9000);
  let it = all.find((x) => x.emoji === q.emoji);
  const good = q.choices.indexOf(it.answer);
  check(q.choices.length === 4 && good >= 0 && new Set(q.choices).size === 4, '4 propositions distinctes dont la bonne');
  r.act(0, 'answer', { choice: good });
  r.act(0, 'answer', { choice: (good + 1) % 4 }); // ignorée
  await wait(100);
  r.act(1, 'answer', { choice: (good + 1) % 4 });
  let rv = await nextEvent(r.host, 'game:activate', (d) => d.type === 'rebus' && d.phase === 'reveal' && d.index === 1);
  let ra = rv.results.find((x) => x.name === 'Alice'), rb = rv.results.find((x) => x.name === 'Bob');
  check(ra.ok && ra.points >= 140 && ra.points <= 150 && !rb.ok && rb.points === 0, `Alice juste (+${ra.points}), Bob faux (0)`);
  check(rv.answer === it.answer, 'la réponse est révélée');
  for (let i = 2; i <= 3; i++) {
    r.hostAct('skipPhase');
    await nextEvent(r.host, 'game:activate', (d) => d.type === 'rebus' && d.phase === 'answer' && d.index === i);
    r.hostAct('skipPhase');
    await nextEvent(r.host, 'game:activate', (d) => d.type === 'rebus' && d.phase === 'reveal' && d.index === i);
  }
  r.hostAct('skipPhase');
  let end = await nextEvent(r.host, 'game:reveal', (d) => d.type === 'rebus' && d.phase === 'end');
  check(end.ranking[0].name === 'Alice' && end.ranking[0].good === 1 && end.total === 3, 'fin : Alice 1re avec 1/3');
  await r.close();

  console.log('▶ Mode réponse tapée');
  r = await room(['Alice', 'Bob']);
  r.start('rebus', { rounds: 3, mode: 'saisie', answerSeconds: 8, revealSeconds: 10 });
  q = await nextEvent(r.host, 'game:activate', (d) => d.type === 'rebus' && d.phase === 'answer' && d.index === 1, 9000);
  it = all.find((x) => x.emoji === q.emoji);
  check(q.choices === null && q.letters > 0, 'pas de propositions, nombre de lettres affiché');
  const hint = nextEvent(r.host, 'game:update', (d) => d.type === 'rebus' && d.kind === 'hint', 7000);
  const privA = nextEvent(r.socks[0], 'game:privateData', (d) => d.type === 'rebus' && d.found === true);
  r.act(0, 'answer', { text: it.answer.toUpperCase() });
  const pa = await privA;
  check(pa.found && pa.tries === 1, 'Alice trouve du premier coup (majuscules acceptées)');
  const rvP = nextEvent(r.host, 'game:activate', (d) => d.type === 'rebus' && d.phase === 'reveal' && d.index === 1);
  for (let k = 0; k < 3; k++) { r.act(1, 'answer', { text: 'zzzz' + k }); await wait(80); }
  rv = await rvP;
  ra = rv.results.find((x) => x.name === 'Alice'); rb = rv.results.find((x) => x.name === 'Bob');
  check(ra.ok && ra.points >= 190 && ra.points <= 200, `réponse tapée juste : +${ra.points}`);
  check(!rb.ok && rb.answered && rb.points === 0, 'Bob : 3 essais ratés, 0 point, et la manche se termine dès que tous ont fini');
  r.hostAct('skipPhase');
  await nextEvent(r.host, 'game:activate', (d) => d.type === 'rebus' && d.phase === 'answer' && d.index === 2);
  const h = await hint.catch(() => null);
  check(!!h && /_/.test(h.mask), `indice à mi-temps (${h && h.mask})`);
  await r.close();
  done('Rébus Emoji');
}
main().catch((e) => { console.error('❌', e); process.exit(1); });
