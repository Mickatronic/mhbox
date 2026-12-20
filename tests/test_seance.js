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
