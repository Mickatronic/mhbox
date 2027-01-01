// 🎬 Présentation avant chaque jeu : game:intro (nom, règle, compte à rebours), actions ignorées
// pendant ce temps, lancement automatique à l'échéance, « Passer » côté hôte, resync d'un joueur.
const { connectHost, connectPlayer } = require('./helpers');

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
  const host = await connectHost();
  const { code } = await new Promise((r) => host.emit('host:create', r));
  const p1 = connectPlayer();
  await new Promise((r) => p1.on('connect', r));
  const joined = await new Promise((r) => p1.emit('player:join', { code, name: 'Alice' }, r));

  console.log('▶ Présentation du 1er jeu (2 s)');
  const t0 = Date.now();
  host.emit('host:startParty', { code, playlist: ['eclair', 'english'], config: { introSeconds: 2, eclair: { count: 5 }, english: { rounds: 3 } } });
  const [hi, pi] = await Promise.all([nextEvent(host, 'game:intro'), nextEvent(p1, 'game:intro')]);
  check(hi.type === 'eclair' && /Vrai ou Faux/.test(hi.label) && hi.desc.length > 20, `la TV reçoit la présentation (${hi.label})`);
  check(pi.type === 'eclair' && hi.index === 1 && hi.total === 2 && hi.seconds === 2, 'le téléphone aussi, « Jeu 1 / 2 », 2 s');
  check(Math.abs(hi.startsAt - (t0 + 2000)) < 600, 'échéance ≈ maintenant + 2 s');

  // Un joueur qui se reconnecte pendant la présentation la reçoit à nouveau.
  const p2 = connectPlayer();
  await new Promise((r) => p2.on('connect', r));
  const reIntro = nextEvent(p2, 'game:intro', () => true, 2000).catch(() => null);
  p2.emit('player:reconnect', { code, playerId: joined.playerId, playerToken: joined.playerToken }, () => {});
  const ri = await reIntro;
  check(!!ri && ri.type === 'eclair', 'un joueur qui se reconnecte pendant la présentation la voit');

  p1.emit('player:action', { code, action: 'answer', payload: { value: true } }); // ignoré : pas encore de jeu
  const act = await nextEvent(host, 'game:activate', (d) => d.type === 'eclair', 5000);
  const waited = Date.now() - t0;
  check(waited >= 1700 && waited < 4000, `le jeu démarre tout seul après la présentation (${waited} ms)`);
  check(act.index === 1 && act.received === 0, 'aucune réponse comptée pendant la présentation');

  console.log('▶ Jeu suivant : l\'hôte passe la présentation');
  host.emit('host:action', { code, action: 'finish' });
  await nextEvent(host, 'game:finished');
  host.emit('host:action', { code, action: 'hub:next' });
  const i2 = await nextEvent(host, 'game:intro');
  check(i2.type === 'english' && i2.index === 2, 'présentation du 2e jeu');
  const t1 = Date.now();
  host.emit('host:action', { code, action: 'hub:skipIntro' });
  await nextEvent(host, 'game:activate', (d) => d.type === 'english', 3000);
  check(Date.now() - t1 < 1000, '« Passer » lance le jeu immédiatement');

  [host, p1, p2].forEach((s) => s.close());
  await new Promise((r) => setTimeout(r, 300));
  if (failures) { console.log(`\n❌ ${failures} vérification(s) en échec`); process.exit(1); }
  console.log('\n✅ Présentation des jeux : tout est OK');
  process.exit(0);
}
main().catch((e) => { console.error('❌', e); process.exit(1); });
