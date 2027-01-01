const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const { registry } = require('./games');
const { normalizeQuestion, toStoredQuestion } = require('./shared/scoring');

const router = express.Router();

// --- Schéma de contenu par type de jeu (Conteur n'a pas de contenu, cartes procédurales) ---
// Time's Up a ses propres paquets (cartes avec mots interdits) ET réutilise ceux de "headsup".
const SCHEMAS = {
  timesup:     { field: 'cards',     itemType: 'taboo' },
  quiplash:    { field: 'prompts',   itemType: 'text' },
  undercover:  { field: 'pairs',     itemType: 'pair' },
  quizduel:    { field: 'questions', itemType: 'quiz' },
  headsup:     { field: 'names',     itemType: 'text' },
  drawchain:   { field: 'words',     itemType: 'text' },
  blancmanger: { itemType: 'blancmanger', fields: ['blackCards', 'whiteCards'] },
  bluff:       { field: 'words',     itemType: 'bluff' },
  pousselettres: { field: 'categories', itemType: 'text' },
  estimation:  { field: 'questions', itemType: 'estimation' },
  anagram: { field: 'words', itemType: 'text' },
  pari: { field: 'categories', itemType: 'text' },
  thermo: { field: 'questions', itemType: 'thermo' },
  rebus: { field: 'items', itemType: 'rebus' },
  revision: { field: 'cards', itemType: 'revision' },
  english: { field: 'items', itemType: 'english' },
  eclair: { field: 'statements', itemType: 'eclair' },
  sondage: { field: 'questions', itemType: 'text' },
  quiadit: { field: 'prompts', itemType: 'text' },
  frise: { field: 'events', itemType: 'frise' },
  citations: { field: 'quotes', itemType: 'citation' }
};

const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'changeme123';
if (!process.env.ADMIN_PASSWORD) {
  console.warn('⚠️  ADMIN_PASSWORD non défini : mot de passe admin par défaut "changeme123" utilisé. Définis la variable d\'environnement ADMIN_PASSWORD sur Dokploy pour sécuriser /admin.');
}

const COOKIE_NAME = 'party_admin_session';
const SESSION_DURATION_MS = 12 * 60 * 60 * 1000; // 12h
const sessions = new Map(); // token -> expiry

function parseCookies(req) {
  const header = req.headers.cookie;
  const cookies = {};
  if (!header) return cookies;
  header.split(';').forEach(pair => {
    const idx = pair.indexOf('=');
    if (idx > -1) cookies[pair.slice(0, idx).trim()] = decodeURIComponent(pair.slice(idx + 1).trim());
  });
  return cookies;
}

// Accès au contenu des jeux : mot de passe ADMIN_PASSWORD, ou compte MHBox avec le rôle admin.
const isAdminAccount = (req) => Boolean(req.session && req.session.role === 'admin');

function requireAdmin(req, res, next) {
  const token = parseCookies(req)[COOKIE_NAME];
  const expiry = token && sessions.get(token);
  if ((expiry && expiry > Date.now()) || isAdminAccount(req)) return next();
  res.status(401).json({ error: 'Non authentifié.' });
}

router.use(express.json());

router.get('/session', (req, res) => {
  const token = parseCookies(req)[COOKIE_NAME];
  const expiry = token && sessions.get(token);
  res.json({ authenticated: !!(expiry && expiry > Date.now()) || isAdminAccount(req) });
});

router.post('/login', (req, res) => {
  const { password } = req.body || {};
  if (password !== ADMIN_PASSWORD) return res.status(401).json({ error: 'Mot de passe incorrect.' });
  const token = crypto.randomBytes(24).toString('hex');
  sessions.set(token, Date.now() + SESSION_DURATION_MS);
  res.setHeader('Set-Cookie', `${COOKIE_NAME}=${token}; HttpOnly; Path=/; Max-Age=${SESSION_DURATION_MS / 1000}; SameSite=Lax`);
  res.json({ ok: true });
});

router.post('/logout', (req, res) => {
  const token = parseCookies(req)[COOKIE_NAME];
  if (token) sessions.delete(token);
  res.setHeader('Set-Cookie', `${COOKIE_NAME}=; HttpOnly; Path=/; Max-Age=0`);
  res.json({ ok: true });
});

router.use(requireAdmin);

function contentDir(gameType) { return path.join(__dirname, 'content', gameType); }

function slugify(name) {
  return (name || 'paquet').toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') || 'paquet';
}

function safeFile(gameType, file) {
  // empêche toute tentative de traversée de répertoire
  const base = path.basename(file || '');
  if (!/^[A-Za-z0-9_-]+\.json$/.test(base)) return null; // majuscules autorisées (ex: classiquePlusFUn.json)
  const full = path.join(contentDir(gameType), base);
  if (!full.startsWith(contentDir(gameType))) return null;
  return full;
}

