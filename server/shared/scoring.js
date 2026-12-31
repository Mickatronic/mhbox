// Moteur de questions partagé (repris de quorio/server/scoring.js, adapté aux paquets JSON de MHBox).
// Utilisé par Quiz Duel aujourd'hui, et demain par Quiz Live, l'espace Quiz et le duel Quorio.
//
// Format d'une question dans un paquet (server/content/quizduel/*.json) :
//   QCM (type absent = format historique, rétro-compatible) :
//     { "q": "…", "choices": ["A", "B", "C", "D"], "correct": 2 }      (2 à 6 choix)
//     { "type": "qcm", "q": "…", "choices": [...], "correct": [0, 2] } (plusieurs bonnes réponses)
//   Vrai/Faux    : { "type": "vrai_faux", "q": "…", "correct": true }
//   Texte libre  : { "type": "texte_libre", "q": "…", "answers": ["Paris", "Lutèce"] }
//                  (insensible à la casse, aux accents et aux espaces superflus)
//   Curseur      : { "type": "curseur", "q": "…", "min": 0, "max": 100, "correct": 42,
//                    "tolerance": 2, "step": 1, "unit": "%" }       (tolerance/step/unit facultatifs)
//   Puzzle       : { "type": "puzzle", "q": "…", "items": ["1er", "2e", "3e"] }  (dans le bon ordre)
//   Association  : { "type": "association", "q": "…", "pairs": [{ "left": "France", "right": "Paris" }, …] }
//
// Types non notés (mode classe Quorio uniquement, refusés par défaut : ils n'ont pas de sens
// dans un duel ou un défi) — normalizeQuestion(raw, { ungraded: true }) :
//   Nuage de mots    : { "type": "nuage_mots", "q": "Un mot pour décrire…" }
//   Question ouverte : { "type": "question_ouverte", "q": "Explique…" }
const crypto = require('crypto');

const QUESTION_TYPES = ['qcm', 'vrai_faux', 'texte_libre', 'curseur', 'puzzle', 'association'];
const UNGRADED_TYPES = ['nuage_mots', 'question_ouverte'];
const ALL_TYPES = [...QUESTION_TYPES, ...UNGRADED_TYPES];
const TYPE_LABELS = {
  qcm: 'QCM', vrai_faux: 'Vrai / Faux', texte_libre: 'Réponse à écrire',
  curseur: 'Curseur', puzzle: 'Remettre dans l\'ordre', association: 'Associer les paires',
  nuage_mots: 'Nuage de mots', question_ouverte: 'Question ouverte',
};

const str = (v) => String(v === undefined || v === null ? '' : v).trim();

// Normalise un texte pour la comparaison (insensible à la casse, aux accents et aux espaces superflus).
function normalizeText(s) {
  return String(s || '').trim().toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ');
}

/**
 * Valide une question brute et renvoie sa forme canonique (avec `type` toujours présent).
 * Lève une Error en français si la question est inutilisable.
 */
// Explication facultative (« Le savais-tu ? ») affichée à la correction.
function normalizeQuestion(raw, opts) {
  const out = normalizeCore(raw, opts);
  const explication = str(raw.explication).slice(0, 500);
  if (explication) out.explication = explication;
  // Niveau : absent = question « normale » ; « difficile » pour les questions pointues.
  if (raw.niveau === 'difficile') out.niveau = 'difficile';
  return out;
}

