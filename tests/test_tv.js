// Écran TV (/tv) : un écran en lecture seule rejoint une soirée avec son code, reçoit tout ce
// que reçoit l'hôte (salon, jeu, progression, fin), ne peut rien piloter, et la soirée en
// pilotage automatique continue jusqu'au bout même si l'écran de l'hôte est fermé. Une nouvelle
// soirée garde le même code : joueurs et TV restent connectés.
const { URL, connectHost, connectPlayer } = require('./helpers');
const { io } = require('socket.io-client');

let failures = 0;
function check(cond, label) {
  if (cond) console.log(`  ✅ ${label}`);
  else { failures++; console.log(`  ❌ ${label}`); }
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
function nextEvent(socket, event, pred = () => true, timeout = 10000) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => { socket.off(event, h); reject(new Error(`timeout ${event}`)); }, timeout);
    function h(d) { if (pred(d)) { clearTimeout(t); socket.off(event, h); resolve(d); } }
    socket.on(event, h);
  });
}
const connectTv = async () => { const s = io(URL, { transports: ['websocket'] }); await new Promise((r) => s.on('connect', r)); return s; };
const tvJoin = (tv, code) => new Promise((r) => tv.emit('display:join', { code }, r));
const QD = { themesPerPlayer: 0, rounds: 1, pickSeconds: 2, questionSeconds: 3, revealSeconds: 2, podiumSeconds: 2 };

async function setup(names) {
  const host = await connectHost();
  const { code } = await new Promise((r) => host.emit('host:create', r));
  const players = names.map(() => connectPlayer());
  await Promise.all(players.map((p) => new Promise((r) => p.on('connect', r))));
  return { host, code, players };
}

