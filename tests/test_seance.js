// Tests de bout en bout du module "Séance de cours" (ex-Chronopeda) :
// REST enseignant, temps réel, et surtout les contrôles d'accès corrigés lors de l'intégration.
const { io } = require('socket.io-client');
const { URL } = require('./helpers');

const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'changeme123';
let failures = 0;
function check(cond, label) {
  if (cond) console.log(`  ✅ ${label}`);
  else { failures++; console.log(`  ❌ ${label}`); }
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
function once(socket, event, timeout = 3000) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`timeout ${event}`)), timeout);
    socket.once(event, (d) => { clearTimeout(t); resolve(d); });
  });
}
const emitAck = (socket, event, payload) => new Promise((r) => socket.emit(event, payload, r));
function connect(cookie) {
  const s = io(URL + '/seance', { transports: ['websocket'], forceNew: true, extraHeaders: cookie ? { Cookie: cookie } : {} });
  return new Promise((r) => s.on('connect', () => r(s)));
}

async function main() {
  console.log('▶ Séance : comptes & REST');
  const login = await fetch(URL + '/api/seance/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: ADMIN_PASSWORD }),
  });
  check(login.ok, 'connexion du compte admin');
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const api = async (path, opts = {}) => {
    const res = await fetch(URL + '/api/seance' + path, { ...opts, headers: { 'Content-Type': 'application/json', Cookie: cookie } });
    const ct = res.headers.get('content-type') || '';
    return { status: res.status, body: ct.includes('json') ? await res.json() : await res.text() };
  };

  const anonLive = await fetch(URL + '/api/seance/sessions/live');
  check(anonLive.status === 401, 'liste des séances ouvertes refusée sans connexion');

  const cls = await api('/classes', { method: 'POST', body: JSON.stringify({ name: `BTS-${Date.now()}` }) });
  const imp = await api('/students/import', { method: 'POST', body: JSON.stringify({ classId: cls.body.id, csvText: 'Nom;Prénom\nDupont;Alice\nMartin;Bob' }) });
  check(imp.body.imported === 2, 'import CSV de 2 élèves');
  const tp = await api('/tps', { method: 'POST', body: JSON.stringify({ title: 'TP VLAN', instruction: 'Configurer', checklist: [{ label: 'Câbler' }, { label: 'Configurer' }] }) });
  const sess = await api('/sessions', { method: 'POST', body: JSON.stringify({ tpId: tp.body.id, classId: cls.body.id, durationSeconds: 600 }) });
  check(sess.body.code && sess.body.code.length === 6, 'séance créée avec un code à 6 caractères');
  const sessionId = sess.body.id;
  const taskIds = sess.body.checklist.map((t) => t.id);

  const join = await (await fetch(URL + `/api/seance/join/${sess.body.code}`)).json();
  check(join.students.length === 2, 'page élève : liste des élèves de la classe');
  const alice = join.students.find((s) => s.first_name === 'Alice');

  console.log('▶ Séance : contrôle d\'accès temps réel');
  const anon = await connect();
  const denied = await emitAck(anon, 'timer:start', { sessionId });
  check(denied && denied.error === 'auth_required', 'un socket non connecté ne peut pas démarrer le minuteur');
  const deniedWatch = await emitAck(anon, 'teacher:watch', { sessionId });
  check(deniedWatch && deniedWatch.error === 'auth_required', 'un socket non connecté ne reçoit pas la liste nominative');
  check((await api(`/sessions/${sessionId}`)).body.status === 'idle', 'le minuteur est resté à l\'arrêt');

  const teacher = await connect(cookie);
  const rosterP = once(teacher, 'roster:update');
  check((await emitAck(teacher, 'teacher:watch', { sessionId })).ok, 'l\'enseignant s\'abonne à sa séance');
  await rosterP;
  check((await emitAck(teacher, 'timer:start', { sessionId })).ok, 'l\'enseignant démarre le minuteur');
  check((await api(`/sessions/${sessionId}`)).body.status === 'running', 'minuteur en cours');

  console.log('▶ Séance : élèves');
  const sA = await connect();
  const regA = once(sA, 'student:registered');
  check((await emitAck(sA, 'student:join', { sessionId, studentId: alice.id })).ok, 'Alice rejoint la séance');
  const a = await regA;
  check(a.token && a.token.length >= 32, 'Alice reçoit un jeton privé de reconnexion');

  const sB = await connect();
  const regB = once(sB, 'student:registered');
  await emitAck(sB, 'student:join', { sessionId, displayName: '=cmd|<img src=x onerror=alert(1)>' });
  await regB;

  // Bob tente de cocher une tâche à la place d'Alice en forgeant l'identifiant.
  sB.emit('student:task-toggle', { sessionId, sessionStudentId: a.sessionStudentId, taskId: taskIds[0], done: true });
  await wait(200);
  let roster = (await new Promise((r) => { teacher.once('roster:update', r); teacher.emit('teacher:watch', { sessionId }); })).roster;
  const aliceRow = roster.find((r) => r.id === a.sessionStudentId);
  check(aliceRow.tasksDone === 0, 'un élève ne peut pas cocher les tâches d\'un autre élève');
  check(roster.some((r) => r.displayName.includes('(invité)')), 'les invités sont signalés comme tels');

  const dup = await connect();
  const dupRes = await emitAck(dup, 'student:join', { sessionId, studentId: alice.id });
  check(dupRes && dupRes.error, 'impossible de prendre le nom d\'Alice pendant qu\'elle est connectée');
  dup.close();

  sA.emit('student:task-toggle', { taskId: taskIds[0], done: true });
  await wait(200);
  sA.close();
  await wait(200);
  const sA2 = await connect();
  const regA2 = once(sA2, 'student:registered');
  check((await emitAck(sA2, 'student:resume', { sessionId, token: a.token })).ok, 'Alice se reconnecte avec son jeton');
  const a2 = await regA2;
  check(a2.taskStatus[taskIds[0]] === true, 'ses cases cochées sont restaurées après reconnexion');
  const badResume = await emitAck(anon, 'student:resume', { sessionId, token: 'faux' });
  check(badResume && badResume.error, 'un faux jeton est refusé');

  console.log('▶ Séance : projection');
  const display = await connect();
  const synP = once(display, 'synthesis:update');
  await emitAck(display, 'display:watch', { sessionId });
  const syn = await synP;
  check(syn.synthesis && !('roster' in syn), 'la projection ne reçoit pas la liste nominative complète');
  let anonP = once(display, 'synthesis:update');
  await emitAck(teacher, 'display:settings', { sessionId, displaySynthesis: true, anonymizeMode: 'anonymise' });
  await anonP;
  anonP = once(display, 'synthesis:update');
  sA2.emit('student:finished', { value: true });
  const synAnon = await anonP;
  check(synAnon.finishedNames.length === 1 && synAnon.finishedNames[0] === 'Élève 1', 'mode anonymisé appliqué côté serveur');
  let rosterLeak = false;
  sA2.on('roster:update', () => { rosterLeak = true; });
  sA2.emit('student:hand', { value: true });
  await wait(300);
  check(!rosterLeak, 'les élèves ne reçoivent pas la liste des autres élèves');

  console.log('▶ Séance : file des mains levées, tiers-temps, message');
  const rosterWhere = (pred) => new Promise((resolve, reject) => {
    const t = setTimeout(() => { teacher.off('roster:update', h); reject(new Error('timeout roster')); }, 3000);
    const h = (d) => { if (pred(d.roster)) { clearTimeout(t); teacher.off('roster:update', h); resolve(d.roster); } };
    teacher.on('roster:update', h);
  });
  await wait(50);
  let rp = rosterWhere((r) => r.filter((x) => x.handRaised).length === 2);
  sB.emit('student:hand', { value: true });
  roster = await rp;
  const queue = roster.filter((x) => x.handRaised).sort((x, y) => x.handRaisedAt - y.handRaisedAt);
  check(queue[0].displayName.includes('Alice') && queue[1].displayName.includes('invité'), 'file des mains levées dans l\'ordre d\'arrivée');
  const aliceQ = queue[0];
  check(Number.isFinite(aliceQ.handRaisedAt) && aliceQ.handSeenAt === null, 'heure de la main levée connue, pas encore vue');
  const deniedVisit = await emitAck(anon, 'hand:visit', { sessionId, studentId: aliceQ.id });
  check(deniedVisit && deniedVisit.error === 'auth_required', 'un socket non connecté ne peut pas gérer la file');
  let hs = once(sA2, 'student:hand-state');
  await emitAck(teacher, 'hand:visit', { sessionId, studentId: aliceQ.id });
  check((await hs).seen === true, '« Je passe voir » prévient l\'élève');
  rp = rosterWhere((r) => !r.find((x) => x.id === aliceQ.id).handRaised);
  hs = once(sA2, 'student:hand-state');
  await emitAck(teacher, 'hand:resolve', { sessionId, studentId: aliceQ.id });
  roster = await rp;
  const hsr = await hs;
  check(hsr.resolved && !hsr.handRaised, '« Résolu » baisse la main de l\'élève');
  check(roster.filter((x) => x.handRaised).length === 1, 'il reste un élève dans la file');
  sA2.emit('student:hand', { value: true });
  roster = await rosterWhere((r) => r.find((x) => x.id === aliceQ.id).handRaised);
  const re = roster.filter((x) => x.handRaised).sort((x, y) => x.handRaisedAt - y.handRaisedAt);
  check(re[1].id === aliceQ.id, 'une main relevée repasse en fin de file');

  const ex = once(sA2, 'student:extra');
  const stP = new Promise((r) => { const h = (st) => { if (st.extraMaxPct === 33) { teacher.off('state:update', h); r(st); } }; teacher.on('state:update', h); });
  await emitAck(teacher, 'student:extra', { sessionId, studentId: aliceQ.id, pct: 33 });
  check((await ex).extraPct === 33, 'tiers-temps envoyé au téléphone de l\'élève');
  const st = await stP;
  check(st.extraMaxPct === 33 && st.extraEndAt > st.endAt, 'la séance connaît la fin du tiers-temps');
  const sess2 = await api('/sessions', { method: 'POST', body: JSON.stringify({ tpId: tp.body.id, classId: cls.body.id, durationSeconds: 600 }) });
  const sA3 = await connect();
  const regA3 = once(sA3, 'student:registered');
  await emitAck(sA3, 'student:join', { sessionId: sess2.body.id, studentId: alice.id });
  check((await regA3).extraPct === 33, 'le tiers-temps est repris à la séance suivante');
  sA3.close();
  await api(`/sessions/${sess2.body.id}/close`, { method: 'POST' });

  const msgP = once(display, 'message');
  const msgS = once(sA2, 'message');
  await emitAck(teacher, 'message:send', { sessionId, text: 'Pensez à sauvegarder' });
  check((await msgP).text === 'Pensez à sauvegarder' && (await msgS).text === 'Pensez à sauvegarder', 'message envoyé à la projection et aux téléphones');
  const clr = new Promise((r) => { const h = (s2) => { if (!s2.message) { display.off('state:update', h); r(true); } }; display.on('state:update', h); });
  await emitAck(teacher, 'message:send', { sessionId, text: '' });
  check(await clr, 'le bandeau peut être retiré');
  const deniedMsg = await emitAck(anon, 'message:send', { sessionId, text: 'pirate' });
  check(deniedMsg && deniedMsg.error === 'auth_required', 'un socket non connecté ne peut pas envoyer de message');

  console.log('▶ Séance : export & compte unifié');
  const csv = await api(`/sessions/${sessionId}/export.csv`);
  check(csv.body.includes("'=cmd"), 'export CSV protégé contre l\'injection de formule');
  const hostSess = await (await fetch(URL + '/api/host/session', { headers: { Cookie: cookie } })).json();
  check(hostSess.authenticated === true, 'un compte enseignant est reconnu comme hôte de soirée');
  const hostSock = io(URL, { transports: ['websocket'], forceNew: true, extraHeaders: { Cookie: cookie } });
  await new Promise((r) => hostSock.on('connect', r));
  const created = await new Promise((r) => hostSock.emit('host:create', r));
  check(created && created.code && created.code.length === 4, 'un compte enseignant peut créer une soirée jeux');

  await api(`/sessions/${sessionId}/close`, { method: 'POST' });
  const closedJoin = await fetch(URL + `/api/seance/join/${sess.body.code}`);
  check(closedJoin.status === 404, 'une séance close ne peut plus être rejointe');

  [anon, teacher, sB, sA2, display, hostSock].forEach((s) => s.close());
  if (failures) { console.log(`\n❌ ${failures} vérification(s) en échec`); process.exit(1); }
  console.log('\n✅ Séance : tout est OK');
  process.exit(0);
}

main().catch((e) => { console.error('❌', e); process.exit(1); });