function normalizeCore(raw, { ungraded = false } = {}) {
  if (!raw || typeof raw !== 'object') throw new Error('question invalide');
  const type = raw.type || 'qcm';
  const q = str(raw.q);
  if (!q) throw new Error('le texte de la question est requis');
  if (UNGRADED_TYPES.includes(type)) {
    if (!ungraded) throw new Error(`type de question non noté, impossible ici : ${TYPE_LABELS[type]}`);
    return { type, q };
  }
  if (!QUESTION_TYPES.includes(type)) throw new Error(`type de question inconnu : ${type}`);

  if (type === 'qcm') {
    const choices = (Array.isArray(raw.choices) ? raw.choices : []).map(str);
    if (choices.length < 2 || choices.length > 6) throw new Error('un QCM doit avoir entre 2 et 6 choix');
    if (choices.some((c) => !c)) throw new Error('chaque choix doit avoir un texte');
    const correct = [...new Set((Array.isArray(raw.correct) ? raw.correct : [raw.correct]).map(Number))]
      .filter((i) => Number.isInteger(i) && i >= 0 && i < choices.length).sort((a, b) => a - b);
    if (!correct.length) throw new Error('au moins une bonne réponse requise');
    return { type, q, choices, correct };
  }
  if (type === 'vrai_faux') {
    if (typeof raw.correct !== 'boolean') throw new Error('indique si l\'affirmation est vraie ou fausse');
    return { type, q, correct: raw.correct };
  }
  if (type === 'texte_libre') {
    const answers = [...new Set((Array.isArray(raw.answers) ? raw.answers : [raw.answers]).map(str).filter(Boolean))];
    if (!answers.length) throw new Error('au moins une réponse acceptée est requise');
    return { type, q, answers };
  }
  if (type === 'curseur') {
    const min = Number(raw.min), max = Number(raw.max), correct = Number(raw.correct);
    if (![min, max, correct].every(Number.isFinite)) throw new Error('min, max et valeur correcte sont requis');
    if (min >= max) throw new Error('le minimum doit être inférieur au maximum');
    if (correct < min || correct > max) throw new Error('la valeur correcte doit être entre min et max');
    const tolerance = Math.max(0, Number(raw.tolerance) || 0);
    const step = Number(raw.step) > 0 ? Number(raw.step) : 1;
    const out = { type, q, min, max, correct, tolerance, step };
    if (str(raw.unit)) out.unit = str(raw.unit);
    return out;
  }
  if (type === 'puzzle') {
    const items = (Array.isArray(raw.items) ? raw.items : []).map(str);
    if (items.length < 2 || items.length > 8) throw new Error('un puzzle doit avoir entre 2 et 8 éléments');
    if (items.some((i) => !i)) throw new Error('chaque élément doit avoir un texte');
    return { type, q, items };
  }
  // association
  const pairs = (Array.isArray(raw.pairs) ? raw.pairs : []).map((p) => ({ left: str(p && p.left), right: str(p && p.right) }));
  if (pairs.length < 2 || pairs.length > 8) throw new Error('une association doit avoir entre 2 et 8 paires');
  if (pairs.some((p) => !p.left || !p.right)) throw new Error('chaque paire doit avoir un élément gauche et droit');
  return { type, q, pairs };
}

// Forme à enregistrer dans un paquet : un QCM à une seule bonne réponse garde l'ancien format
// sans "type", pour que les paquets existants restent identiques après un passage dans /admin.
function toStoredQuestion(q) {
  if (q.type === 'qcm') {
    const out = q.correct.length === 1 ? { q: q.q, choices: q.choices, correct: q.correct[0] } : { type: 'qcm', q: q.q, choices: q.choices, correct: q.correct };
    if (q.explication) out.explication = q.explication;
    if (q.niveau) out.niveau = q.niveau;
    return out;
  }
  return { ...q };
}

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
const opaqueId = () => crypto.randomBytes(4).toString('hex');

/**
 * Prépare une question pour une partie :
 *  - `view`   : ce qui est envoyé aux écrans (jamais la bonne réponse) ;
 *  - `secret` : la correspondance identifiants opaques → positions, gardée côté serveur.
 * Puzzle et association utilisent des identifiants aléatoires : l'ordre des identifiants
 * ne trahit pas la solution.
 */
