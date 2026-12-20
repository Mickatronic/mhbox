// Formats d'échange des quiz : JSON (format MHBox, et ancien format Quorio accepté à l'import)
// et CSV « à plat » pour les tableurs (une ligne par question, mêmes colonnes que Quorio).
const { normalizeQuestion, TYPE_LABELS } = require('../shared/scoring');

const clampTime = (t, def = 20) => {
  const n = Math.round(Number(t));
  return Number.isFinite(n) ? Math.min(300, Math.max(5, n)) : def;
};

// Convertit une question de l'ancien format Quorio ({ text, type, answers:[{text,is_correct}], slider_* })
// vers le format du moteur partagé ({ type, q, choices, correct, … }). Les questions déjà au format
// MHBox passent telles quelles.
function fromQuorio(raw) {
  if (!raw || typeof raw !== 'object' || raw.q !== undefined || raw.text === undefined) return raw;
  const type = raw.type || 'qcm';
  const answers = Array.isArray(raw.answers) ? raw.answers : [];
  const base = { type, q: raw.text, time: raw.time_limit };
  if (type === 'qcm') {
    return { ...base, choices: answers.map((a) => a.text), correct: answers.map((a, i) => (a.is_correct ? i : -1)).filter((i) => i >= 0) };
  }
  if (type === 'vrai_faux') {
    const vrai = answers.find((a) => /^vrai$/i.test(String(a.text || '').trim()));
    return { ...base, correct: vrai ? Boolean(vrai.is_correct) : Boolean(answers[0] && answers[0].is_correct) };
  }
  if (type === 'texte_libre') return { ...base, answers: answers.map((a) => a.text) };
  if (type === 'puzzle') return { ...base, items: answers.map((a) => a.text) };
  if (type === 'association') return { ...base, pairs: raw.pairs || [] };
  if (type === 'curseur') {
    return { ...base, min: raw.slider_min, max: raw.slider_max, step: raw.slider_step, correct: raw.slider_correct, tolerance: raw.slider_tolerance };
  }
  return base;
}

// Valide une question saisie (éditeur, import) : renvoie { data, time_limit } ou lève une Error.
function parseQuestion(raw) {
  const conv = fromQuorio(raw);
  const data = normalizeQuestion(conv, { ungraded: true });
  return { data, time_limit: clampTime(conv && (conv.time !== undefined ? conv.time : conv.time_limit)) };
}

// Valide une liste ; les erreurs sont numérotées comme dans l'éditeur (« Question 3 : … »).
function parseQuestionList(list) {
  if (!Array.isArray(list)) throw new Error('liste de questions attendue');
  if (list.length > 200) throw new Error('200 questions au maximum par quiz');
  return list.map((q, i) => {
    try { return parseQuestion(q); } catch (e) { throw new Error(`Question ${i + 1} : ${e.message}`); }
  });
}

// Question telle qu'envoyée à l'éditeur et à l'export JSON.
const toEditable = (row) => ({ ...row.data, time: row.time_limit });

// ---------------------------------------------------------------------
// CSV
// ---------------------------------------------------------------------
const CSV_HEADER = ['question', 'type', 'temps_limite',
  'option1', 'correcte1', 'option2', 'correcte2', 'option3', 'correcte3',
  'option4', 'correcte4', 'option5', 'correcte5', 'option6', 'correcte6',
  'paires', 'curseur_min', 'curseur_max', 'curseur_pas', 'curseur_correct', 'curseur_tolerance', 'unite'];

function parseCsv(text) {
  const src = String(text || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const firstLine = src.split('\n', 1)[0];
  const sep = (firstLine.match(/;/g) || []).length > (firstLine.match(/,/g) || []).length ? ';' : ',';
  const rows = [];
  let row = []; let field = ''; let inQuotes = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (inQuotes) {
      if (c === '"') { if (src[i + 1] === '"') { field += '"'; i++; } else inQuotes = false; } else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === sep) { row.push(field); field = ''; }
    else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else field += c;
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((cell) => cell.trim() !== ''));
}

