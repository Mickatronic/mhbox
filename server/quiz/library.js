// Quorio, mode classe : bibliothèque de quiz des profs (REST /api/quiz/*).
//  - quiz : liste, création, édition (8 types de questions), duplication, suppression ;
//  - import / export JSON (MHBox ou ancien Quorio) et CSV (tableur) ;
//  - lancement d'une partie (direct ou devoir), historique, résultats détaillés, export CSV.
const crypto = require('crypto');
const express = require('express');
const QRCode = require('qrcode');
const { query, one, all, tx, asId, isUniqueViolation } = require('../db');
const { requireStaff } = require('../accounts');
const { withRanks } = require('../room');
const { correctAnswerDisplay, isGraded } = require('../shared/scoring');
const fmt = require('./format');

const route = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const slug = (s) => String(s || 'quiz').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'quiz';

// Un prof ne voit que ses quiz ; l'admin voit tout.
async function ownedQuiz(req, id) {
  const qid = asId(id);
  if (!qid) return null;
  return one(`SELECT * FROM quizzes WHERE id = $1 AND (owner_id = $2 OR $3)`, [qid, req.session.userId, req.session.role === 'admin']);
}
async function ownedGame(req, id) {
  const gid = asId(id);
  if (!gid) return null;
  return one(`SELECT * FROM quiz_games WHERE id = $1 AND (owner_id = $2 OR $3)`, [gid, req.session.userId, req.session.role === 'admin']);
}
const studentName = (s) => `${s.first_name || ''} ${s.last_name || ''}`.trim() || 'Élève';
const loadQuestions = (quizId) => all('SELECT * FROM quiz_questions WHERE quiz_id = $1 ORDER BY position', [quizId]);

async function replaceQuestions(client, quizId, parsed) {
  await client.query('DELETE FROM quiz_questions WHERE quiz_id = $1', [quizId]);
  for (let i = 0; i < parsed.length; i++) {
    await client.query('INSERT INTO quiz_questions (quiz_id, position, data, time_limit) VALUES ($1, $2, $3, $4)',
      [quizId, i, JSON.stringify(parsed[i].data), parsed[i].time_limit]);
  }
  await client.query('UPDATE quizzes SET updated_at = now() WHERE id = $1', [quizId]);
}

function genPin() { return String(crypto.randomInt(100000, 1000000)); }

