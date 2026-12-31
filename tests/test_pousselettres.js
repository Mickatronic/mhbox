// 🔤 Pousse-Lettres : déplacement des lettres (répétitions, sortie de piste, lettres absentes),
// mots refusés (forme, déjà joués), contestation et vote (mot refusé → lettres remises ; mot
// validé → l'équipe rejoue), temps écoulé, fin de partie à tours égaux et égalité.
const { connectHost, connectPlayer } = require('./helpers');
const { applyWord, normWord, validShape, loadCategories, LETTERS } = require('../server/games/pousselettres');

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
const fresh = () => Object.fromEntries(LETTERS.map((l) => [l, { pos: 0, out: null }]));

function unitTests() {
  console.log('▶ Règles de déplacement');
  const b = fresh();
  const m = applyWord(b, 'Classe', 0, 3);
  check(b.C.pos === 1 && b.L.pos === 1 && b.S.pos === 2 && !b.A && m.length === 4, 'CLASSE : C et L avancent d\'une case, S de deux (A et E ne sont pas sur la piste)');
  applyWord(b, 'Sss', 0, 3);
  check(b.S.out === 0 && b.S.pos === 4, 'une lettre poussée au-delà de la dernière case sort pour l\'équipe qui pousse');
  applyWord(b, 'Sous', 1, 3);
  check(b.S.out === 0 && b.O.pos === -1 && b.U.pos === -1, 'une lettre sortie ne bouge plus ; l\'autre équipe pousse dans l\'autre sens');
  applyWord(b, 'Ciel', 1, 3);
  check(b.C.pos === 0 && b.L.pos === 0, 'l\'équipe adverse peut ramener une lettre vers le milieu');
  check(normWord('Crème-brûlée') === 'CREME-BRULEE' && validShape('Crème-brûlée') && validShape("aujourd'hui"), 'accents et trait d\'union acceptés');
  check(!validShape('deux mots') && !validShape('R2D2') && !validShape('a'), 'refusé : plusieurs mots, chiffres, une seule lettre');
  const cats = loadCategories([]);
  check(cats.length >= 200, `catégories chargées (${cats.length})`);
}

async function setup(config) {
  const host = await connectHost();
  const { code } = await new Promise((r) => host.emit('host:create', r));
  const names = ['Alice', 'Bob', 'Chloé', 'David'];
  const socks = names.map(() => connectPlayer());
  await Promise.all(socks.map((p) => new Promise((r) => p.on('connect', r))));
  const ids = [];
  for (let i = 0; i < socks.length; i++) ids.push((await new Promise((r) => socks[i].emit('player:join', { code, name: names[i] }, r))).playerId);
  const sockOf = (id) => socks[ids.indexOf(id)];
  const act = (id, action, payload) => sockOf(id).emit('player:action', { code, action, payload });
  const first = nextEvent(host, 'game:activate', (d) => d.type === 'pousselettres' && d.phase === 'turn');
  host.emit('host:startParty', { code, playlist: ['pousselettres'], config: { pousselettres: config } });
  return { host, code, socks, ids, act, sockOf, first: await first };
}