function prepareQuestion(q) {
  const view = { type: q.type, typeLabel: TYPE_LABELS[q.type], question: q.q };
  const secret = {};
  if (q.type === 'qcm') {
    view.choices = q.choices;
    view.multiple = q.correct.length > 1;
  } else if (q.type === 'vrai_faux') {
    view.choices = ['Vrai', 'Faux'];
  } else if (q.type === 'curseur') {
    Object.assign(view, { min: q.min, max: q.max, step: q.step, unit: q.unit || '' });
  } else if (q.type === 'puzzle') {
    const ids = q.items.map(() => opaqueId());
    secret.order = ids; // ids[i] = élément à la position i
    view.items = shuffle(q.items.map((text, i) => ({ id: ids[i], text })));
  } else if (q.type === 'association') {
    const leftIds = q.pairs.map(() => opaqueId());
    const rightIds = q.pairs.map(() => opaqueId());
    secret.leftIds = leftIds;
    secret.rightIds = rightIds;
    view.lefts = q.pairs.map((p, i) => ({ id: leftIds[i], text: p.left }));
    view.rights = shuffle(q.pairs.map((p, i) => ({ id: rightIds[i], text: p.right })));
  }
  return { view, secret };
}

/**
 * Note une soumission. Forme de `submission` selon le type :
 *  - qcm / vrai_faux : { choice: index } ou { choices: [index, …] }
 *  - texte_libre     : { text }
 *  - curseur         : { value }
 *  - puzzle          : { order: [id, …] }
 *  - association     : { pairs: [{ leftId, rightId }, …] }
 * Renvoie { isCorrect, ratio } ; ratio (0 à 1) permet le crédit partiel.
 */
function checkAnswer(q, secret, submission) {
  const sub = submission || {};
  if (UNGRADED_TYPES.includes(q.type)) return { isCorrect: false, ratio: 0 };
  if (q.type === 'qcm' || q.type === 'vrai_faux') {
    const correct = q.type === 'vrai_faux' ? [q.correct ? 0 : 1] : q.correct;
    const given = [...new Set((Array.isArray(sub.choices) ? sub.choices : [sub.choice]).map(Number).filter(Number.isInteger))];
    const isCorrect = given.length === correct.length && correct.every((i) => given.includes(i));
    return { isCorrect, ratio: isCorrect ? 1 : 0 };
  }
  if (q.type === 'texte_libre') {
    const given = normalizeText(sub.text);
    const isCorrect = given.length > 0 && q.answers.some((a) => normalizeText(a) === given);
    return { isCorrect, ratio: isCorrect ? 1 : 0 };
  }
  if (q.type === 'curseur') {
    const value = Number(sub.value);
    if (!Number.isFinite(value)) return { isCorrect: false, ratio: 0 };
    const diff = Math.abs(value - q.correct);
    const falloff = q.tolerance + (q.max - q.min) * 0.15; // au-delà : 0 point, entre les deux : crédit dégressif
    let ratio;
    if (diff <= q.tolerance) ratio = 1;
    else if (diff >= falloff) ratio = 0;
    else ratio = 1 - (diff - q.tolerance) / (falloff - q.tolerance);
    return { isCorrect: diff <= q.tolerance, ratio };
  }
  if (q.type === 'puzzle') {
    const given = Array.isArray(sub.order) ? sub.order.map(String) : [];
    if (given.length !== secret.order.length) return { isCorrect: false, ratio: 0 };
    const good = secret.order.filter((id, i) => given[i] === id).length;
    const ratio = good / secret.order.length;
    return { isCorrect: ratio === 1, ratio };
  }
  if (q.type === 'association') {
    const seen = new Set();
    let good = 0;
    for (const p of Array.isArray(sub.pairs) ? sub.pairs : []) {
      const li = secret.leftIds.indexOf(String(p && p.leftId));
      if (li === -1 || seen.has(li)) continue;
      seen.add(li); // une seule réponse comptée par élément gauche
      if (secret.rightIds.indexOf(String(p.rightId)) === li) good++;
    }
    const ratio = good / secret.leftIds.length;
    return { isCorrect: ratio === 1, ratio };
  }
  return { isCorrect: false, ratio: 0 };
}

/**
 * Points d'une réponse, en deux étages (un troisième viendra pour le mode en ligne) :
 *  1. justesse : ratio de 0 à 1 (crédit partiel) ;
 *  2. rapidité (option `speed`) : barème historique de Quiz Duel, 100 points + jusqu'à 100 points
 *     de bonus qui fondent sur les 10 premières secondes. Sans rapidité : 100 points fixes,
 *     le temps ne compte pas et deux joueurs peuvent finir ex aequo.
 *  3. (étape 5, duel en ligne) modificateurs selon les tentatives et la couverture des questions.
 */
