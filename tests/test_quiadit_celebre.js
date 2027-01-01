// ⭐ Qui a dit ça ? · variante célébrités : citations valides (auteur + 5 faux auteurs),
// 6 ou 4 noms proposés dont le bon, une seule réponse, points (100 + bonus de rapidité), à 2 joueurs.
const { connectHost, connectPlayer } = require('./helpers');
const { loadQuotes } = require('../server/games/quiadit');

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
const quotes = loadQuotes([]);
const authorOf = (q) => quotes.find((x) => x.q === q).author;

async function play(nChoices) {
  const host = await connectHost();
  const { code } = await new Promise((r) => host.emit('host:create', r));
  const socks = [connectPlayer(), connectPlayer()];
  await Promise.all(socks.map((p) => new Promise((r) => p.on('connect', r))));
  for (const [i, n] of ['Alice', 'Bob'].entries()) await new Promise((r) => socks[i].emit('player:join', { code, name: n }, r));
  const guess = (i, choice) => socks[i].emit('player:action', { code, action: 'guess', payload: { choice } });
  let vP = nextEvent(host, 'game:activate', (d) => d.type === 'quiadit' && d.phase === 'cvote');
  host.emit('host:startParty', { code, playlist: ['quiadit'], config: { quiadit: { variant: 'celebre', choices: nChoices, rounds: 3, answerSeconds: 20, revealSeconds: 4 } } });
  let v = await vP;
  const a = authorOf(v.quote);
  check(v.choices.length === nChoices && v.choices.includes(a) && !('author' in v), `${nChoices} noms proposés dont le bon, auteur non dévoilé`);
  check(v.expected === 2, 'jouable à 2 joueurs');
  const rP = nextEvent(host, 'game:activate', (d) => d.phase === 'creveal' && d.index === 1);
  guess(0, a); guess(0, v.choices.find((c) => c !== a)); guess(1, v.choices.find((c) => c !== a)); guess(1, 'Personne');
  const r = await rP;
  const g = Object.fromEntries(r.gains.map((x) => [x.name, x.points]));
  check(r.author === a && g.Alice >= 100 && g.Alice <= 150 && !g.Bob, `révélation : ${a} ; Alice +${g.Alice}, Bob 0 (seule la 1re réponse compte)`);
  check(r.choices.find((c) => c.correct).voters.includes('Alice'), 'qui a répondu quoi est affiché');
  for (let k = 2; k <= 3; k++) {
    v = await nextEvent(host, 'game:activate', (d) => d.phase === 'cvote' && d.index === k, 9000);
    const rk = nextEvent(host, 'game:activate', (d) => d.phase === 'creveal' && d.index === k);
    guess(0, authorOf(v.quote)); guess(1, authorOf(v.quote));
    await rk;
  }
  const end = await nextEvent(host, 'game:reveal', (d) => d.type === 'quiadit' && d.phase === 'end', 9000);
  check(end.variant === 'celebre' && end.ranking[0].name === 'Alice' && end.ranking[0].found === 3 && end.ranking[1].found === 2, 'fin : Alice 3/3, Bob 2/3');
  [host, ...socks].forEach((s) => s.close());
}

async function main() {
  console.log('▶ Contenu');
  check(quotes.length >= 100, `citations chargées (${quotes.length})`);
  check(quotes.every((q) => q.others.length >= 5 && !q.others.includes(q.author)), 'chaque citation a 5 faux auteurs différents du vrai');
  console.log('▶ Partie à 6 noms');
  await play(6);
  console.log('▶ Partie à 4 noms');
  await play(4);
  await new Promise((r) => setTimeout(r, 300));
  if (failures) { console.log(`\n❌ ${failures} vérification(s) en échec`); process.exit(1); }
  console.log('\n✅ Qui a dit ça ? · célébrités : tout est OK');
  process.exit(0);
}
main().catch((e) => { console.error('❌', e); process.exit(1); });
