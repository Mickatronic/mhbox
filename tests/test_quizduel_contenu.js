// Quiz Duel · contenu des paquets : chaque paquet a un nom et une icône, chaque question passe la
// validation du moteur (tous types), n'a pas de choix en double et une explication affichée
// à la correction. Test statique : il lit les fichiers sans passer par le serveur.
const fs = require('fs');
const path = require('path');
const scoring = require('../server/shared/scoring');

const DIR = path.join(__dirname, '..', 'server', 'content', 'quizduel');
let failures = 0;
function check(cond, label) {
  if (cond) console.log(`  ✅ ${label}`);
  else { failures++; console.log(`  ❌ ${label}`); }
}

const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.json'));
console.log(`▶ ${files.length} paquets Quiz Duel`);
check(files.length >= 30, 'au moins 30 paquets');

let total = 0;
let totalHard = 0;
for (const f of files) {
  const pack = JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8'));
  const qs = pack.questions || [];
  total += qs.length;
  totalHard += qs.filter((q) => q.niveau === 'difficile').length;
  const errors = [];
  if (!pack.name || /^\p{Extended_Pictographic}/u.test(pack.name)) errors.push('nom vide ou commençant par un emoji');
  if (!pack.icon || pack.icon.length > 8) errors.push('icône absente ou trop longue');
  if (qs.length < 10) errors.push(`seulement ${qs.length} questions`);
  const hard = qs.filter((q) => q.niveau === 'difficile').length;
  // Les gros thèmes ont au moins 40 questions difficiles ; les thèmes courts (ex. décennies), au moins la moitié.
  const minHard = Math.min(40, Math.ceil(qs.length / 2));
  if (hard < minHard) errors.push(`seulement ${hard} questions difficiles (${minHard} attendues)`);
  const seen = new Set();
  qs.forEach((q, i) => {
    const n = i + 1;
    if (!q.q || !q.q.trim()) errors.push(`Q${n} : énoncé vide`);
    let norm = null;
    try { norm = scoring.normalizeQuestion(q); } catch (e) { errors.push(`Q${n} : ${e.message}`); }
    if (norm && norm.type === 'qcm' && new Set(norm.choices.map((c) => String(c).trim().toLowerCase())).size !== norm.choices.length) errors.push(`Q${n} : choix en double`);
    if (q.niveau !== undefined && q.niveau !== 'difficile') errors.push(`Q${n} : niveau inconnu « ${q.niveau} »`);
    if (q.niveau === 'difficile' && norm && norm.niveau !== 'difficile') errors.push(`Q${n} : niveau perdu à la normalisation`);
    if (norm && !norm.explication) errors.push(`Q${n} : explication perdue à la normalisation`);
    if (!q.explication || !q.explication.trim()) errors.push(`Q${n} : pas d'explication`);
    else if (q.explication.length > 500) errors.push(`Q${n} : explication trop longue`);
    if (/\$[^$]+\$/.test(q.q)) errors.push(`Q${n} : formule LaTeX non rendue`);
    const key = q.q.trim().toLowerCase();
    if (seen.has(key)) errors.push(`Q${n} : énoncé en double`);
    seen.add(key);
  });
  check(!errors.length, `${pack.icon || '?'} ${pack.name} (${qs.length}, dont ${hard} difficiles)${errors.length ? ' : ' + errors.slice(0, 5).join(' · ') : ''}`);
}

console.log(`\n  ${total} questions au total, dont ${totalHard} difficiles`);
console.log(failures ? `\n❌ ${failures} échec(s)` : '\n✅ Contenu Quiz Duel : tout est OK');
process.exit(failures ? 1 : 0);