async function fullGame() {
  console.log('▶ Partie à 4 joueurs (2 équipes)');
  const { host, code, socks, act, sockOf, first } = await setup({ turnSeconds: 30, target: 1, depth: 2, contest: true });
  let t = first;
  check(t.teams[0].players.length === 2 && t.teams[1].players.length === 2, 'deux équipes de 2 formées');
  check(t.board.length === 17 && t.board.every((x) => x.pos === 0), 'piste de 17 lettres, toutes au milieu');
  check(t.teams[t.team].players.some((p) => p.id === t.captainId) && t.category, `tour 1 : un capitaine de l'équipe au tour, catégorie « ${t.category} »`);

  // Un joueur qui n'est pas capitaine ne peut pas jouer ; un mot mal formé est refusé en privé.
  const notCap = t.teams[t.team].players.find((p) => p.id !== t.captainId).id;
  act(notCap, 'word', { word: 'Bonbon' });
  const err = nextEvent(sockOf(t.captainId), 'game:privateData', (d) => d.type === 'pousselettres' && d.error);
  act(t.captainId, 'word', { word: 'deux mots' });
  check(!!(await err).error, 'mot en deux parties refusé (message au capitaine)');

  // Mot valide, contesté puis refusé à la majorité : lettres remises, tour perdu.
  const A = t.team;
  const check1 = nextEvent(host, 'game:activate', (d) => d.phase === 'check');
  act(t.captainId, 'word', { word: 'Bonbon' });
  const c1 = await check1;
  check(c1.word === 'Bonbon' && c1.board.find((x) => x.letter === 'B').pos !== 0, 'mot joué : les lettres avancent (phase de contestation)');
  const opp = c1.teams[1 - A].players[0].id;
  const voteP = nextEvent(host, 'game:activate', (d) => d.phase === 'vote');
  act(c1.teams[A].players[0].id, 'contest');           // son propre camp ne peut pas contester
  act(opp, 'contest');
  const v = await voteP;
  check(v.contesterName && v.expected === 4, 'contestation : vote de tous les joueurs');
  const verdictP = nextEvent(host, 'game:activate', (d) => d.phase === 'verdict');
  const all = [...v.teams[0].players, ...v.teams[1].players].map((p) => p.id);
  all.forEach((id, i) => act(id, 'vote', { ok: i === 0 }));  // 1 pour, 3 contre
  const vd = await verdictP;
  check(vd.refused && vd.board.every((x) => x.pos === 0), 'mot refusé : les lettres reviennent au milieu');
  t = await nextEvent(host, 'game:activate', (d) => d.phase === 'turn' && d.turn === 2, 8000);
  check(t.team === 1 - A, 'tour perdu : la main passe à l\'autre équipe');

  // Temps écoulé (passer) → retour à l'équipe A.
  act(t.captainId, 'pass');
  await nextEvent(host, 'game:activate', (d) => d.phase === 'timeout');
  t = await nextEvent(host, 'game:activate', (d) => d.phase === 'turn' && d.turn === 3, 8000);
  check(t.team === A, 'temps écoulé : au tour de l\'autre équipe');

  // « Bonbon » refusé tout à l'heure peut être rejoué ; contesté mais validé → A rejoue.
  const c2P = nextEvent(host, 'game:activate', (d) => d.phase === 'check');
  act(t.captainId, 'word', { word: 'Bonbon' });
  const c2 = await c2P;
  const vote2 = nextEvent(host, 'game:activate', (d) => d.phase === 'vote');
  act(c2.teams[1 - A].players[1].id, 'contest');
  await vote2;
  const verdict2 = nextEvent(host, 'game:activate', (d) => d.phase === 'verdict');
  all.forEach((id, i) => act(id, 'vote', { ok: i !== 0 }));
  const vd2 = await verdict2;
  const B = vd2.board.find((x) => x.letter === 'B');
  check(!vd2.refused && B.out === null && Math.abs(B.pos) === 2, 'mot validé : B poussée deux fois arrive sur la dernière case (piste de 2 cases)');
  t = await nextEvent(host, 'game:activate', (d) => d.phase === 'turn', 8000);
  check(t.team === A && t.replay, 'contestation rejetée : la même équipe rejoue');

  // Mot déjà joué → refusé ; sinon fin de partie (objectif 1 lettre atteint, tours égaux).
  const err2 = nextEvent(sockOf(t.captainId), 'game:privateData', (d) => d.error && /déjà/.test(d.error));
  act(t.captainId, 'word', { word: 'bonbon' });
  check(!!(await err2), 'un mot déjà joué est refusé');
  const endP = nextEvent(host, 'game:reveal', (d) => d.type === 'pousselettres' && d.phase === 'end', 12000);
  const c3P = nextEvent(host, 'game:activate', (d) => d.phase === 'check');
  act(t.captainId, 'word', { word: 'Baobab' });  // B depuis la dernière case : elle sort
  await c3P;
  const lastTurn = nextEvent(host, 'game:activate', (d) => d.phase === 'turn', 8000);
  host.emit('host:action', { code, action: 'skipPhase' });
  const lt = await lastTurn;
  check(lt.team === 1 - A && lt.teams[A].outs >= 1, 'objectif atteint par A, mais B joue encore pour égaliser le nombre de tours');
  act(lt.captainId, 'pass');
  const end = await endP;
  check(end.winner === A && end.outs[A] >= 1, `fin : ${end.teams[A].name} gagne (${end.outs[A]} lettres sorties, tours égaux)`);
  const scoreOf = (id) => end.scores.find((s) => s.id === id || s.playerId === id);
  check(end.scores.length === 4, 'scores attribués à tous les joueurs');
  // Ambiance : l'hôte coupe son et animations → relayé aux joueurs (et à la TV).
  const prefsP = nextEvent(socks[0], 'room:prefs', (p) => p.sound === false && p.anim === false);
  host.emit('host:prefs', { code, sound: false, anim: false });
  check(!!(await prefsP), 'ambiance : le choix de l\'hôte (son, animations) est relayé aux appareils');
  const finishedP = nextEvent(host, 'game:finished');
  host.emit('host:action', { code, action: 'finish' });
  await finishedP;
  check(true, 'l\'hôte termine le jeu');
  void scoreOf;
  [host, ...socks].forEach((s) => s.close());
}

async function main() {
  unitTests();
  await fullGame();
  await new Promise((r) => setTimeout(r, 300));
  if (failures) { console.log(`\n❌ ${failures} vérification(s) en échec`); process.exit(1); }
  console.log('\n✅ Pousse-Lettres : tout est OK');
  process.exit(0);
}
main().catch((e) => { console.error('❌', e); process.exit(1); });
