// 🎭 Faux-Semblant : contenu (mot + vraie + fausses définitions), écriture des fausses
// définitions, fusion des doublons, interdiction de voter pour la sienne, points (vraie trouvée,
// joueurs piégés), fausses définitions du jeu, mode « devinette seule », fin de partie.
const fs = require('fs');
const path = require('path');
const { connectHost, connectPlayer } = require('./helpers');
const { loadWords, norm } = require('../server/games/bluff');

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

const words = loadWords([]);
const realOf = (word) => words.find((w) => w.word === word).definition;

function contentTests() {
  console.log('▶ Contenu');
  check(words.length >= 150, `mots chargés (${words.length})`);
  check(words.every((w) => w.word && w.definition && w.fakes.length >= 3), 'chaque mot a une vraie définition et au moins 3 fausses');
  check(words.every((w) => w.fakes.every((f) => norm(f) !== norm(w.definition)) && new Set(w.fakes.map(norm)).size === w.fakes.length),
    'aucune fausse définition identique à la vraie ni en double');
  const dir = path.join(__dirname, '..', 'server', 'content', 'bluff');
  const keys = new Set();
  let dup = 0;
  fs.readdirSync(dir).filter((f) => f.endsWith('.json')).forEach((f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')).words.forEach((w) => { const k = norm(w[0]); if (keys.has(k)) dup++; keys.add(k); }));
  check(dup === 0, 'aucun mot en double entre les paquets');
}

async function setup(config, names = ['Alice', 'Bob', 'Chloé']) {
  const host = await connectHost();
  const { code } = await new Promise((r) => host.emit('host:create', r));
  const socks = names.map(() => connectPlayer());
  await Promise.all(socks.map((p) => new Promise((r) => p.on('connect', r))));
  const ids = [];
  for (let i = 0; i < socks.length; i++) ids.push((await new Promise((r) => socks[i].emit('player:join', { code, name: names[i] }, r))).playerId);
  const act = (i, action, payload) => socks[i].emit('player:action', { code, action, payload });
  return { host, code, socks, ids, act };
}

async function bluffGame() {
  console.log('▶ Partie avec écriture (3 joueurs)');
  const { host, code, socks, ids, act } = await setup();
  const writeP = nextEvent(host, 'game:activate', (d) => d.type === 'bluff' && d.phase === 'write');
  const privP = nextEvent(socks[0], 'game:privateData', (d) => d.type === 'bluff');
  host.emit('host:startParty', { code, playlist: ['bluff'], config: { bluff: { rounds: 2, writeSeconds: 30, voteSeconds: 30, revealSeconds: 5, houseFakes: 1 } } });
  const w = await writeP;
  await privP;
  check(w.round === 1 && w.totalRounds === 2 && w.word && w.expected === 3, `manche 1 : le mot « ${w.word} » s'affiche, 3 joueurs attendus`);
  check(!JSON.stringify(w).includes(realOf(w.word)), 'la vraie définition n\'est pas envoyée pendant l\'écriture');

  // Alice et Bob écrivent la même fausse définition (fusionnée), Chloé une autre.
  const voteP = nextEvent(host, 'game:activate', (d) => d.phase === 'vote');
  const progress = nextEvent(host, 'game:update', (d) => d.type === 'bluff' && d.kind === 'progress' && d.received === 1);
  act(0, 'define', { text: 'Petit tambour des fêtes de village.' });
  await progress;
  act(1, 'define', { text: 'petit TAMBOUR des fêtes de village' });
  act(2, 'define', { text: 'Ancienne mesure de grain en Bretagne.' });
  const v = await voteP;
  const opt = (txt) => v.options.find((o) => norm(o.text) === norm(txt));
  const real = v.options.find((o) => o.text === realOf(v.word));
  check(v.options.length === 4, `vote : 2 fausses des joueurs (doublon fusionné) + 1 du jeu + la vraie = ${v.options.length} choix`);
  check(real && opt('Petit tambour des fêtes de village.') && opt('Ancienne mesure de grain en Bretagne.'), 'la vraie définition et celles des joueurs sont proposées');
  check(v.options.every((o) => !('real' in o) && !('authors' in o)), 'rien ne trahit la vraie ni les auteurs pendant le vote');

  // Alice ne peut pas voter pour sa propre définition ; elle trouve la vraie.
  const tambour = opt('Petit tambour des fêtes de village.').id;
  const mesure = opt('Ancienne mesure de grain en Bretagne.').id;
  const revealP = nextEvent(host, 'game:activate', (d) => d.phase === 'reveal');
  act(0, 'vote', { option: tambour });           // refusé (la sienne)
  act(0, 'vote', { option: real.id });           // Alice trouve : +100
  act(1, 'vote', { option: mesure });            // Bob piégé par Chloé : Chloé +50
  act(2, 'vote', { option: tambour });           // Chloé piégée par Alice ET Bob : +50 chacun
  const r = await revealP;
  const pts = Object.fromEntries(r.gains.map((g) => [g.name, g.points]));
  check(pts.Alice === 150 && pts.Bob === 50 && pts['Chloé'] === 50, `points : Alice 150 (vraie + piège), Bob 50, Chloé 50 (${JSON.stringify(pts)})`);
  check(r.definition === realOf(r.word) && r.options.find((o) => o.real).id === real.id, 'révélation : la vraie définition est affichée');
  const t = r.options.find((o) => o.id === tambour);
  check(t.authors.length === 2 && t.voters.join() === 'Chloé', 'révélation : auteurs (fusionnés) et victimes de chaque définition');
  check(r.options.filter((o) => o.house).length === 1, 'révélation : la fausse définition du jeu est signalée');

  // Manche 2 : personne n'écrit, le chrono est passé par l'hôte → au moins 4 choix grâce au jeu.
  const w2 = await nextEvent(host, 'game:activate', (d) => d.phase === 'write' && d.round === 2, 8000);
  const v2P = nextEvent(host, 'game:activate', (d) => d.phase === 'vote' && d.round === 2);
  host.emit('host:action', { code, action: 'skipPhase' });
  const v2 = await v2P;
  check(w2.word !== w.word && v2.options.length === 4, `manche 2 : nouveau mot, sans définition des joueurs on a quand même ${v2.options.length} choix`);
  const endP = nextEvent(host, 'game:reveal', (d) => d.type === 'bluff' && d.phase === 'end', 10000);
  host.emit('host:action', { code, action: 'skipPhase' });
  await nextEvent(host, 'game:activate', (d) => d.phase === 'reveal' && d.isLast);
  host.emit('host:action', { code, action: 'skipPhase' });
  const end = await endP;
  check(end.ranking[0].name === 'Alice' && end.bestBluffer && end.bestBluffer.name === 'Alice', 'fin : Alice 1re et reine du bluff');
  const finishedP = nextEvent(host, 'game:finished');
  host.emit('host:action', { code, action: 'finish' });
  await finishedP;
  check(true, 'l\'hôte termine le jeu (game:finished)');
  [host, ...socks].forEach((s) => s.close());
}

async function guessOnly() {
  console.log('▶ Mode « devinette seule »');
  const { host, code, socks } = await setup({});
  const voteP = nextEvent(host, 'game:activate', (d) => d.type === 'bluff' && d.phase === 'vote');
  host.emit('host:startParty', { code, playlist: ['bluff'], config: { bluff: { rounds: 1, writeFakes: false, voteSeconds: 30, revealSeconds: 5 } } });
  const v = await voteP;
  const w = words.find((x) => x.word === v.word);
  check(v.round === 1 && v.options.length === 1 + w.fakes.length, `pas d'écriture : la vraie + les ${w.fakes.length} fausses du jeu`);
  [host, ...socks].forEach((s) => s.close());
}

async function main() {
  contentTests();
  await bluffGame();
  await guessOnly();
  await new Promise((r) => setTimeout(r, 300)); // laisse les sockets se fermer proprement (Windows)
  if (failures) { console.log(`\n❌ ${failures} vérification(s) en échec`); process.exit(1); }
  console.log('\n✅ Faux-Semblant : tout est OK');
  process.exit(0);
}
main().catch((e) => { console.error('❌', e); process.exit(1); });
