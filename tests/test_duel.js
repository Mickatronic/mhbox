// Duel Quorio (façon QuizUp) : mise en relation en direct, fantôme, robot, défi entre amis,
// revanche, départ d'un joueur, enregistrement (XP, bilan, profil, fil d'activité).
// Le serveur de test accélère le duel (tests/run.js : DUEL_MATCH_WAIT_MS, DUEL_INTRO_MS…).
const { io } = require('socket.io-client');
const { URL } = require('./helpers');

let failures = 0;
function check(cond, label) {
  if (cond) console.log(`  ✅ ${label}`);
  else { failures++; console.log(`  ❌ ${label}`); }
}
const uniq = () => Math.random().toString(36).slice(2, 7);
function once(socket, event, timeout = 8000) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`timeout ${event}`)), timeout);
    socket.once(event, (d) => { clearTimeout(t); resolve(d); });
  });
}
const ack = (socket, event, payload) => new Promise((r) => socket.emit(event, payload || {}, r));
function connect(cookie) {
  const s = io(URL + '/duel', { transports: ['websocket'], forceNew: true, extraHeaders: cookie ? { Cookie: cookie } : {} });
  return new Promise((r) => s.on('connect', () => r(s)));
}
function client() {
  const c = { cookie: '' };
  c.req = async (method, path, body) => {
    const res = await fetch(URL + path, {
      method, headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(c.cookie ? { Cookie: c.cookie } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const set = res.headers.get('set-cookie');
    if (set) c.cookie = set.split(';')[0];
    const text = await res.text();
    let data = text;
    try { data = JSON.parse(text); } catch { /* texte */ }
    return { status: res.status, body: data };
  };
  ['get', 'post'].forEach((m) => { c[m] = (p, b) => c.req(m.toUpperCase(), p, b); });
  return c;
}
async function player(prefix) {
  const c = client();
  c.name = `${prefix}_${uniq()}`;
  await c.post('/api/auth/register', { username: c.name, password: 'motdepasse1' });
  return c;
}

// 7 QCM : la bonne réponse est le choix « Bon <n> ».
const QS = Array.from({ length: 7 }, (_, i) => ({
  type: 'qcm', q: `Question duel ${i + 1} ?`, choices: [`Faux ${i}a`, `Bon ${i}`, `Faux ${i}b`], correct: [1], time: 10,
}));
const goodChoice = (q) => q.choices.findIndex((c) => c.startsWith('Bon '));

// Joue un duel jusqu'au bout : strategy(q) renvoie la soumission (ou null pour ne pas répondre).
function autoplay(sock, strategy) {
  const reveals = [];
  const onQ = (q) => { const sub = strategy(q); if (sub) sock.emit('duel:answer', { submission: sub }, () => {}); };
  const onR = (r) => reveals.push(r);
  sock.on('duel:question', onQ);
  sock.on('duel:reveal', onR);
  return once(sock, 'duel:end', 30000).then((end) => {
    sock.off('duel:question', onQ); sock.off('duel:reveal', onR);
    return { end, reveals };
  });
}
const right = (q) => ({ choice: goodChoice(q) });
const wrong = (q) => ({ choice: goodChoice(q) === 0 ? 1 : 0 });

// Les questionnaires des joueurs passent en validation : l'admin valide tout ce qui attend.
async function approveAll() {
  const admin = client();
  await admin.post('/api/auth/login', { login: 'admin', password: process.env.ADMIN_PASSWORD || 'changeme123' });
  const { pending } = (await admin.get('/api/arcade/moderation')).body;
  for (const q of pending) await admin.post(`/api/arcade/questionnaires/${q.id}/review`, { decision: 'approve' });
  return pending.length;
}

async function main() {
  console.log('▶ Préparation : joueurs et thèmes');
  const A = await player('DuelA');
  const B = await player('DuelB');
  const C = await player('DuelC');
  const theme = (await A.post('/api/arcade/themes', { name: `Duel ${uniq()}`, icon: '⚔️', color: '#FF5A5F' })).body;
  const qn = await A.post('/api/arcade/questionnaires', { theme_id: theme.id, title: 'Duel', questions: QS });
  check(qn.status === 201, 'questionnaire de 7 questions publié');
  const small = (await A.post('/api/arcade/themes', { name: `Petit ${uniq()}` })).body;
  await A.post('/api/arcade/questionnaires', { theme_id: small.id, title: 'Deux', questions: QS.slice(0, 2) });
  const botTheme = (await A.post('/api/arcade/themes', { name: `Robot ${uniq()}` })).body;
  await A.post('/api/arcade/questionnaires', { theme_id: botTheme.id, title: 'Trois', questions: QS.slice(0, 3) });
  check((await approveAll()) >= 3, 'questionnaires validés par l\'admin');

  const anon = await connect();
  check(Boolean((await ack(anon, 'duel:search', { themeId: theme.id })).error), 'un duel demande un compte');
  anon.disconnect();

  const sA = await connect(A.cookie);
  const sB = await connect(B.cookie);
  const sC = await connect(C.cookie);
  check(/assez de questions/.test((await ack(sA, 'duel:search', { themeId: small.id })).error || ''), 'thème de moins de 3 questions refusé');
  check((await ack(sA, 'duel:answer', { submission: { choice: 0 } })).error, 'répondre hors duel est refusé');

  // =================================================================
  console.log('▶ Duel en direct');
  const xpBefore = (await A.get('/api/arcade/me')).body.xp;
  const wA = await ack(sA, 'duel:search', { themeId: theme.id });
  check(wA.waiting && wA.theme.id === theme.id, 'A attend un adversaire');
  const startA = once(sA, 'duel:start');
  const startB = once(sB, 'duel:start');
  const mB = await ack(sB, 'duel:search', { themeId: theme.id });
  check(mB.matched, 'B trouve A tout de suite');
  const [dA, dB] = await Promise.all([startA, startB]);
  check(dA.opponentKind === 'live' && dA.id === dB.id && dA.total === 7, 'duel en direct, 7 questions, même duel pour les deux');
  check(dA.seats[1 - dA.you].name === B.name && dB.seats[1 - dB.you].name === A.name, 'chacun voit l\'autre comme adversaire');
  check(!JSON.stringify(dA).includes('"correct"'), 'aucune bonne réponse envoyée au départ');

  const opponentSeen = [];
  sB.on('duel:answered', (x) => opponentSeen.push(x.seat));
  const [rA, rB] = await Promise.all([autoplay(sA, right), autoplay(sB, wrong)]);
  sB.off('duel:answered');
  check(opponentSeen.includes(dA.you), 'B est prévenu quand A a répondu');
  check(rA.end.outcome === 'win' && rB.end.outcome === 'loss', 'A gagne, B perd');
  check(rA.end.scores[dA.you] > 0 && rA.end.scores[1 - dA.you] === 0, 'scores : A marque, B à zéro');
  const lastA = rA.reveals[6].results[dA.you].points;
  check(rA.reveals[6].last && lastA > 200, `dernière question doublée (${lastA} points > 200)`);
  check(rA.reveals.every((r) => r.results[dA.you].points >= 100), 'chaque bonne réponse rapporte au moins 100 points');
  check(rA.end.xp > 0 && rA.end.newCount === 7, `XP gagnée (${rA.end.xp}) et 7 nouvelles questions`);
  check(rA.end.recap.length === 7 && rA.end.recap[0].answer.startsWith('Bon'), 'récapitulatif avec les bonnes réponses à la fin');
  const achA = rA.end.achievements.map((x) => x.key);
  check(['first_duel', 'duel_win', 'live_win', 'first_challenge'].every((k) => achA.includes(k)), `succès de A à la fin du duel : ${achA.join(', ')}`);
  check(!rB.end.achievements.some((x) => x.key === 'duel_win') && rB.end.achievements.some((x) => x.key === 'first_duel'), 'B : « En garde ! » mais pas de victoire');
  check(rA.end.themeLevel && rA.end.themeLevel.level >= 2 && rA.end.themeLevelUp, `niveau de A dans le thème : ${rA.end.themeLevel.level} (${rA.end.themeLevel.title})`);
  check(dA.seats[dA.you].level === 1 && dA.seats[dA.you].title === 'Novice', 'au départ, niveau du thème affiché en duel (1, Novice)');

  const meA = (await A.get('/api/arcade/me')).body;
  check(meA.duels.wins === 1 && meA.duels.losses === 0, 'bilan de A : 1 victoire');
  check(meA.xp === xpBefore + rA.end.xp, 'l\'XP du duel compte dans le niveau');
  const profB = (await B.get(`/api/arcade/profile/${B.name}`)).body;
  check(profB.duel_record.losses === 1 && profB.duels[0].opponent === A.name && profB.duels[0].outcome === 'loss', 'profil de B : défaite contre A');
  const feed = (await A.get('/api/arcade/feed')).body;
  check(feed.some((f) => f.kind === 'duel' && f.username === A.name && f.title === B.name), 'fil d\'activité : « A a battu B »');
  const th = (await A.get(`/api/arcade/themes/${theme.id}`)).body;
  check(th.mine.duels.wins === 1 && th.mine.seen === 7, 'page du thème : bilan des duels et questions vues');

  // =================================================================
  console.log('▶ Revanche, puis départ d\'un joueur');
  const askedP = once(sB, 'duel:rematch');
  const rmA = await ack(sA, 'duel:rematch');
  check(rmA.waiting, 'A demande la revanche, en attente de B');
  check((await askedP).name === A.name, 'B est prévenu de la demande');
  const st2A = once(sA, 'duel:start');
  const st2B = once(sB, 'duel:start');
  check((await ack(sB, 'duel:rematch')).ok, 'B accepte');
  const [d2A] = await Promise.all([st2A, st2B]);
  check(d2A.via === 'rematch' && d2A.id !== dA.id, 'nouveau duel « revanche »');
  // A quitte l'écran : B joue seul, sans attendre la fin du chrono de A.
  const t0 = Date.now();
  const play2B = autoplay(sB, right);
  await once(sA, 'duel:question');
  await ack(sA, 'duel:leave');
  const r2B = await play2B;
  check(Date.now() - t0 < 12000, `B n'attend pas A (${Date.now() - t0} ms pour finir)`);
  check(r2B.end.outcome === 'win', 'B gagne la revanche');

  // =================================================================
  console.log('▶ Fantôme');
  const wC = await ack(sC, 'duel:search', { themeId: theme.id });
  check(wC.waiting, 'C attend un adversaire');
  const gStart = await once(sC, 'duel:start');
  const ghost = gStart.seats[1 - gStart.you];
  check(gStart.opponentKind === 'ghost' && [A.name, B.name].includes(ghost.name), `personne en ligne : C affronte le fantôme de ${ghost.name}`);
  const rC = await autoplay(sC, wrong); // C se trompe à chaque fois
  check(rC.end.outcome !== 'win' && rC.end.scores[gStart.you] === 0, 'C qui se trompe ne marque rien');
  check(rC.end.recap.length >= 3, 'les questions du fantôme sont celles de sa partie');
  check(rC.end.correct[1 - gStart.you] === rC.end.recap.filter((r) => r.results[1 - gStart.you].isCorrect).length, `fantôme : ${rC.end.scores[1 - gStart.you]} points rejoués`);

  // =================================================================
  console.log('▶ Robot');
  const wR = await ack(sC, 'duel:search', { themeId: botTheme.id });
  check(wR.waiting, 'thème sans autre joueur : attente');
  const bStart = await once(sC, 'duel:start');
  check(bStart.opponentKind === 'bot' && bStart.seats[1 - bStart.you].name === 'Robot Quorio', 'aucun fantôme : C affronte le robot');
  const rBot = await autoplay(sC, right);
  check(rBot.end.recap.length === 3, 'duel de 3 questions (tout le thème)');
  check(rBot.end.scores[bStart.you] > 0, 'C marque contre le robot');
  const again = once(sC, 'duel:start');
  check((await ack(sC, 'duel:rematch')).ok, '« Rejouer » contre un robot relance tout de suite');
  const b2 = await again;
  check(b2.via === 'rematch' && b2.opponentKind === 'bot', 'nouveau duel contre le robot');
  await ack(sC, 'duel:leave');
  await once(sC, 'duel:end', 15000);

  // =================================================================
  console.log('▶ Défi entre amis');
  const fr = await ack(sA, 'duel:friend', { themeId: theme.id });
  check(/^[A-Z2-9]{5}$/.test(fr.code || ''), `code de défi : ${fr.code}`);
  check((await ack(sA, 'duel:join', { code: fr.code })).error, 'on ne rejoint pas son propre défi');
  check((await ack(sB, 'duel:info', { code: 'ZZZZZ' })).error, 'code inconnu refusé');
  const info = await ack(sB, 'duel:info', { code: fr.code.toLowerCase() });
  check(info.host && info.host.name === A.name && info.theme.id === theme.id, 'B voit qui le défie et sur quel thème');
  const fA = once(sA, 'duel:start');
  const fB = once(sB, 'duel:start');
  check((await ack(sB, 'duel:join', { code: fr.code })).ok, 'B accepte le défi');
  const [f1] = await Promise.all([fA, fB]);
  check(f1.via === 'friend' && f1.opponentKind === 'live', 'duel entre amis en direct');
  check((await ack(sC, 'duel:join', { code: fr.code })).error, 'le code ne sert qu\'une fois');
  // Reprise après rechargement : l'état courant est renvoyé.
  const sA2 = await connect(A.cookie);
  const res = await ack(sA2, 'duel:resume');
  check(res.duel && res.duel.id === f1.id, 'reprise du duel en cours depuis un nouvel onglet');
  sA.disconnect(); sA2.disconnect(); sB.disconnect();
  await new Promise((r) => setTimeout(r, 6000)); // les deux partis : le duel se termine seul
  const sB2 = await connect(B.cookie);
  const res2 = await ack(sB2, 'duel:resume', { includeEnded: true });
  check(res2.duel && res2.duel.phase === 'ended', 'deux joueurs partis : le duel se termine sans attendre les chronos');

  sB2.disconnect(); sC.disconnect();
  console.log(failures ? `\n❌ ${failures} échec(s)` : '\n✅ Duel Quorio : tout est OK');
  process.exit(failures ? 1 : 0);
}

main().catch((e) => { console.error('❌', e); process.exit(1); });