function computePoints(ratio, elapsedMs, { speed = true } = {}) {
  if (!(ratio > 0)) return 0;
  const base = speed ? 100 + Math.max(0, 100 - Math.floor(Math.max(0, elapsedMs) / 100)) : 100;
  return Math.round(base * ratio);
}

// Étage 3, mode en ligne (défis de l'arcade) : la vitesse compte toujours, et une question déjà vue
// rapporte moins qu'une question découverte. Refaire un thème en boucle rapporte donc de moins en
// moins tant qu'on n'a pas exploré ses autres questions : on récompense la couverture du thème.
const ONLINE_SEEN_FACTOR = 0.5;
function onlinePoints(ratio, elapsedMs, { seenBefore = false } = {}) {
  const pts = computePoints(ratio, elapsedMs, { speed: true });
  return seenBefore ? Math.round(pts * ONLINE_SEEN_FACTOR) : pts;
}

// Duel Quorio (façon QuizUp) : les deux adversaires ont les mêmes questions, le score du duel ne
// tient donc compte que de la justesse et de la vitesse ; la dernière question compte double.
// (Le facteur « déjà vue » s'applique à l'XP gagnée pendant le duel, pas au score du duel.)
function duelPoints(ratio, elapsedMs, { last = false } = {}) {
  return computePoints(ratio, elapsedMs, { speed: true }) * (last ? 2 : 1);
}

// Bonne réponse en texte, pour l'écran de révélation.
function correctAnswerDisplay(q) {
  if (q.type === 'qcm') return q.correct.map((i) => q.choices[i]).join(', ');
  if (q.type === 'vrai_faux') return q.correct ? 'Vrai' : 'Faux';
  if (q.type === 'texte_libre') return q.answers.join(' / ');
  if (q.type === 'curseur') return `${q.correct}${q.unit ? ' ' + q.unit : ''}${q.tolerance ? ` (± ${q.tolerance})` : ''}`;
  if (q.type === 'puzzle') return q.items.join(' → ');
  if (q.type === 'association') return q.pairs.map((p) => `${p.left} → ${p.right}`).join(' ; ');
  return '';
}

// Libellé lisible d'un type pour l'écran (y compris les types non notés).
const isGraded = (q) => QUESTION_TYPES.includes(q.type);

// Index des bons choix à surligner (QCM, Vrai/Faux), sinon [].
function correctChoiceIndexes(q) {
  if (q.type === 'qcm') return q.correct;
  if (q.type === 'vrai_faux') return [q.correct ? 0 : 1];
  return [];
}

// Réponse d'un joueur en texte lisible, pour l'écran de révélation.
function submissionDisplay(q, secret, sub) {
  if (!sub) return '';
  if (q.type === 'qcm' || q.type === 'vrai_faux') {
    const labels = q.type === 'vrai_faux' ? ['Vrai', 'Faux'] : q.choices;
    return (Array.isArray(sub.choices) ? sub.choices : [sub.choice]).map((i) => labels[i]).filter(Boolean).join(', ');
  }
  if (q.type === 'texte_libre' || UNGRADED_TYPES.includes(q.type)) return str(sub.text).slice(0, 80);
  if (q.type === 'curseur') return Number.isFinite(Number(sub.value)) ? `${Number(sub.value)}${q.unit ? ' ' + q.unit : ''}` : '';
  return ''; // puzzle / association : trop long pour l'écran, seul le score est affiché
}

module.exports = {
  QUESTION_TYPES, UNGRADED_TYPES, ALL_TYPES, ONLINE_SEEN_FACTOR, isGraded, onlinePoints, duelPoints, TYPE_LABELS, normalizeText, normalizeQuestion, toStoredQuestion, prepareQuestion,
  checkAnswer, computePoints, correctAnswerDisplay, correctChoiceIndexes, submissionDisplay,
};