async function main() {
  console.log('▶ Rejoindre en écran TV');
  const tv = await connectTv();
  check((await tvJoin(tv, 'ZZZZ')).error, 'code inconnu refusé');
  const { host, code, players } = await setup(['Alice', 'Bob']);
  const res = await tvJoin(tv, code.toLowerCase());
  check(res.ok && res.code === code && res.phase === 'LOBBY', 'la TV rejoint le salon avec le code (minuscules acceptées)');
  const seen = nextEvent(tv, 'room:players', (l) => l.length === 2);
  for (const [i, p] of players.entries()) await new Promise((r) => p.emit('player:join', { code, name: ['Alice', 'Bob'][i] }, r));
  check((await seen).map((p) => p.name).join(',') === 'Alice,Bob', 'la TV voit les joueurs arriver');

  console.log('▶ Partie suivie sur la TV, hôte fermé');
  const act = nextEvent(tv, 'game:activate', (d) => d.type === 'quizduel');
  host.emit('host:startParty', { code, playlist: ['quizduel'], config: { quizduel: { ...QD, packNames: ['Culture générale'] } } });
  check((await act).phase === 'pick', 'la TV affiche le jeu lancé par l\'hôte');
  const q = await nextEvent(tv, 'game:activate', (d) => d.phase === 'question', 6000);
  const prog = nextEvent(tv, 'game:update', (d) => d.kind === 'progress', 3000);
  players[0].emit('player:action', { code, action: 'answer', payload: { choice: 0 } });
  check((await prog).received === 1, 'la TV reçoit aussi les infos réservées à l\'écran hôte (progression)');

  let moved = false;
  const watch = () => { moved = true; };
  tv.on('game:activate', watch); tv.on('game:reveal', watch);
  tv.emit('host:action', { code, action: 'skipPhase' });
  tv.emit('host:action', { code, action: 'hub:end' });
  tv.emit('host:startParty', { code, playlist: ['quiplash'] });
  await wait(600);
  check(!moved, 'la TV ne peut rien piloter (actions hôte ignorées)');
  tv.off('game:activate', watch); tv.off('game:reveal', watch);

  const late = await connectTv();
  const lateAct = nextEvent(late, 'game:activate', (d) => d.type === 'quizduel', 3000);
  check((await tvJoin(late, code)).phase === 'PLAYING' && (await lateAct).question === q.question, 'une TV qui arrive en cours de partie retrouve l\'écran courant');
  late.close();

  host.close(); // l'hôte ferme son onglet : la soirée continue toute seule
  const fin = await nextEvent(tv, 'game:finished', () => true, 45000);
  check(fin.autoNextAt > Date.now(), 'fin du Quiz Duel automatique : suite programmée par le serveur');
  const end = await nextEvent(tv, 'party:end', () => true, 16000);
  check(end.scores.length === 2, 'sans l\'hôte, la soirée arrive jusqu\'aux résultats finaux');

  console.log('▶ Annuler la suite automatique');
  const s2 = await setup(['Chloé', 'David']);
  for (const [i, p] of s2.players.entries()) await new Promise((r) => p.emit('player:join', { code: s2.code, name: ['Chloé', 'David'][i] }, r));
  await tvJoin(tv, s2.code);
  s2.host.emit('host:startParty', { code: s2.code, playlist: ['quizduel', 'quizduel'], config: { quizduel: { ...QD, packNames: ['Culture générale'] } } });
  const fin2 = await nextEvent(tv, 'game:finished', () => true, 45000);
  check(fin2.autoNextAt && fin2.playlistIndex === 0, 'premier jeu fini : suite programmée');
  const cancelled = nextEvent(tv, 'hub:autoCancelled', () => true, 3000);
  s2.host.emit('host:action', { code: s2.code, action: 'hub:cancelAuto' });
  await cancelled;
  const again = await connectTv();
  const resync = nextEvent(again, 'game:finished', () => true, 3000);
  await tvJoin(again, s2.code);
  check((await resync).autoNextAt === null, 'l\'hôte annule : plus de suite programmée (la TV est prévenue)');
  const next = nextEvent(tv, 'game:activate', (d) => d.type === 'quizduel', 3000);
  s2.host.emit('host:action', { code: s2.code, action: 'hub:next' });
  check((await next).phase === 'pick', 'l\'hôte relance à la main quand il veut');
  const ended = nextEvent(tv, 'party:end', () => true, 3000);
  s2.host.emit('host:action', { code: s2.code, action: 'hub:end' });
  await ended;

  console.log('▶ Nouvelle soirée avec le même code');
  const resetTv = nextEvent(tv, 'room:reset', () => true, 3000);
  const resetPlayer = nextEvent(s2.players[0], 'room:reset', () => true, 3000);
  const listAfter = nextEvent(tv, 'room:players', () => true, 3000);
  s2.host.emit('host:action', { code: s2.code, action: 'hub:reset' });
  check((await resetTv).code === s2.code && !!(await resetPlayer), 'la TV et les joueurs sont prévenus, le code ne change pas');
  const list = await listAfter;
  check(list.length === 2 && list.every((p) => p.score === 0 && p.connected), 'mêmes joueurs, toujours connectés, scores remis à zéro');
  const re = await connectTv();
  check((await tvJoin(re, s2.code)).phase === 'LOBBY', 'le salon est revenu à l\'accueil');
  re.close();
  const newcomer = connectPlayer();
  await new Promise((r) => newcomer.on('connect', r));
  check((await new Promise((r) => newcomer.emit('player:join', { code: s2.code, name: 'Emma' }, r))).ok, 'un nouveau joueur peut rejoindre avec le même code');
  const relaunch = nextEvent(s2.players[1], 'game:activate', (d) => d.type === 'quizduel', 5000);
  s2.host.emit('host:startParty', { code: s2.code, playlist: ['quizduel'], config: { quizduel: { ...QD, packNames: ['Culture générale'] } } });
  check((await relaunch).phase === 'pick', 'nouvelle partie lancée sans que personne ne se reconnecte');
  s2.host.emit('host:action', { code: s2.code, action: 'hub:end' });
  newcomer.close();

  [tv, again, s2.host, ...players, ...s2.players].forEach((s) => s.close());
  console.log(failures ? `\n❌ ${failures} échec(s)` : '\n✅ Écran TV : tout est OK');
  process.exit(failures ? 1 : 0);
}
main().catch((e) => { console.error('❌', e); process.exit(1); });