function createQuizLibrary() {
  const router = express.Router();
  router.use(express.json({ limit: '2mb' }));

  // PIN public : l'écran joueur vérifie le code avant de demander un pseudo.
  router.get('/games/pin/:pin', route(async (req, res) => {
    const g = await one(`SELECT g.id, g.pin, g.title, g.status, g.mode, g.pacing, g.deadline, g.class_id, c.name AS class_name
                         FROM quiz_games g LEFT JOIN classes c ON c.id = g.class_id
                         WHERE g.pin = $1 AND g.status <> 'ended'`, [String(req.params.pin)]);
    if (!g) return res.status(404).json({ error: 'Aucune partie avec ce code.' });
    if (g.deadline && new Date(g.deadline) < new Date()) return res.status(409).json({ error: 'La date limite de ce devoir est passée.' });
    const started = g.pacing === 'host' && g.status !== 'lobby';
    const info = { pin: g.pin, title: g.title, mode: g.mode, pacing: g.pacing, deadline: g.deadline, started };
    if (!g.class_id) {
      if (started) return res.status(409).json({ error: 'Cette partie a déjà commencé.' });
      return res.json(info);
    }
    // Partie d'une classe : l'élève choisit son nom. Un nom déjà connecté est indisponible ;
    // un élève déconnecté peut reprendre sa place (téléphone éteint, autre appareil…).
    const students = await all(`SELECT s.id, s.first_name, s.last_name, p.connected
                                FROM students s LEFT JOIN quiz_players p ON p.student_id = s.id AND p.game_id = $1
                                WHERE s.class_id = $2 ORDER BY s.first_name, s.last_name`, [g.id, g.class_id]); // affichés « Prénom Nom »
    const list = students.map((st) => ({
      id: st.id, name: studentName(st),
      status: st.connected === null ? 'free' : st.connected ? 'connected' : 'away',
    })).filter((st) => !started || st.status !== 'free');
    if (started && !list.length) return res.status(409).json({ error: 'Cette partie a déjà commencé.' });
    res.json({ ...info, class_name: g.class_name, students: list });
  }));

  router.use(requireStaff);

  // ---------------- QUIZ ----------------
  router.get('/quizzes', route(async (req, res) => {
    res.json(await all(`SELECT q.*, (SELECT COUNT(*) FROM quiz_questions WHERE quiz_id = q.id) AS question_count,
                          (SELECT COUNT(*) FROM quiz_games WHERE quiz_id = q.id) AS game_count,
                          (SELECT MAX(created_at) FROM quiz_games WHERE quiz_id = q.id) AS last_played_at
                        FROM quizzes q WHERE q.owner_id = $1 ORDER BY q.updated_at DESC`, [req.session.userId]));
  }));

  router.post('/quizzes', route(async (req, res) => {
    const { title, description, color } = req.body || {};
    const q = await one('INSERT INTO quizzes (owner_id, title, description, color) VALUES ($1, $2, $3, $4) RETURNING *',
      [req.session.userId, String(title || 'Nouveau quiz').trim().slice(0, 120) || 'Nouveau quiz',
        String(description || '').slice(0, 500), COLOR_RE.test(color || '') ? color : '#3D4BFF']);
    res.status(201).json({ ...q, questions: [] });
  }));

  router.get('/quizzes/:id', route(async (req, res) => {
    const q = await ownedQuiz(req, req.params.id);
    if (!q) return res.status(404).json({ error: 'Quiz introuvable.' });
    res.json({ ...q, questions: (await loadQuestions(q.id)).map(fmt.toEditable) });
  }));

  // Enregistre le quiz complet (infos + questions) en une transaction.
  router.put('/quizzes/:id', route(async (req, res) => {
    const q = await ownedQuiz(req, req.params.id);
    if (!q) return res.status(404).json({ error: 'Quiz introuvable.' });
    const { title, description, color, questions } = req.body || {};
    let parsed = null;
    if (questions !== undefined) {
      try { parsed = fmt.parseQuestionList(questions); } catch (e) { return res.status(400).json({ error: e.message }); }
    }
    await tx(async (client) => {
      await client.query('UPDATE quizzes SET title = $1, description = $2, color = $3, updated_at = now() WHERE id = $4', [
        String(title === undefined ? q.title : title).trim().slice(0, 120) || q.title,
        String(description === undefined ? q.description : description).slice(0, 500),
        COLOR_RE.test(color || '') ? color : q.color, q.id]);
      if (parsed) await replaceQuestions(client, q.id, parsed);
    });
    const fresh = await one('SELECT * FROM quizzes WHERE id = $1', [q.id]);
    res.json({ ...fresh, questions: (await loadQuestions(q.id)).map(fmt.toEditable) });
  }));

  router.post('/quizzes/:id/duplicate', route(async (req, res) => {
    const q = await ownedQuiz(req, req.params.id);
    if (!q) return res.status(404).json({ error: 'Quiz introuvable.' });
    const copy = await tx(async (client) => {
      const c = (await client.query('INSERT INTO quizzes (owner_id, title, description, color) VALUES ($1, $2, $3, $4) RETURNING *',
        [req.session.userId, `${q.title} (copie)`.slice(0, 120), q.description, q.color])).rows[0];
      await client.query(`INSERT INTO quiz_questions (quiz_id, position, data, time_limit)
                          SELECT $1, position, data, time_limit FROM quiz_questions WHERE quiz_id = $2`, [c.id, q.id]);
      return c;
    });
    res.status(201).json(copy);
  }));

  router.delete('/quizzes/:id', route(async (req, res) => {
    const q = await ownedQuiz(req, req.params.id);
    if (!q) return res.status(404).json({ error: 'Quiz introuvable.' });
    await query('DELETE FROM quizzes WHERE id = $1', [q.id]);
    res.json({ ok: true });
  }));

  // ---------------- IMPORT / EXPORT ----------------
  router.get('/quizzes/:id/export', route(async (req, res) => {
    const q = await ownedQuiz(req, req.params.id);
    if (!q) return res.status(404).json({ error: 'Quiz introuvable.' });
    const rows = await loadQuestions(q.id);
    if (req.query.format === 'csv') {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${slug(q.title)}.csv"`);
      return res.send(fmt.questionsToCsv(rows));
    }
    res.setHeader('Content-Disposition', `attachment; filename="${slug(q.title)}.json"`);
    res.json({ format: 'mhbox-quiz', version: 1, title: q.title, description: q.description, color: q.color, questions: rows.map(fmt.toEditable) });
  }));

  // Corps : { format: 'json' | 'csv', content: <texte ou objet>, title? }
  router.post('/quizzes/import', route(async (req, res) => {
    const { format, content } = req.body || {};
    let title; let description = ''; let color = '#3D4BFF'; let parsed;
    try {
      let rawQuestions;
      if (format === 'csv') {
        rawQuestions = fmt.csvToQuestions(content);
        title = req.body.title;
      } else {
        const data = typeof content === 'string' ? JSON.parse(content) : content;
        if (!data || typeof data !== 'object') throw new Error('JSON invalide');
        rawQuestions = Array.isArray(data) ? data : data.questions;
        title = data.title || req.body.title;
        description = data.description || '';
        if (COLOR_RE.test(data.color || '')) color = data.color;
      }
      if (!rawQuestions || !rawQuestions.length) throw new Error('aucune question trouvée');
      parsed = fmt.parseQuestionList(rawQuestions);
    } catch (e) {
      return res.status(400).json({ error: `Fichier invalide : ${e.message}` });
    }
    const quiz = await tx(async (client) => {
      const q = (await client.query('INSERT INTO quizzes (owner_id, title, description, color) VALUES ($1, $2, $3, $4) RETURNING *',
        [req.session.userId, String(title || 'Quiz importé').trim().slice(0, 120) || 'Quiz importé', String(description).slice(0, 500), color])).rows[0];
      await replaceQuestions(client, q.id, parsed);
      return q;
    });
    res.status(201).json({ ...quiz, question_count: parsed.length });
  }));

  // ---------------- PARTIES ----------------
  router.post('/games', route(async (req, res) => {
    const b = req.body || {};
    const q = await ownedQuiz(req, b.quiz_id);
    if (!q) return res.status(404).json({ error: 'Quiz introuvable.' });
    const rows = await loadQuestions(q.id);
    if (!rows.length) return res.status(400).json({ error: 'Ce quiz ne contient aucune question.' });
    const mode = b.mode === 'homework' ? 'homework' : 'live';
    const pacing = mode === 'homework' ? 'self' : (b.pacing === 'self' ? 'self' : 'host');
    let deadline = null;
    if (mode === 'homework' && b.deadline) {
      const d = new Date(b.deadline);
      if (Number.isNaN(d.getTime())) return res.status(400).json({ error: 'Date limite invalide.' });
      if (d < new Date()) return res.status(400).json({ error: 'La date limite est déjà passée.' });
      deadline = d.toISOString();
    }
    let classId = null;
    if (b.class_id) {
      const cls = await one('SELECT c.id, (SELECT COUNT(*) FROM students s WHERE s.class_id = c.id)::int AS n FROM classes c WHERE c.id = $1', [asId(b.class_id)]);
      if (!cls) return res.status(400).json({ error: 'Classe introuvable.' });
      if (!cls.n) return res.status(400).json({ error: 'Cette classe n\'a encore aucun élève. Ajoute-les dans Séances › Classes & étudiants.' });
      classId = cls.id;
    }
    const questions = rows.map(fmt.toEditable);
    for (let attempt = 0; attempt < 20; attempt++) {
      try {
        const g = await one(`INSERT INTO quiz_games (quiz_id, owner_id, title, pin, mode, pacing, reveal_mode, show_recap, speed_scoring, deadline, questions, class_id)
                             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING *`, [
          q.id, req.session.userId, q.title, genPin(), mode, pacing,
          b.reveal_mode === 'at_end' ? 'at_end' : 'after_each',
          b.show_recap === 'scores_only' ? 'scores_only' : 'answers',
          b.speed_scoring !== false, deadline, JSON.stringify(questions), classId]);
        const { questions: _omit, ...meta } = g;
        return res.status(201).json(meta);
      } catch (e) {
        if (!isUniqueViolation(e)) throw e; // PIN déjà pris par une partie ouverte : on en tire un autre
      }
    }
    res.status(503).json({ error: 'Impossible de générer un code, réessaie.' });
  }));

  const GAME_LIST_SQL = `SELECT g.id, g.quiz_id, g.title, g.pin, g.status, g.mode, g.pacing, g.reveal_mode, g.show_recap,
      g.speed_scoring, g.deadline, g.created_at, g.ended_at, jsonb_array_length(g.questions) AS question_count,
      g.class_id, c.name AS class_name,
      (SELECT COUNT(*) FROM quiz_players WHERE game_id = g.id) AS player_count,
      (SELECT ROUND(AVG(score)) FROM quiz_players WHERE game_id = g.id) AS avg_score
    FROM quiz_games g LEFT JOIN classes c ON c.id = g.class_id`;

  router.get('/games', route(async (req, res) => {
    res.json(await all(`${GAME_LIST_SQL} WHERE g.owner_id = $1 ORDER BY g.created_at DESC LIMIT 50`, [req.session.userId]));
  }));

  router.get('/quizzes/:id/games', route(async (req, res) => {
    const q = await ownedQuiz(req, req.params.id);
    if (!q) return res.status(404).json({ error: 'Quiz introuvable.' });
    res.json(await all(`${GAME_LIST_SQL} WHERE g.quiz_id = $1 ORDER BY g.created_at DESC LIMIT 50`, [q.id]));
  }));

  async function gameResults(g) {
    const players = await all('SELECT id, nickname, user_id, student_id, score, current_index, finished FROM quiz_players WHERE game_id = $1', [g.id]);
    const answers = await all('SELECT player_id, question_index, is_correct, ratio, points, response_ms, submission FROM quiz_answers WHERE game_id = $1', [g.id]);
    const questions = g.questions.map((q, i) => {
      const as = answers.filter((a) => a.question_index === i);
      return {
        index: i, type: q.type, q: q.q, graded: isGraded(q), correct: correctAnswerDisplay(q),
        answered: as.length,
        success_rate: as.length && isGraded(q) ? Math.round((100 * as.reduce((s, a) => s + a.ratio, 0)) / as.length) : null,
        avg_ms: as.length ? Math.round(as.reduce((s, a) => s + a.response_ms, 0) / as.length) : null,
      };
    });
    const ranked = withRanks(players.map((p) => ({
      ...p,
      answers: g.questions.map((_, i) => {
        const a = answers.find((x) => x.player_id === p.id && x.question_index === i);
        return a ? { is_correct: a.is_correct, ratio: a.ratio, points: a.points, text: a.submission && a.submission.text } : null;
      }),
    })), (p) => p.score);
    // Élèves de la classe qui n'ont pas rejoint la partie.
    let absent = null;
    if (g.class_id) {
      const roster = await all('SELECT id, first_name, last_name FROM students WHERE class_id = $1 ORDER BY last_name, first_name', [g.class_id]);
      const present = new Set(players.map((p) => p.student_id));
      absent = roster.filter((s) => !present.has(s.id)).map((s) => ({ id: s.id, name: studentName(s) }));
    }
    return { questions, players: ranked, absent };
  }

  router.get('/games/:id/results', route(async (req, res) => {
    const g = await ownedGame(req, req.params.id);
    if (!g) return res.status(404).json({ error: 'Partie introuvable.' });
    const { questions: _q, ...meta } = g;
    const cls = g.class_id ? await one('SELECT name FROM classes WHERE id = $1', [g.class_id]) : null;
    res.json({ game: { ...meta, class_name: cls ? cls.name : null }, ...(await gameResults(g)) });
  }));

  // Export CSV détaillé (grille CCF) : une ligne par joueur, colonnes par question.
  router.get('/games/:id/export.csv', route(async (req, res) => {
    const g = await ownedGame(req, req.params.id);
    if (!g) return res.status(404).json({ error: 'Partie introuvable.' });
    const { questions, players, absent } = await gameResults(g);
    const header = ['rang', 'pseudo', 'score', 'questions_repondues'];
    questions.forEach((q) => header.push(`Q${q.index + 1}_resultat`, `Q${q.index + 1}_points`));
    const out = [header];
    for (const p of players) {
      const line = [p.rank, p.nickname, p.score, p.answers.filter(Boolean).length];
      p.answers.forEach((a, i) => {
        if (!a) line.push('sans réponse', 0);
        else if (!questions[i].graded) line.push(a.text || 'répondu', 0);
        else line.push(a.is_correct ? 'juste' : (a.ratio > 0 ? `partiel ${Math.round(a.ratio * 100)} %` : 'faux'), a.points);
      });
      out.push(line);
    }
    for (const a of absent || []) {
      out.push(['absent', a.name, '', 0, ...questions.flatMap(() => ['', ''])]);
    }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="resultats-${slug(g.title)}-${g.pin}.csv"`);
    res.send(fmt.stringifyCsv(out));
  }));

  // Lien et QR code à projeter pour rejoindre la partie.
  router.get('/games/:id/join', route(async (req, res) => {
    const g = await ownedGame(req, req.params.id);
    if (!g) return res.status(404).json({ error: 'Partie introuvable.' });
    const base = process.env.PUBLIC_URL ? process.env.PUBLIC_URL.replace(/\/$/, '') : `${req.protocol}://${req.get('host')}`;
    const url = `${base}/quiz/jouer?pin=${g.pin}`;
    res.json({ url, display: `${base.replace(/^https?:\/\//, '')}`, qr: await QRCode.toDataURL(url, { width: 360, margin: 1 }) });
  }));

  // ---------------- SUIVI PAR CLASSE ----------------
  // Les classes sont celles du module Séance (communes à tous les profs) ;
  // un prof ne voit que ses propres parties, l'admin les voit toutes.
  const isAdmin = (req) => req.session.role === 'admin';

  router.get('/classes', route(async (req, res) => {
    res.json(await all(`SELECT c.id, c.name,
        (SELECT COUNT(*) FROM students s WHERE s.class_id = c.id)::int AS student_count,
        (SELECT COUNT(*) FROM quiz_games g WHERE g.class_id = c.id AND (g.owner_id = $1 OR $2))::int AS game_count,
        (SELECT MAX(g.created_at) FROM quiz_games g WHERE g.class_id = c.id AND (g.owner_id = $1 OR $2)) AS last_game_at
      FROM classes c ORDER BY c.name`, [req.session.userId, isAdmin(req)]));
  }));

  async function classReport(req, classId) {
    const cls = await one('SELECT id, name FROM classes WHERE id = $1', [asId(classId)]);
    if (!cls) return null;
    const students = await all('SELECT id, first_name, last_name FROM students WHERE class_id = $1 ORDER BY last_name, first_name', [cls.id]);
    const games = await all(`SELECT id, title, pin, mode, pacing, status, created_at, deadline, questions
                             FROM quiz_games WHERE class_id = $1 AND (owner_id = $2 OR $3) ORDER BY created_at`,
    [cls.id, req.session.userId, isAdmin(req)]);
    const gameIds = games.map((g) => g.id);
    const players = gameIds.length ? await all('SELECT id, game_id, student_id, score, finished, current_index FROM quiz_players WHERE game_id = ANY($1)', [gameIds]) : [];
    const answers = gameIds.length ? await all('SELECT player_id, question_index, ratio FROM quiz_answers WHERE game_id = ANY($1)', [gameIds]) : [];
    const ratioByPlayer = new Map();
    for (const a of answers) {
      if (!ratioByPlayer.has(a.player_id)) ratioByPlayer.set(a.player_id, new Map());
      ratioByPlayer.get(a.player_id).set(a.question_index, a.ratio);
    }
    const cols = games.map((g) => {
      const gradedIdx = g.questions.map((q, i) => (isGraded(q) ? i : -1)).filter((i) => i >= 0);
      const ranked = withRanks(players.filter((p) => p.game_id === g.id), (p) => p.score);
      const cells = new Map();
      for (const p of ranked) {
        if (!p.student_id) continue;
        const r = ratioByPlayer.get(p.id) || new Map();
        const success = gradedIdx.length ? Math.round((100 * gradedIdx.reduce((s, i) => s + (r.get(i) || 0), 0)) / gradedIdx.length) : null;
        cells.set(p.student_id, { score: p.score, rank: p.rank, of: ranked.length, success, finished: g.pacing === 'host' ? g.status === 'ended' : p.finished,
          progress: g.pacing === 'host' ? null : `${p.current_index}/${g.questions.length}` });
      }
      const vals = [...cells.values()].map((c) => c.success).filter((v) => v !== null);
      return { game: { id: g.id, title: g.title, pin: g.pin, mode: g.mode, pacing: g.pacing, status: g.status, created_at: g.created_at, deadline: g.deadline,
        question_count: g.questions.length, participants: cells.size, avg_success: vals.length ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length) : null }, cells };
    });
    const rows = students.map((s) => {
      const results = cols.map((c) => c.cells.get(s.id) || null);
      const done = results.filter(Boolean);
      const succ = done.map((r) => r.success).filter((v) => v !== null);
      return { id: s.id, name: studentName(s), first_name: s.first_name, last_name: s.last_name, results,
        played: done.length, avg_success: succ.length ? Math.round(succ.reduce((a, b) => a + b, 0) / succ.length) : null };
    });
    return { class: { id: cls.id, name: cls.name, student_count: students.length }, games: cols.map((c) => c.game), students: rows };
  }

  router.get('/classes/:id/report', route(async (req, res) => {
    const r = await classReport(req, req.params.id);
    if (!r) return res.status(404).json({ error: 'Classe introuvable.' });
    res.json(r);
  }));

  router.get('/classes/:id/report.csv', route(async (req, res) => {
    const r = await classReport(req, req.params.id);
    if (!r) return res.status(404).json({ error: 'Classe introuvable.' });
    const header = ['nom', 'prenom', 'quiz_joues', 'reussite_moyenne_%'];
    r.games.forEach((g, i) => header.push(`Quiz${i + 1} ${g.title} (${new Date(g.created_at).toLocaleDateString('fr-FR')}) reussite_%`, `Quiz${i + 1}_score`));
    const out = [header];
    for (const s of r.students) {
      const line = [s.last_name, s.first_name, s.played, s.avg_success ?? ''];
      s.results.forEach((c) => line.push(c ? (c.success ?? '') : 'absent', c ? c.score : ''));
      out.push(line);
    }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="suivi-${slug(r.class.name)}.csv"`);
    res.send(fmt.stringifyCsv(out));
  }));

  router.delete('/games/:id', route(async (req, res) => {
    const g = await ownedGame(req, req.params.id);
    if (!g) return res.status(404).json({ error: 'Partie introuvable.' });
    if (g.status !== 'ended') return res.status(400).json({ error: 'Clôture la partie avant de la supprimer.' });
    await query('DELETE FROM quiz_games WHERE id = $1', [g.id]);
    res.json({ ok: true });
  }));

  return router;
}

module.exports = { createQuizLibrary };
