// Quorio dans MHBox : comptes et rôles, bibliothèque de quiz (import/export), parties en classe
// (rythme piloté, autonome, devoir), arcade (thèmes, questionnaires, défis, classements, profils).
const { io } = require('socket.io-client');
const { URL } = require('./helpers');

const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'changeme123';
let failures = 0;
function check(cond, label) {
  if (cond) console.log(`  ✅ ${label}`);
  else { failures++; console.log(`  ❌ ${label}`); }
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const uniq = () => Math.random().toString(36).slice(2, 7);
function once(socket, event, timeout = 4000) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`timeout ${event}`)), timeout);
    socket.once(event, (d) => { clearTimeout(t); resolve(d); });
  });
}
const ack = (socket, event, payload) => new Promise((r) => socket.emit(event, payload, r));
function connect(cookie) {
  const s = io(URL + '/quiz', { transports: ['websocket'], forceNew: true, extraHeaders: cookie ? { Cookie: cookie } : {} });
  return new Promise((r) => s.on('connect', () => r(s)));
}

// Petit client HTTP avec cookie de session.
function client() {
  const c = { cookie: '' };
  c.req = async (method, path, body, { raw = false } = {}) => {
    const res = await fetch(URL + path, {
      method, headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(c.cookie ? { Cookie: c.cookie } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const set = res.headers.get('set-cookie');
    if (set) c.cookie = set.split(';')[0];
    const text = await res.text();
    let data = text;
    if (!raw) { try { data = JSON.parse(text); } catch { /* texte brut (CSV) */ } }
    return { status: res.status, body: data };
  };
  ['get', 'post', 'put', 'patch', 'delete'].forEach((m) => { c[m] = (p, b, o) => c.req(m.toUpperCase(), p, b, o); });
  return c;
}

const QUESTIONS = [
  { type: 'qcm', q: 'Capitale de la France ?', choices: ['Lyon', 'Paris', 'Nice'], correct: [1], time: 20 },
  { type: 'vrai_faux', q: 'Le soleil est une étoile.', correct: true, time: 15 },
  { type: 'nuage_mots', q: 'Un mot pour ce cours ?', time: 30 },
  { type: 'texte_libre', q: 'Symbole chimique de l\'eau ?', answers: ['H2O'], time: 20 },
  { type: 'curseur', q: 'Année de la prise de la Bastille ?', min: 1700, max: 1900, step: 1, correct: 1789, tolerance: 0, unit: '', time: 20 },
  { type: 'puzzle', q: 'Dans l\'ordre', items: ['un', 'deux', 'trois'], time: 30 },
  { type: 'association', q: 'Associe', pairs: [{ left: 'France', right: 'Paris' }, { left: 'Italie', right: 'Rome' }], time: 30 },
  { type: 'question_ouverte', q: 'Qu\'as-tu retenu ?', time: 60 },
];

async function main() {
  // =================================================================
  console.log('▶ Comptes et rôles');
  const admin = client();
  const al = await admin.post('/api/auth/login', { login: 'admin', password: ADMIN_PASSWORD });
  check(al.status === 200 && al.body.role === 'admin', 'connexion admin via /api/auth/login (rôle admin)');

  const joueur = client();
  const jName = `Joueur_${uniq()}`;
  const reg = await joueur.post('/api/auth/register', { username: jName, password: 'motdepasse1' });
  check(reg.status === 201 && reg.body.role === 'joueur', 'inscription libre : compte joueur');
  const dup = await client().post('/api/auth/register', { username: jName.toUpperCase(), password: 'motdepasse1' });
  check(dup.status === 409, 'pseudo unique sans tenir compte des majuscules');
  check((await client().post('/api/auth/register', { username: 'ab', password: 'motdepasse1' })).status === 400, 'pseudo trop court refusé');
  check((await joueur.get('/api/quiz/quizzes')).status === 403, 'un joueur n\'accède pas à la bibliothèque de quiz');
  check((await joueur.get('/api/seance/sessions/live')).status === 401, 'un joueur n\'accède pas aux séances');
  check((await client().post('/api/seance/auth/login', { username: jName, password: 'motdepasse1' })).status === 403, 'la connexion Séance refuse un compte joueur');
  const meJ = await joueur.get('/api/auth/me');
  check(meJ.body.authenticated && meJ.body.avatar, 'profil du joueur avec avatar attribué');
  check((await joueur.put('/api/auth/me', { avatar: '🐙', color: '#FFD9C7', bio: 'Salut' })).body.avatar === '🐙', 'modification de l\'avatar');

  const profName = `prof_${uniq()}`;
  const cp = await admin.post('/api/auth/users', { username: profName, password: 'provisoire1', role: 'prof' });
  check(cp.status === 201 && cp.body.role === 'prof', 'l\'admin crée un compte prof');
  check((await joueur.post('/api/auth/users', { username: `x_${uniq()}`, password: 'provisoire1' })).status === 403, 'un joueur ne crée pas de compte');
  const prof = client();
  const pl = await prof.post('/api/auth/login', { login: profName, password: 'provisoire1' });
  check(pl.body.mustChangePassword === true, 'le prof doit changer son mot de passe provisoire');
  check((await prof.post('/api/auth/change-password', { oldPassword: 'provisoire1', newPassword: 'nouveaumdp1' })).status === 200, 'changement de mot de passe');
  const prof2 = client();
  const p2Name = `prof_${uniq()}`;
  await admin.post('/api/auth/users', { username: p2Name, password: 'provisoire1', role: 'prof' });
  await prof2.post('/api/auth/login', { login: p2Name, password: 'provisoire1' });

  const victim = client();
  const vName = `promu_${uniq()}`;
  const vReg = await victim.post('/api/auth/register', { username: vName, password: 'motdepasse1' });
  const promote = await admin.patch(`/api/auth/users/${vReg.body.id}`, { role: 'prof' });
  check(promote.status === 200 && promote.body.role === 'prof', 'l\'admin change un rôle');
  check((await victim.get('/api/auth/me')).body.authenticated === false, 'le compte promu est déconnecté (nouveau rôle à la reconnexion)');
  check((await admin.patch(`/api/auth/users/${al.body.id}`, { role: 'joueur' })).status === 400, 'l\'admin ne peut pas changer son propre rôle');

  // =================================================================
  console.log('▶ Bibliothèque de quiz');
  const quiz = (await prof.post('/api/quiz/quizzes', { title: 'Quiz test' })).body;
  const bad = await prof.put(`/api/quiz/quizzes/${quiz.id}`, { questions: [QUESTIONS[0], { type: 'curseur', q: 'x', min: 10, max: 5, correct: 7 }] });
  check(bad.status === 400 && /^Question 2 :/.test(bad.body.error), 'question invalide refusée avec son numéro');
  const saved = await prof.put(`/api/quiz/quizzes/${quiz.id}`, { title: 'Quiz complet', questions: QUESTIONS });
  check(saved.status === 200 && saved.body.questions.length === 8, 'quiz enregistré avec les 8 types de questions');
  check(saved.body.questions[3].time === 20 && saved.body.questions[0].correct[0] === 1, 'temps et bonnes réponses conservés');
  check((await prof2.get(`/api/quiz/quizzes/${quiz.id}`)).status === 404, 'un autre prof ne voit pas ce quiz');
  check((await admin.get(`/api/quiz/quizzes/${quiz.id}`)).status === 200, 'l\'admin voit tous les quiz');

  const exp = await prof.get(`/api/quiz/quizzes/${quiz.id}/export?format=json`);
  const imp = await prof.post('/api/quiz/quizzes/import', { format: 'json', content: JSON.stringify(exp.body) });
  check(imp.status === 201 && imp.body.question_count === 8, 'export puis import JSON : 8 questions');
  const csv = await prof.get(`/api/quiz/quizzes/${quiz.id}/export?format=csv`, undefined, { raw: true });
  check(typeof csv.body === 'string' && csv.body.includes('question;type;temps_limite'), 'export CSV au format tableur (séparateur ;)');
  const impCsv = await prof.post('/api/quiz/quizzes/import', { format: 'csv', content: csv.body, title: 'Depuis CSV' });
  check(impCsv.status === 201 && impCsv.body.question_count === 8, 'import du CSV exporté : 8 questions');
  const back = (await prof.get(`/api/quiz/quizzes/${impCsv.body.id}`)).body.questions;
  check(JSON.stringify(back.map((q) => q.type)) === JSON.stringify(QUESTIONS.map((q) => q.type)) && back[4].correct === 1789 && back[6].pairs[1].right === 'Rome',
    'le CSV restitue types, curseur et paires');
  const old = await prof.post('/api/quiz/quizzes/import', { format: 'json', content: { title: 'Ancien Quorio', questions: [
    { text: 'Q?', type: 'qcm', time_limit: 25, answers: [{ text: 'A', is_correct: false }, { text: 'B', is_correct: true }] },
    { text: 'V?', type: 'vrai_faux', answers: [{ text: 'Vrai', is_correct: false }, { text: 'Faux', is_correct: true }] },
    { text: 'C?', type: 'curseur', slider_min: 0, slider_max: 10, slider_correct: 3, slider_tolerance: 1 }] } });
  const oldQs = (await prof.get(`/api/quiz/quizzes/${old.body.id}`)).body.questions;
  check(old.status === 201 && oldQs[0].correct[0] === 1 && oldQs[0].time === 25 && oldQs[1].correct === false && oldQs[2].tolerance === 1, 'import d\'un export de l\'ancien Quorio');
  check((await prof.post(`/api/quiz/quizzes/${quiz.id}/duplicate`)).status === 201, 'duplication d\'un quiz');

  // =================================================================
  console.log('▶ Partie en direct, rythme piloté, points fixes');
  const g = (await prof.post('/api/quiz/games', { quiz_id: quiz.id, mode: 'live', pacing: 'host', speed_scoring: false })).body;
  check(/^\d{6}$/.test(g.pin) && g.speed_scoring === false, 'partie créée avec un PIN à 6 chiffres, sans rapidité');
  check((await client().get(`/api/quiz/games/pin/${g.pin}`)).body.title === 'Quiz complet', 'le PIN est vérifiable sans compte');
  check((await prof.get(`/api/quiz/games/${g.id}/join`)).body.qr.startsWith('data:image/png'), 'QR code pour rejoindre');

  const anonHost = await connect();
  check((await ack(anonHost, 'host:join', { pin: g.pin })).error, 'écran de projection refusé sans compte');
  const otherHost = await connect(prof2.cookie);
  check((await ack(otherHost, 'host:join', { pin: g.pin })).error, 'écran de projection refusé à un autre prof');
  anonHost.close(); otherHost.close();

  const host = await connect(prof.cookie);
  const hj = await ack(host, 'host:join', { pin: g.pin });
  check(hj.ok && hj.game.total === 8, 'le prof ouvre l\'écran de projection');
  const p1 = await connect(); const p2 = await connect();
  const j1 = await ack(p1, 'player:join', { pin: g.pin, nickname: 'Alice' });
  const j2 = await ack(p2, 'player:join', { pin: g.pin, nickname: 'Bob' });
  check(j1.ok && j2.ok && j1.token, 'deux joueurs rejoignent');
  const p3 = await connect();
  check((await ack(p3, 'player:join', { pin: g.pin, nickname: 'alice' })).error, 'pseudo déjà pris refusé');
  const j3 = await ack(p3, 'player:join', { pin: g.pin, nickname: 'Intrus' });
  const kicked = once(p3, 'kicked');
  check((await ack(host, 'host:kick', { playerId: j3.playerId })).ok, 'le prof retire un joueur');
  await kicked; p3.close();

  const q1a = once(p1, 'question'); const q1b = once(p2, 'question');
  await ack(host, 'host:start', {});
  const q1 = await q1a; await q1b;
  check(q1.type === 'qcm' && q1.choices.length === 3 && q1.correct === undefined, 'question envoyée sans la bonne réponse');
  const reveal1 = once(host, 'reveal'); const r1a = once(p1, 'result'); const r1b = once(p2, 'result');
  await ack(p1, 'player:answer', { index: 0, submission: { choice: 1 } });
  await wait(300);
  await ack(p2, 'player:answer', { index: 0, submission: { choice: 1 } });
  const rv1 = await reveal1; const res1a = await r1a; const res1b = await r1b;
  check(rv1.stats.counts[1] === 2 && rv1.correctIndexes[0] === 1, 'révélation automatique quand tout le monde a répondu, avec l\'histogramme');
  check(res1a.points === 100 && res1b.points === 100 && res1a.rank === 1 && res1b.rank === 1, 'points fixes : 100 chacun, ex aequo au 1er rang');
  check((await ack(p1, 'player:answer', { index: 0, submission: { choice: 1 } })).error, 'pas de réponse après la révélation');

  // Q2 vrai/faux : Bob se trompe. Reconnexion d'Alice au milieu.
  let qa = once(p1, 'question'); let qb = once(p2, 'question');
  await ack(host, 'host:next', {});
  await qa; await qb;
  p1.close();
  const p1b = await connect();
  const again = once(p1b, 'question');
  const rj = await ack(p1b, 'player:join', { pin: g.pin, token: j1.token });
  check(rj.ok && rj.nickname === 'Alice' && (await again).index === 1, 'reconnexion avec le jeton : la question en cours est renvoyée');
  let rv = once(host, 'reveal');
  await ack(p1b, 'player:answer', { submission: { choice: 0 } });
  await ack(p2, 'player:answer', { submission: { choice: 1 } });
  const rv2 = await rv;
  check(rv2.leaderboard[0].nickname === 'Alice' && rv2.leaderboard[0].gain === 100, 'classement mis à jour avec les gains de la question');

  // Q3 nuage de mots (non noté)
  qa = once(p1b, 'question'); qb = once(p2, 'question');
  await ack(host, 'host:next', {});
  await qa; await qb;
  rv = once(host, 'reveal');
  await ack(p1b, 'player:answer', { submission: { text: 'Génial' } });
  await ack(p2, 'player:answer', { submission: { text: 'génial' } });
  const rv3 = await rv;
  check(rv3.graded === false && rv3.stats.words[0].count === 2, 'nuage de mots : réponses regroupées sans tenir compte des accents/majuscules');

  // Q4 texte libre puis fin anticipée
  qa = once(p1b, 'question'); qb = once(p2, 'question');
  await ack(host, 'host:next', {});
  await qa; await qb;
  rv = once(host, 'reveal');
  await ack(p1b, 'player:answer', { submission: { text: ' h2o ' } });
  await ack(p2, 'player:answer', { submission: { text: 'eau' } });
  const rv4 = await rv;
  check(rv4.stats.words.find((w) => w.correct).count === 1, 'texte libre : réponses données, la bonne est repérée');
  const endP = once(p1b, 'end'); const endH = once(host, 'end');
  await ack(host, 'host:end', {});
  const endA = await endP; await endH;
  check(endA.you.rank === 1 && endA.you.score === 300 && endA.recap.length === 8, 'fin de partie : rang, score et récapitulatif');
  const results = (await prof.get(`/api/quiz/games/${g.id}/results`)).body;
  check(results.game.status === 'ended' && results.players.length === 2 && results.questions[1].success_rate === 50, 'résultats détaillés enregistrés (réussite par question)');
  const exportCsv = await prof.get(`/api/quiz/games/${g.id}/export.csv`, undefined, { raw: true });
  check(exportCsv.body.includes('Alice') && exportCsv.body.includes('Q1_resultat'), 'export CSV des résultats');
  check((await prof2.get(`/api/quiz/games/${g.id}/results`)).status === 404, 'résultats invisibles pour un autre prof');
  [host, p1b, p2].forEach((s) => s.close());

  // =================================================================
  console.log('▶ Devoir maison (rythme autonome, correction à la fin)');
  check((await prof.post('/api/quiz/games', { quiz_id: quiz.id, mode: 'homework', deadline: new Date(Date.now() - 60000).toISOString() })).status === 400, 'date limite passée refusée');
  const hw = (await prof.post('/api/quiz/games', { quiz_id: quiz.id, mode: 'homework', reveal_mode: 'at_end', show_recap: 'scores_only', deadline: new Date(Date.now() + 86400000).toISOString() })).body;
  check(hw.pacing === 'self', 'un devoir est toujours en rythme autonome');
  const hh = await connect(prof.cookie);
  await ack(hh, 'host:join', { pin: hw.pin });
  const s1 = await connect();
  await ack(s1, 'player:join', { pin: hw.pin, nickname: 'Chloé' });
  const firstQ = once(s1, 'question');
  const progress = once(hh, 'progress');
  await ack(hh, 'host:start', {});
  await firstQ; await progress;
  const fb = await ack(s1, 'player:submit', { index: 0, submission: { choice: 1 } });
  check(fb.ok && fb.deferred && fb.isCorrect === undefined, 'correction différée : pas de résultat pendant le devoir');
  for (let i = 1; i < 8; i++) {
    const nq = once(s1, 'question');
    await ack(s1, 'player:next', {});
    const q = await nq;
    await ack(s1, 'player:submit', { index: q.index, submission: {} });
  }
  const fin = once(s1, 'finished');
  await ack(s1, 'player:next', {});
  const finished = await fin;
  check(finished.score > 0 && finished.recap === null, 'devoir terminé : score sans corrigé (réglage « score seulement »)');
  const prog = (await prof.get(`/api/quiz/games/${hw.id}/results`)).body.players[0];
  check(prog.finished && prog.current_index === 8, 'progression enregistrée pour le tableau de bord');
  const late = await connect();
  check((await ack(late, 'player:join', { pin: hw.pin, nickname: 'Retard' })).ok, 'on peut rejoindre un devoir déjà ouvert');
  await ack(hh, 'host:end', {});
  [hh, s1, late].forEach((s) => s.close());

  // =================================================================
  console.log('▶ Quiz relié à une classe');
  const cls = (await prof.post('/api/seance/classes', { name: `Classe ${uniq()}` })).body;
  const emptyCls = (await prof.post('/api/seance/classes', { name: `Vide ${uniq()}` })).body;
  await prof.post('/api/seance/students/import', { classId: cls.id, csvText: 'Nom;Prénom\nDupont;Alice\nMartin;Bob\nBernard;Chloé' });
  const other = (await prof.post('/api/seance/classes', { name: `Autre ${uniq()}` })).body;
  await prof.post('/api/seance/students/import', { classId: other.id, csvText: 'Nom;Prénom\nIntrus;Ivan' });
  check((await prof.post('/api/quiz/games', { quiz_id: quiz.id, class_id: emptyCls.id })).status === 400, 'une classe sans élève est refusée');
  const cg = (await prof.post('/api/quiz/games', { quiz_id: quiz.id, mode: 'live', pacing: 'host', class_id: cls.id })).body;
  check(cg.class_id === cls.id, 'partie lancée pour une classe');
  const pinInfo = (await client().get(`/api/quiz/games/pin/${cg.pin}`)).body;
  check(pinInfo.students.length === 3 && pinInfo.students.every((x) => x.status === 'free') && pinInfo.class_name === cls.name, 'le PIN renvoie la liste des élèves de la classe');
  const alice = pinInfo.students.find((x) => x.name === 'Alice Dupont');
  const bob = pinInfo.students.find((x) => x.name === 'Bob Martin');
  const chloe = pinInfo.students.find((x) => x.name === 'Chloé Bernard');
  const ivanId = (await prof.get(`/api/seance/students?classId=${other.id}`)).body[0].id;

  const ch1 = await connect();
  check((await ack(ch1, 'player:join', { pin: cg.pin, nickname: 'Pseudo libre' })).error, 'pas de pseudo libre dans une partie de classe');
  check((await ack(ch1, 'player:join', { pin: cg.pin, studentId: ivanId })).error, 'un élève d\'une autre classe est refusé');
  const ja = await ack(ch1, 'player:join', { pin: cg.pin, studentId: alice.id });
  check(ja.ok && ja.nickname === 'Alice Dupont', 'Alice rejoint en choisissant son nom');
  check((await client().get(`/api/quiz/games/pin/${cg.pin}`)).body.students.find((x) => x.id === alice.id).status === 'connected', 'son nom apparaît comme connecté');
  const thief = await connect();
  check((await ack(thief, 'player:join', { pin: cg.pin, studentId: alice.id })).error, 'impossible de prendre le nom d\'Alice pendant qu\'elle est connectée');
  ch1.close();
  await wait(300);
  const backA = await ack(thief, 'player:join', { pin: cg.pin, studentId: alice.id });
  check(backA.ok && backA.playerId === ja.playerId && backA.token !== ja.token, 'Alice déconnectée peut reprendre sa place (nouveau jeton)');
  const aliceSock = thief;
  const bobSock = await connect();
  await ack(bobSock, 'player:join', { pin: cg.pin, studentId: bob.id });
  const hostC = await connect(prof.cookie);
  const chj = await ack(hostC, 'host:join', { pin: cg.pin });
  check(chj.game.className === cls.name && chj.game.classSize === 3, 'la projection connaît la classe et son effectif');
  const qA = once(aliceSock, 'question'); const qB = once(bobSock, 'question');
  await ack(hostC, 'host:start', {});
  await qA; await qB;
  const started = (await client().get(`/api/quiz/games/pin/${cg.pin}`)).body;
  check(started.started && started.students.length === 2 && !started.students.some((x) => x.id === chloe.id), 'partie commencée : seuls les élèves déjà inscrits peuvent reprendre leur place');
  const late2 = await connect();
  check((await ack(late2, 'player:join', { pin: cg.pin, studentId: chloe.id })).error, 'Chloé ne peut plus entrer une fois la partie commencée');
  const rvc = once(hostC, 'reveal');
  await ack(aliceSock, 'player:answer', { submission: { choice: 1 } });
  await ack(bobSock, 'player:answer', { submission: { choice: 0 } });
  await rvc;
  await ack(hostC, 'host:end', {});
  [hostC, aliceSock, bobSock, late2].forEach((x) => x.close());
  const cres = (await prof.get(`/api/quiz/games/${cg.id}/results`)).body;
  check(cres.game.class_name === cls.name && cres.absent.length === 1 && cres.absent[0].name === 'Chloé Bernard', 'résultats : Chloé est signalée absente');
  const ccsv = await prof.get(`/api/quiz/games/${cg.id}/export.csv`, undefined, { raw: true });
  check(ccsv.body.includes('absent;Chloé Bernard'), 'export CSV : ligne « absent » pour Chloé');

  // Un devoir pour la même classe, puis le suivi.
  const hwc = (await prof.post('/api/quiz/games', { quiz_id: quiz.id, mode: 'homework', class_id: cls.id })).body;
  const hhc = await connect(prof.cookie);
  await ack(hhc, 'host:join', { pin: hwc.pin });
  await ack(hhc, 'host:start', {});
  const cs = await connect();
  const firstQc = once(cs, 'question');
  await ack(cs, 'player:join', { pin: hwc.pin, studentId: chloe.id });
  await firstQc;
  await ack(cs, 'player:submit', { index: 0, submission: { choice: 1 } });
  [hhc, cs].forEach((x) => x.close());
  const list = (await prof.get('/api/quiz/classes')).body.find((c) => c.id === cls.id);
  check(list && list.student_count === 3 && list.game_count === 2, 'liste des classes : élèves et quiz joués');
  const rep = (await prof.get(`/api/quiz/classes/${cls.id}/report`)).body;
  const ra = rep.students.find((x) => x.name === 'Alice Dupont');
  const rc = rep.students.find((x) => x.name === 'Chloé Bernard');
  check(rep.games.length === 2 && rep.games[0].participants === 2 && rep.games[1].participants === 1, 'suivi : deux quiz, participation par quiz');
  check(ra.played === 1 && ra.results[0].rank === 1 && ra.results[0].success > 0 && ra.results[1] === null, 'suivi : Alice a joué le 1er quiz, pas le devoir');
  check(rc.results[0] === null && rc.results[1] && rc.results[1].finished === false && rc.results[1].progress === '1/8', 'suivi : Chloé absente au 1er, devoir en cours (1/8)');
  const repCsv = await prof.get(`/api/quiz/classes/${cls.id}/report.csv`, undefined, { raw: true });
  check(repCsv.body.includes('Bernard;Chloé') && repCsv.body.includes('absent'), 'export CSV du suivi de classe');
  const rep2 = (await prof2.get(`/api/quiz/classes/${cls.id}/report`)).body;
  check(rep2.games.length === 0 && rep2.students.length === 3, 'un autre prof voit la classe mais pas les quiz de son collègue');
  check((await joueur.get(`/api/quiz/classes/${cls.id}/report`)).status === 403, 'le suivi de classe est réservé aux profs');

  // =================================================================
  console.log('▶ Arcade : thèmes et questionnaires');
  const tName = `Géo ${uniq()}`;
  const theme = await joueur.post('/api/arcade/themes', { name: tName, icon: '🌍', color: '#12B886' });
  check(theme.status === 201, 'un joueur crée un thème');
  check((await joueur.post('/api/arcade/themes', { name: tName.toUpperCase() })).status === 409, 'thème en double refusé');
  check((await joueur.post('/api/arcade/questionnaires', { theme_id: theme.body.id, title: 'x', questions: [{ type: 'nuage_mots', q: 'Un mot' }] })).status === 400, 'questions non notées refusées dans l\'arcade');
  const communityQs = [
    { type: 'qcm', q: 'Capitale de l\'Espagne ?', choices: ['Madrid', 'Séville'], correct: [0], time: 20 },
    { type: 'vrai_faux', q: 'Le Nil est en Afrique.', correct: true, time: 15 },
    { type: 'texte_libre', q: 'Capitale de l\'Italie ?', answers: ['Rome'], time: 20 },
    { type: 'qcm', q: 'Plus grand océan ?', choices: ['Atlantique', 'Pacifique', 'Indien'], correct: [1], time: 20 },
    { type: 'vrai_faux', q: 'Lyon est la capitale de la France.', correct: false, time: 15 },
    { type: 'curseur', q: 'Nombre de continents ?', min: 1, max: 10, step: 1, correct: 7, tolerance: 0, time: 20 },
  ];
  const qn = await joueur.post('/api/arcade/questionnaires', { theme_id: theme.body.id, title: 'Capitales', questions: communityQs });
  check(qn.status === 201 && qn.body.status === 'pending', 'questionnaire communautaire envoyé en validation');
  check((await joueur.get(`/api/arcade/themes/${theme.body.id}`)).body.question_count === 0, 'en attente : ses questions ne sont pas encore jouables');
  check((await admin.post(`/api/arcade/questionnaires/${qn.body.id}/review`, { decision: 'approve' })).body.status === 'approved', 'l\'admin le valide');
  const td = (await joueur.get(`/api/arcade/themes/${theme.body.id}`)).body;
  check(td.question_count === 6 && td.experts.some((e) => e.username === jName && e.tagged_by === 'auto'), 'l\'auteur devient expert du thème');
  const player2 = client();
  const p2u = `Rival_${uniq()}`;
  await player2.post('/api/auth/register', { username: p2u, password: 'motdepasse1' });
  check((await player2.get(`/api/arcade/questionnaires/${qn.body.id}`)).status === 403, 'les réponses d\'un questionnaire restent privées');
  check((await player2.patch(`/api/arcade/questionnaires/${qn.body.id}/official`, { is_official: true })).status === 403, 'un joueur ne peut pas officialiser');
  check((await prof.patch(`/api/arcade/questionnaires/${qn.body.id}/official`, { is_official: true })).body.is_official === true, 'un prof officialise un questionnaire');
  check((await prof.post(`/api/arcade/themes/${theme.body.id}/experts`, { username: p2u })).status === 201, 'un prof désigne un expert');

  // =================================================================
  console.log('▶ Arcade : défis, points en ligne, classements');
  const answerFor = (q) => {
    const src = communityQs.find((c) => c.q === q.question);
    if (src.type === 'qcm') return { choice: src.correct[0] };
    if (src.type === 'vrai_faux') return { choice: src.correct ? 0 : 1 };
    if (src.type === 'texte_libre') return { text: src.answers[0] };
    return { value: src.correct };
  };
  check((await client().post('/api/arcade/challenges', { theme_id: theme.body.id })).status === 401, 'un défi demande un compte');
  const ch = await player2.post('/api/arcade/challenges', { theme_id: theme.body.id, count: 5 });
  check(ch.status === 201 && ch.body.total === 5 && ch.body.new_available === 6 && ch.body.correct === undefined, 'défi de 5 questions, jamais vues, sans les réponses');
  const again1 = (await player2.get(`/api/arcade/challenges/${ch.body.attempt_id}/question`)).body;
  check(again1.question === ch.body.question && again1.remainingMs <= ch.body.remainingMs, 'recharger la page ne relance pas le chrono');
  let q = ch.body; let total = 0; let firstAns;
  for (let i = 0; i < 5; i++) {
    const a = (await player2.post(`/api/arcade/challenges/${ch.body.attempt_id}/answer`, { submission: answerFor(q) })).body;
    if (i === 0) firstAns = a;
    total += a.points;
    if (!a.completed) q = (await player2.get(`/api/arcade/challenges/${ch.body.attempt_id}/question`)).body;
    else check(i === 4, 'le défi se termine à la 5e réponse');
  }
  check(firstAns.isCorrect && firstAns.wasNew && firstAns.points > 100, 'bonne réponse rapide sur une question nouvelle : points pleins');
  const result = (await player2.get(`/api/arcade/challenges/${ch.body.attempt_id}/result`)).body;
  check(result.status === 'completed' && result.score === total && result.correct_count === 5 && result.theme_rank === 1 && result.personal_best, 'résultat : score, 5/5, 1er du thème, record perso');
  check(result.level.level >= 1 && result.coverage === 83, 'niveau et couverture du thème (5/6 questions vues)');
  check((await player2.post(`/api/arcade/challenges/${ch.body.attempt_id}/answer`, { submission: {} })).status === 409, 'impossible de répondre à un défi terminé');

  const ch2 = (await player2.post('/api/arcade/challenges', { theme_id: theme.body.id, count: 5 })).body;
  check(ch2.new_available === 1, 'le défi suivant pioche d\'abord la seule question jamais vue');
  const a1 = (await player2.post(`/api/arcade/challenges/${ch2.attempt_id}/answer`, { submission: answerFor(ch2) })).body;
  check(a1.wasNew === true, 'la question jamais vue arrive en premier');
  const q2 = (await player2.get(`/api/arcade/challenges/${ch2.attempt_id}/question`)).body;
  const a2 = (await player2.post(`/api/arcade/challenges/${ch2.attempt_id}/answer`, { submission: answerFor(q2) })).body;
  check(a2.wasNew === false && a2.points > 0 && a2.points <= 100, 'question déjà vue : points divisés par deux');

  const lb = (await joueur.get(`/api/arcade/themes/${theme.body.id}/leaderboard?period=week`)).body;
  check(lb.top[0].username === p2u && lb.top[0].rank === 1, 'classement de la semaine du thème');
  const fast = (await joueur.get(`/api/arcade/themes/${theme.body.id}/leaderboard?period=fast`)).body;
  check(fast.top.length === 1 && fast.top[0].duration_ms >= 0, 'fast run : seul le défi sans faute compte');
  const global = (await client().get('/api/arcade/leaderboard?period=all')).body;
  check(global.some((r) => r.username === p2u && r.xp >= total), 'classement général par XP');
  const prof2Profile = (await client().get(`/api/arcade/profile/${encodeURIComponent(p2u.toLowerCase())}`)).body;
  check(prof2Profile.attempts === 1 && prof2Profile.themes[0].seen === 6 && prof2Profile.experts.length === 1 && prof2Profile.streak === 1, 'profil public : défis, thèmes explorés, expertise, série');
  const feed = (await client().get('/api/arcade/feed')).body;
  check(feed.some((f) => f.kind === 'challenge' && f.username === p2u) && feed.some((f) => f.kind === 'questionnaire'), 'fil d\'activité de la communauté');
  const meStats = (await player2.get('/api/arcade/me')).body;
  check(meStats.xp === total && meStats.weekXp === total, 'statistiques personnelles (XP totale et de la semaine)');

  // Modification d'un questionnaire : les questions gardent leur identité (déjà vues conservées).
  const edit = await joueur.put(`/api/arcade/questionnaires/${qn.body.id}`, { title: 'Capitales du monde', questions: communityQs.slice(0, 5) });
  check(edit.status === 200 && edit.body.status === 'pending', 'l\'auteur modifie son questionnaire (retour en validation)');
  await admin.post(`/api/arcade/questionnaires/${qn.body.id}/review`, { decision: 'approve' });
  const prof2After = (await client().get(`/api/arcade/profile/${encodeURIComponent(p2u)}`)).body;
  check(prof2After.themes[0].seen === 5 && prof2After.themes[0].total === 5, 'questions déjà vues conservées après modification');
  check((await player2.delete(`/api/arcade/questionnaires/${qn.body.id}`)).status === 403, 'un autre joueur ne peut pas supprimer le questionnaire');
  check((await joueur.delete(`/api/arcade/themes/${theme.body.id}`)).status === 403, 'un joueur ne supprime pas un thème');
  check((await prof.delete(`/api/arcade/themes/${theme.body.id}`)).status === 200, 'un prof supprime un thème');

  console.log(failures ? `\n❌ ${failures} échec(s)` : '\n✅ Quorio : tout est bon');
  process.exit(failures ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