// Neutralise l'injection de formules quand le fichier est ouvert dans un tableur.
function csvCell(v) {
  let s = v === null || v === undefined ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+([.,]\d+)?$/.test(s)) s = `'${s}`;
  return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
const stringifyCsv = (rows) => '\uFEFF' + rows.map((r) => r.map(csvCell).join(';')).join('\r\n');

function questionsToCsv(rows) {
  const out = [CSV_HEADER];
  for (const row of rows) {
    const q = row.data;
    const line = [q.q, q.type, row.time_limit];
    let options = [];
    if (q.type === 'qcm') options = q.choices.map((c, i) => [c, q.correct.includes(i) ? '1' : '0']);
    else if (q.type === 'vrai_faux') options = [['Vrai', q.correct ? '1' : '0'], ['Faux', q.correct ? '0' : '1']];
    else if (q.type === 'texte_libre') options = q.answers.slice(0, 6).map((a) => [a, '1']);
    else if (q.type === 'puzzle') options = q.items.slice(0, 6).map((t) => [t, '']);
    for (let i = 0; i < 6; i++) line.push(options[i] ? options[i][0] : '', options[i] ? options[i][1] : '');
    line.push(q.type === 'association' ? q.pairs.map((p) => `${p.left}=${p.right}`).join('|') : '');
    if (q.type === 'curseur') line.push(q.min, q.max, q.step, q.correct, q.tolerance, q.unit || '');
    else line.push('', '', '', '', '', '');
    out.push(line);
  }
  return stringifyCsv(out);
}

function csvToQuestions(text) {
  const [header, ...lines] = parseCsv(text);
  if (!header) throw new Error('fichier vide');
  const cols = header.map((h) => h.trim().toLowerCase());
  if (!cols.includes('question')) throw new Error('colonne « question » introuvable (voir le modèle exporté)');
  return lines.map((cells) => {
    const get = (name) => { const i = cols.indexOf(name); return i === -1 ? '' : String(cells[i] || '').trim(); };
    const type = get('type') || 'qcm';
    const opts = [];
    for (let i = 1; i <= 6; i++) {
      const t = get(`option${i}`);
      if (t) opts.push({ text: t, ok: /^(1|vrai|oui|x|true)$/i.test(get(`correcte${i}`)) });
    }
    const q = { type, q: get('question'), time: get('temps_limite') };
    if (type === 'qcm') Object.assign(q, { choices: opts.map((o) => o.text), correct: opts.map((o, i) => (o.ok ? i : -1)).filter((i) => i >= 0) });
    else if (type === 'vrai_faux') {
      const vrai = opts.find((o) => /^vrai$/i.test(o.text));
      q.correct = vrai ? vrai.ok : Boolean(opts[0] && opts[0].ok);
    } else if (type === 'texte_libre') q.answers = opts.map((o) => o.text);
    else if (type === 'puzzle') q.items = opts.map((o) => o.text);
    else if (type === 'association') {
      q.pairs = get('paires').split('|').filter(Boolean).map((p) => {
        const [left, ...right] = p.split('=');
        return { left: (left || '').trim(), right: right.join('=').trim() };
      });
    } else if (type === 'curseur') {
      const num = (name) => Number(get(name).replace(',', '.'));
      Object.assign(q, { min: num('curseur_min'), max: num('curseur_max'), step: num('curseur_pas') || 1, correct: num('curseur_correct'), tolerance: num('curseur_tolerance') || 0, unit: get('unite') });
    }
    return q;
  });
}

module.exports = {
  TYPE_LABELS, clampTime, fromQuorio, parseQuestion, parseQuestionList, toEditable,
  parseCsv, stringifyCsv, csvCell, questionsToCsv, csvToQuestions,
};