function itemCount(schema, data) {
  if (schema.fields) return schema.fields.reduce((sum, f) => sum + (data[f] || []).length, 0);
  return (data[schema.field] || []).length;
}

// Avis des joueurs (👍 / 👎) sur les questions, les plus contestées d'abord.
router.get('/ratings/:gameType', async (req, res) => {
  try {
    const { all } = require('./db');
    const params = [req.params.gameType];
    let filter = '';
    if (req.query.file) { params.push(String(req.query.file)); filter = ' AND pack_file = $2'; }
    const rows = await all('SELECT pack_file, pack_name, question, up, down, updated_at FROM question_ratings'
      + ' WHERE game_type = $1' + filter + ' ORDER BY (down - up) DESC, down DESC, updated_at DESC LIMIT 500', params);
    res.json(rows.map(r => ({ file: r.pack_file, pack: r.pack_name, question: r.question, up: r.up, down: r.down, updatedAt: r.updated_at })));
  } catch (e) {
    console.error('❌ admin ratings', e.message);
    res.status(500).json({ error: 'Avis indisponibles.' });
  }
});

router.get('/content', (req, res) => {
  const out = [];
  Object.keys(SCHEMAS).forEach(gameType => {
    const dir = contentDir(gameType);
    if (!fs.existsSync(dir)) return;
    const files = fs.readdirSync(dir).filter(f => f.endsWith('.json'));
    const schema = SCHEMAS[gameType];
    const label = (registry[gameType] && registry[gameType].label) || ({ citations: '⭐ Qui a dit ça ? · citations' })[gameType] || gameType;
    const packs = files.map(f => {
      let data;
      try { data = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf-8')); } catch { data = { name: f }; }
      return { file: f, name: data.name || f, count: itemCount(schema, data), tags: data.tags || [], ...(data.icon ? { icon: data.icon } : {}) };
    });
    out.push({ gameType, label, field: schema.field, itemType: schema.itemType, fields: schema.fields, packs });
  });
  res.json(out);
});

router.get('/content/:gameType/:file', (req, res) => {
  const schema = SCHEMAS[req.params.gameType];
  if (!schema) return res.status(404).json({ error: 'Type de jeu inconnu.' });
  const full = safeFile(req.params.gameType, req.params.file);
  if (!full || !fs.existsSync(full)) return res.status(404).json({ error: 'Paquet introuvable.' });
  const data = JSON.parse(fs.readFileSync(full, 'utf-8'));
  if (schema.fields) {
    const out = { name: data.name || req.params.file, tags: data.tags || [] };
    schema.fields.forEach(f => out[f] = data[f] || []);
    return res.json(out);
  }
  res.json({ name: data.name || req.params.file, tags: data.tags || [], icon: data.icon || '', items: data[schema.field] || [] });
});

router.post('/content/:gameType', (req, res) => {
  const schema = SCHEMAS[req.params.gameType];
  if (!schema) return res.status(404).json({ error: 'Type de jeu inconnu.' });
  const name = (req.body.name || '').trim();
  if (!name) return res.status(400).json({ error: 'Nom de paquet requis.' });
  const dir = contentDir(req.params.gameType);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  let base = slugify(name), file = base + '.json', i = 2;
  while (fs.existsSync(path.join(dir, file))) { file = `${base}-${i}.json`; i++; }
  let data;
  if (schema.fields) {
    data = { name, tags: [] };
    schema.fields.forEach(f => data[f] = []);
  } else {
    data = { name, tags: [], [schema.field]: [] };
  }
  fs.writeFileSync(path.join(dir, file), JSON.stringify(data, null, 2), 'utf-8');
  res.json({ file, name, tags: [], ...(schema.fields ? Object.fromEntries(schema.fields.map(f => [f, []])) : { items: [] }) });
});

router.put('/content/:gameType/:file', (req, res) => {
  const schema = SCHEMAS[req.params.gameType];
  if (!schema) return res.status(404).json({ error: 'Type de jeu inconnu.' });
  const full = safeFile(req.params.gameType, req.params.file);
  if (!full || !fs.existsSync(full)) return res.status(404).json({ error: 'Paquet introuvable.' });

  const name = (req.body.name || '').trim() || req.params.file;
  const tags = Array.isArray(req.body.tags) ? [...new Set(req.body.tags.map(t => String(t || '').trim().toLowerCase()).filter(Boolean))] : [];

  if (schema.fields) {
    const data = { name, tags };
    schema.fields.forEach(f => {
      const raw = Array.isArray(req.body[f]) ? req.body[f] : [];
      data[f] = raw.map(s => String(s || '').trim()).filter(Boolean);
    });
    fs.writeFileSync(full, JSON.stringify(data, null, 2), 'utf-8');
    return res.json({ file: req.params.file, name, tags, ...Object.fromEntries(schema.fields.map(f => [f, data[f]])) });
  }

  let items = Array.isArray(req.body.items) ? req.body.items : [];

  if (schema.itemType === 'text') {
    items = items.map(s => String(s || '').trim()).filter(Boolean);
  } else if (schema.itemType === 'pair') {
    items = items
      .map(p => Array.isArray(p) ? [String(p[0] || '').trim(), String(p[1] || '').trim()] : null)
      .filter(p => p && p[0] && p[1]);
  } else if (schema.itemType === 'citation') {
    // Qui a dit ça ? (célébrités) : { q, author, others: [faux auteurs], source } ; au moins 3 faux auteurs.
    const errors = [];
    items = items.map((it, i) => {
      const q = String((it && it.q) || '').trim();
      const author = String((it && it.author) || '').trim();
      const raw = Array.isArray(it && it.others) ? it.others : String((it && it.others) || '').split(',');
      const others = [...new Set(raw.map(o => String(o || '').trim()).filter(o => o && o !== author))];
      if (!q) return null;
      if (!author || others.length < 3) { errors.push(`Citation ${i + 1} : il faut l'auteur et au moins 3 faux auteurs (5 pour jouer avec 6 noms)`); return null; }
      return { q, author, others, source: String((it && it.source) || '').trim() };
    }).filter(Boolean);
    if (errors.length) return res.status(400).json({ error: errors.join(' · ') });
  } else if (schema.itemType === 'english') {
    // So British ! : { fr, en, traps: [3 pièges], note, level 1-3 }.
    const errors = [];
    items = items.map((it, i) => {
      const fr = String((it && it.fr) || '').trim();
      const en = String((it && it.en) || '').trim();
      const traps = [...new Set((Array.isArray(it && it.traps) ? it.traps : []).map(t => String(t || '').trim()).filter(t => t && t !== en))];
      if (!fr) return null;
      if (!en || traps.length < 3) { errors.push(`Phrase ${i + 1} : il faut la bonne version anglaise et 3 pièges différents`); return null; }
      const level = Number(it.level);
      return { fr, en, traps: traps.slice(0, 3), note: String((it && it.note) || '').trim(), level: [1, 2, 3].includes(level) ? level : 2 };
    }).filter(Boolean);
    if (errors.length) return res.status(400).json({ error: errors.join(' · ') });
  } else if (schema.itemType === 'revision') {
    // Révisions Flash : { concept, idea, author, year, example, level 1-3 } ; notion et idée obligatoires.
    const errors = [];
    items = items.map((it, i) => {
      const concept = String((it && it.concept) || '').trim();
      const idea = String((it && it.idea) || '').trim();
      if (!concept && !idea) return null;
      if (!concept || !idea) { errors.push(`Fiche ${i + 1} : il faut la notion et son idée clé`); return null; }
      const out = { concept, idea, level: [1, 2, 3].includes(Number(it.level)) ? Number(it.level) : 2 };
      for (const k of ['author', 'year', 'example']) { const v = String((it && it[k]) || '').trim(); if (v) out[k] = v; }
      return out;
    }).filter(Boolean);
    if (errors.length) return res.status(400).json({ error: errors.join(' · ') });
  } else if (schema.itemType === 'rebus') {
    // Rébus : champs emoji, answer, level, alts.
    const errors = [];
    items = items.map((it, i) => {
      const emoji = String((it && it.emoji) || '').trim();
      const answer = String((it && it.answer) || '').trim();
      const level = [1, 2, 3].includes(Number(it && it.level)) ? Number(it.level) : 2;
      const alts = [...new Set((Array.isArray(it && it.alts) ? it.alts : String((it && it.alts) || '').split(',')).map(x => String(x || '').trim()).filter(Boolean))];
      if (!emoji && !answer) return null;
      if (!emoji || !answer) { errors.push(`Rébus ${i + 1} : champ obligatoire manquant (emoji, answer)`); return null; }
      const out = { emoji, answer, level };
      if (alts.length) out.alts = alts;
      return out;
    }).filter(Boolean);
    if (errors.length) return res.status(400).json({ error: errors.join(' · ') });
  } else if (schema.itemType === 'thermo') {
    // Question : champs q, low, high.
    const errors = [];
    items = items.map((it, i) => {
      const q = String((it && it.q) || '').trim();
      const low = String((it && it.low) || '').trim();
      const high = String((it && it.high) || '').trim();
      if (!q) return null;
      if (!q) { errors.push(`Question ${i + 1} : champ obligatoire manquant (q)`); return null; }
      const out = { q };
      if (low) out.low = low;
      if (high) out.high = high;
      return out;
    }).filter(Boolean);
    if (errors.length) return res.status(400).json({ error: errors.join(' · ') });
  } else if (schema.itemType === 'eclair') {
    // Vrai ou Faux Éclair : { q, correct: bool, explication }.
    items = items.map(it => ({
      q: String((it && it.q) || '').trim(),
      correct: it && (it.correct === true || it.correct === 'true'),
      explication: String((it && it.explication) || '').trim(),
    })).filter(it => it.q);
  } else if (schema.itemType === 'frise') {
    // Frise Express : { label, year } ; année entière (négative avant J.-C.).
    const errors = [];
    items = items.map((it, i) => {
      const label = String((it && it.label) || '').trim();
      const year = Number(String((it && it.year) ?? '').trim());
      if (!label) return null;
      if (!Number.isInteger(year)) { errors.push(`Événement ${i + 1} : l'année doit être un nombre entier (négatif avant J.-C.)`); return null; }
      return { label, year };
    }).filter(Boolean);
    if (errors.length) return res.status(400).json({ error: errors.join(' · ') });
  } else if (schema.itemType === 'estimation') {
    // À Vue de Nez : { q, answer (nombre), unit, note } ; question et réponse numérique obligatoires.
    const errors = [];
    items = items.map((it, i) => {
      const q = String((it && it.q) || '').trim();
      const answer = Number(String((it && it.answer) ?? '').replace(/[\s\u00a0\u202f]/g, '').replace(',', '.'));
      if (!q) return null;
      if (!Number.isFinite(answer)) { errors.push(`Question ${i + 1} : la réponse doit être un nombre`); return null; }
      const out = { q, answer, unit: String((it && it.unit) || '').trim() };
      const note = String((it && it.note) || '').trim();
      if (note) out.note = note;
      const level = Number(it && it.level);
      if ([1, 2, 3].includes(level)) out.level = level;
      return out;
    }).filter(Boolean);
    if (errors.length) return res.status(400).json({ error: errors.join(' · ') });
  } else if (schema.itemType === 'bluff') {
    // Faux-Semblant : [mot, vraie définition, fausses définitions…] ; mot et vraie définition obligatoires.
    items = items
      .map(w => (Array.isArray(w) ? w : []).map(s => String(s || '').trim()))
      .map(w => [w[0], w[1], ...w.slice(2).filter(Boolean)])
      .filter(w => w[0] && w[1]);
  } else if (schema.itemType === 'taboo') {
    items = items
      .map(c => {
        if (typeof c === 'string') c = { word: c, forbidden: [] };
        const word = String((c && c.word) || '').trim();
        const raw = Array.isArray(c && c.forbidden) ? c.forbidden : String((c && c.forbidden) || '').split(',');
        const forbidden = [...new Set(raw.map(f => String(f || '').trim()).filter(Boolean))];
        return { word, forbidden };
      })
      .filter(c => c.word);
  } else if (schema.itemType === 'quiz') {
    // Validation par type de question (moteur partagé) : on refuse l'enregistrement s'il y a
    // une question invalide, plutôt que de la supprimer sans prévenir.
    const errors = [];
    items = items.map((q, i) => {
      try { return toStoredQuestion(normalizeQuestion(q)); } catch (e) { errors.push(`Question ${i + 1} : ${e.message}`); return null; }
    });
    if (errors.length) return res.status(400).json({ error: errors.join(' · ') });
  }

  const icon = String(req.body.icon || '').trim().slice(0, 8);
  // Les réglages propres au paquet (ex. l'indice « hint » du Rébus Emoji) sont conservés.
  let keep = {};
  try { if (fs.existsSync(full)) { const { name: _n, icon: _i, tags: _t, ...rest } = JSON.parse(fs.readFileSync(full, 'utf-8')); keep = rest; } } catch { keep = {}; }
  const data = { ...keep, name, ...(icon ? { icon } : {}), tags, [schema.field]: items };
  fs.writeFileSync(full, JSON.stringify(data, null, 2), 'utf-8');
  res.json({ file: req.params.file, name, tags, items });
});

router.delete('/content/:gameType/:file', (req, res) => {
  const schema = SCHEMAS[req.params.gameType];
  if (!schema) return res.status(404).json({ error: 'Type de jeu inconnu.' });
  const full = safeFile(req.params.gameType, req.params.file);
  if (!full || !fs.existsSync(full)) return res.status(404).json({ error: 'Paquet introuvable.' });
  fs.unlinkSync(full);
  res.json({ ok: true });
});

module.exports = router;
