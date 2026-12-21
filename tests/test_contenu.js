// Quorio · thèmes et contenu : identité visuelle (catégorie, motif), validation des questionnaires
// des joueurs (file de modération, refus motivé, retour en validation après modification),
// import JSON / CSV (découpage, types non notés ignorés) et export.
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
    try { data = JSON.parse(text); } catch { /* texte (CSV) */ }
    return { status: res.status, body: data, headers: res.headers };
  };
  ['get', 'post', 'put', 'patch'].forEach((m) => { c[m] = (p, b) => c.req(m.toUpperCase(), p, b); });
  return c;
}
const qcm = (i) => ({ type: 'qcm', q: `Contenu ${i} ?`, choices: ['A', 'B'], correct: [0], time: 15 });

async function main() {
  const admin = client();
  await admin.post('/api/auth/login', { login: 'admin', password: ADMIN_PASSWORD });
  const J = client();
  const jName = `Contrib_${uniq()}`;
  await J.post('/api/auth/register', { username: jName, password: 'motdepasse1' });

  console.log('▶ Identité visuelle des thèmes');
  const meta = (await J.get('/api/arcade/meta')).body;
  check(meta.categories.length >= 8 && meta.patterns.includes('emoji') && meta.pending_reviews === null, 'catégories et motifs proposés (compteur de modération réservé aux profs)');
  const t = (await J.post('/api/arcade/themes', { name: `Planètes ${uniq()}`, icon: '🚀', color: '#2B8CFF', category: 'sciences', pattern: 'emoji' })).body;
  check(t.category === 'sciences' && t.pattern === 'emoji', 'thème créé avec catégorie et motif');
  const bad = (await J.post('/api/arcade/themes', { name: `Autre ${uniq()}`, category: 'nimporte', pattern: 'zebre' })).body;
  check(bad.category === 'divers' && bad.pattern === 'dots', 'catégorie ou motif inconnus : valeurs par défaut');
  const upd = (await J.put(`/api/arcade/themes/${t.id}`, { pattern: 'waves', category: 'nature' })).body;
  check(upd.pattern === 'waves' && upd.category === 'nature' && upd.name === t.name, 'le créateur change le motif et la catégorie');
  const listed = (await J.get('/api/arcade/themes')).body.find((x) => x.id === t.id);
  check(listed && listed.category === 'nature' && listed.pattern === 'waves', 'catégorie et motif dans la liste des thèmes');

  console.log('▶ Validation des contributions');
  const qn = (await J.post('/api/arcade/questionnaires', { theme_id: t.id, title: 'Système solaire', questions: [qcm(1), qcm(2), qcm(3)] })).body;
  check(qn.status === 'pending', 'questionnaire d\'un joueur : en attente');
  const other = client();
  await other.post('/api/auth/register', { username: `Curieux_${uniq()}`, password: 'motdepasse1' });
  const seenByOther = (await other.get(`/api/arcade/themes/${t.id}`)).body;
  check(seenByOther.question_count === 0 && !seenByOther.questionnaires.length, 'invisible et injouable pour les autres joueurs');
  const seenByAuthor = (await J.get(`/api/arcade/themes/${t.id}`)).body;
  check(seenByAuthor.questionnaires[0].status === 'pending', 'l\'auteur voit son questionnaire « en attente »');
  check((await other.post('/api/arcade/challenges', { theme_id: t.id })).status === 400, 'pas de défi possible sur des questions non validées');
  check((await J.get('/api/arcade/moderation')).status === 403, 'la file de modération est réservée aux profs');
  check((await admin.patch(`/api/arcade/questionnaires/${qn.id}/official`, { is_official: true })).status === 409, 'on n\'officialise pas un questionnaire non validé');
  const metaStaff = (await admin.get('/api/arcade/meta')).body;
  check(metaStaff.pending_reviews >= 1, `compteur de modération pour les profs (${metaStaff.pending_reviews})`);
  const mod = (await admin.get('/api/arcade/moderation')).body;
  const item = mod.pending.find((x) => x.id === qn.id);
  check(item && item.author === jName && item.questions.length === 3 && item.questions[0].answer === 'A', 'la file montre l\'auteur, les questions et les bonnes réponses');

  check((await admin.post(`/api/arcade/questionnaires/${qn.id}/review`, { decision: 'reject' })).status === 400, 'un refus doit être motivé');
  check((await admin.post(`/api/arcade/questionnaires/${qn.id}/review`, { decision: 'reject', note: 'La question 2 est ambiguë.' })).body.status === 'rejected', 'refus motivé');
  const mine = (await J.get('/api/arcade/questionnaires/mine')).body.find((x) => x.id === qn.id);
  check(mine.status === 'rejected' && mine.review_note === 'La question 2 est ambiguë.', 'l\'auteur voit le refus et sa raison');
  const edit = (await J.put(`/api/arcade/questionnaires/${qn.id}`, { title: 'Système solaire', questions: [qcm(1), qcm(4), qcm(3)] })).body;
  check(edit.status === 'pending', 'après correction, le questionnaire repart en validation');
  check((await admin.post(`/api/arcade/questionnaires/${qn.id}/review`, { decision: 'approve' })).body.status === 'approved', 'le prof le valide');
  const after = (await other.get(`/api/arcade/themes/${t.id}`)).body;
  check(after.question_count === 3 && after.experts.some((e) => e.username === jName), 'validé : jouable, et l\'auteur devient expert');
  check((await other.post('/api/arcade/challenges', { theme_id: t.id, count: 3 })).status === 201, 'défi possible sur les questions validées');
  check((await J.put(`/api/arcade/questionnaires/${qn.id}`, { title: 'Système solaire', questions: [qcm(1), qcm(4), qcm(5)] })).body.status === 'pending',
    'un questionnaire validé modifié par son auteur repart en validation');
  check((await other.get(`/api/arcade/themes/${t.id}`)).body.question_count === 0, 'pendant ce temps, ses questions sortent du jeu');
  const recent = (await admin.get('/api/arcade/moderation')).body.recent;
  check(recent.some((r) => r.id === qn.id && r.reviewer === 'admin'), 'historique des décisions récentes');

  const profQ = (await admin.post('/api/arcade/questionnaires', { theme_id: t.id, title: 'Officiel', questions: [qcm(6), qcm(7), qcm(8)] })).body;
  check(profQ.status === 'approved', 'questionnaire d\'un prof ou de l\'admin : validé d\'office');

  console.log('▶ Import et export');
  const big = { title: 'Gros fichier', questions: [...Array.from({ length: 60 }, (_, i) => qcm(100 + i)), { type: 'nuage_mots', q: 'Un mot ?' }] };
  const imp = (await J.post(`/api/arcade/themes/${t.id}/import`, { format: 'json', content: JSON.stringify(big) })).body;
  check(imp.question_count === 60 && imp.skipped === 1 && imp.questionnaires.length === 2, 'JSON de 60 questions : découpé en 2 questionnaires, type non noté ignoré');
  check(imp.questionnaires[0].title === 'Gros fichier (1/2)' && imp.status === 'pending', 'titres numérotés, import d\'un joueur en validation');
  const csv = 'question;type;temps_limite;option1;correcte1;option2;correcte2\nQuelle planète est rouge ?;qcm;20;Mars;1;Vénus;0\nLa Lune est une planète.;vrai_faux;10;Vrai;0;Faux;1\n';
  const impCsv = await admin.post(`/api/arcade/themes/${t.id}/import`, { format: 'csv', content: csv, title: 'Import CSV' });
  check(impCsv.status === 201 && impCsv.body.question_count === 2 && impCsv.body.status === 'approved', 'CSV importé par un prof : validé d\'office');
  check((await J.post(`/api/arcade/themes/${t.id}/import`, { format: 'json', content: '{pas du json' })).status === 400, 'fichier invalide refusé');
  check((await J.post(`/api/arcade/themes/${t.id}/import`, { format: 'json', content: JSON.stringify([{ type: 'qcm', q: 'Sans choix' }]) })).body.error.includes('question 1'),
    'erreur indiquant la question fautive');
  const exJson = await admin.get(`/api/arcade/questionnaires/${impCsv.body.questionnaires[0].id}/export`);
  check(exJson.body.title === 'Import CSV' && exJson.body.questions.length === 2 && exJson.body.questions[0].q === 'Quelle planète est rouge ?', 'export JSON');
  const exCsv = await admin.get(`/api/arcade/questionnaires/${impCsv.body.questionnaires[0].id}/export?format=csv`);
  check(/text\/csv/.test(exCsv.headers.get('content-type')) && exCsv.body.includes('Quelle planète est rouge ?'), 'export CSV');
  const reimport = await admin.post(`/api/arcade/themes/${t.id}/import`, { format: 'json', content: JSON.stringify(exJson.body) });
  check(reimport.status === 201 && reimport.body.question_count === 2, 'un export se réimporte tel quel');
  check((await other.get(`/api/arcade/questionnaires/${impCsv.body.questionnaires[0].id}/export`)).status === 403, 'export réservé à l\'auteur et aux profs');

  console.log(failures ? `\n❌ ${failures} échec(s)` : '\n✅ Thèmes et contenu : tout est OK');
  process.exit(failures ? 1 : 0);
}
main().catch((e) => { console.error('❌', e); process.exit(1); });
