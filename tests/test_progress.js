// Quorio · progression : niveau par thème (titres), classement des niveaux d'un thème, succès
// (débloqués à la fin d'un défi, à la publication, à l'officialisation ; annoncés une fois).
const { URL } = require('./helpers');

const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'changeme123';
let failures = 0;
function check(cond, label) {
  if (cond) console.log(`  ✅ ${label}`);
  else { failures++; console.log(`  ❌ ${label}`); }
}
const uniq = () => Math.random().toString(36).slice(2, 7);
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
  ['get', 'post', 'patch'].forEach((m) => { c[m] = (p, b) => c.req(m.toUpperCase(), p, b); });
  return c;
}
const QS = Array.from({ length: 10 }, (_, i) => ({ type: 'qcm', q: `Progression ${i + 1} ?`, choices: ['Non', `Oui ${i}`], correct: [1], time: 10 }));
const keys = (list) => (list || []).map((a) => a.key);

async function playChallenge(c, themeId, count, good = true) {
  let q = (await c.post('/api/arcade/challenges', { theme_id: themeId, count })).body;
  const id = q.attempt_id;
  let last;
  for (let i = 0; i < q.total; i++) {
    const idx = q.choices.findIndex((x) => x.startsWith('Oui'));
    last = (await c.post(`/api/arcade/challenges/${id}/answer`, { submission: { choice: good ? idx : 1 - idx } })).body;
    if (!last.completed) q = (await c.get(`/api/arcade/challenges/${id}/question`)).body;
  }
  return { id, last };
}

// Les questionnaires des joueurs passent en validation : l'admin valide tout ce qui attend.
async function approveAll() {
  const admin = client();
  await admin.post('/api/auth/login', { login: 'admin', password: process.env.ADMIN_PASSWORD || 'changeme123' });
  const { pending } = (await admin.get('/api/arcade/moderation')).body;
  for (const q of pending) await admin.post(`/api/arcade/questionnaires/${q.id}/review`, { decision: 'approve' });
  return pending.length;
}

async function main() {
  console.log('▶ Succès à la publication');
  const P = client();
  const name = `Prog_${uniq()}`;
  await P.post('/api/auth/register', { username: name, password: 'motdepasse1' });
  const theme = (await P.post('/api/arcade/themes', { name: `Progression ${uniq()}`, icon: '🧪', color: '#9B5CFF' })).body;
  const pub = await P.post('/api/arcade/questionnaires', { theme_id: theme.id, title: 'Dix', questions: QS });
  check(pub.status === 201 && pub.body.status === 'pending' && !keys(pub.body.achievements).includes('author'), 'questionnaire de joueur : en attente, pas encore « Auteur »');
  await approveAll();
  const afterReview = (await P.get(`/api/arcade/profile/${name}`)).body;
  check(afterReview.achievements.find((a) => a.key === 'author').unlocked_at, 'validé par un prof : « Auteur » débloqué');

  console.log('▶ Défi parfait : niveau du thème et succès');
  const { id, last } = await playChallenge(P, theme.id, 10);
  const got = keys(last.achievements);
  check(['first_challenge', 'perfect', 'lightning', 'explorer'].every((k) => got.includes(k)), `fin de défi : ${got.join(', ')}`);
  check(!got.includes('author'), 'un succès déjà débloqué n\'est pas annoncé deux fois');
  const res = (await P.get(`/api/arcade/challenges/${id}/result`)).body;
  check(res.theme_level && res.theme_level.level >= 2 && res.theme_level.title, `niveau dans le thème : ${res.theme_level.level} (${res.theme_level.title})`);
  check(res.theme_level_up === true, 'montée de niveau du thème signalée');
  check(keys(res.achievements).includes('perfect') && !keys(res.achievements).includes('author'), 'la page de résultat liste les succès de ce défi');
  check(res.theme_level.next_title && res.theme_level.next_title.level > res.theme_level.level, 'prochain titre du thème indiqué');

  const th = (await P.get(`/api/arcade/themes/${theme.id}`)).body;
  check(th.mine.level.level === res.theme_level.level && th.mine.level.xp === res.score, 'page du thème : mon niveau dans le thème');

  console.log('▶ Classement des niveaux du thème');
  const Q = client();
  await Q.post('/api/auth/register', { username: `Prog_${uniq()}`, password: 'motdepasse1' });
  await playChallenge(Q, theme.id, 5, false);
  const lb = (await P.get(`/api/arcade/themes/${theme.id}/leaderboard?period=level`)).body;
  check(lb.top.length === 2 && lb.top[0].username === name && lb.top[0].rank === 1, 'le joueur qui a le plus d\'XP dans le thème est 1er');
  check(lb.top[0].title && lb.top[0].level >= 2 && lb.top[1].level === 1 && lb.top[1].title === 'Novice', 'niveau et titre de chacun');

  console.log('▶ Profil : grille des succès');
  const prof = (await Q.get(`/api/arcade/profile/${name}`)).body;
  check(prof.achievements.length >= 16, `${prof.achievements.length} succès au catalogue`);
  const reg = prof.achievements.find((a) => a.key === 'regular');
  check(reg && !reg.unlocked_at && reg.current === 1 && reg.target === 25, 'succès à débloquer avec progression (1 / 25)');
  check(prof.achievements.find((a) => a.key === 'perfect').unlocked_at, 'succès débloqué avec sa date');
  check(prof.themes[0].theme_level && prof.themes[0].theme_level.level >= 2, 'profil : niveau par thème joué');
  const meP = (await P.get('/api/arcade/me')).body;
  check(meP.achievements >= 5 && meP.achievements_total === prof.achievements.length, `accueil : ${meP.achievements}/${meP.achievements_total} succès`);

  console.log('▶ Officialisation');
  const admin = client();
  await admin.post('/api/auth/login', { login: 'admin', password: ADMIN_PASSWORD });
  const off = await admin.patch(`/api/arcade/questionnaires/${pub.body.id}/official`, { is_official: true });
  check(off.status === 200, 'un prof officialise le questionnaire');
  const prof2 = (await P.get(`/api/arcade/profile/${name}`)).body;
  check(prof2.achievements.find((a) => a.key === 'official').unlocked_at, 'l\'auteur débloque « Reconnu »');

  console.log(failures ? `\n❌ ${failures} échec(s)` : '\n✅ Progression Quorio : tout est OK');
  process.exit(failures ? 1 : 0);
}
main().catch((e) => { console.error('❌', e); process.exit(1); });
