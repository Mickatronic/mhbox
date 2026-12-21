// Quorio, arcade communautaire (REST /api/arcade/*) :
//  thèmes, questionnaires écrits par les joueurs, défis solo chronométrés côté serveur,
//  classements (semaine, mois, tout temps, fast run, général), profils, niveaux, fil d'activité,
//  modération par les profs (officialiser, experts, suppression).
const express = require('express');
const { query, one, all, tx, asId, isUniqueViolation } = require('../db');
const { requireUser, requireStaff, isStaffRole, publicUser } = require('../accounts');
const { withRanks } = require('../room');
const S = require('../shared/scoring');
const fmt = require('./format');
const P = require('./progress');
const { levelInfo, themeLevelInfo, streakOf } = P;

const route = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const COLOR_RE = /^#[0-9a-fA-F]{6}$/;
// Identité visuelle des thèmes : catégorie (pour ranger l'arcade) et motif de fond de la bannière.
const CATEGORIES = [
  ['sciences', '🔬', 'Sciences'], ['histoire-geo', '🌍', 'Histoire & géo'], ['culture', '🎭', 'Arts & culture'],
  ['divertissement', '🎬', 'Cinéma, musique & jeux'], ['sport', '⚽', 'Sport'], ['tech', '💻', 'Tech & numérique'],
  ['langues', '🗣️', 'Langues'], ['nature', '🌱', 'Nature & animaux'], ['scolaire', '📚', 'Scolaire'], ['divers', '✨', 'Divers'],
].map(([key, icon, label]) => ({ key, icon, label }));
const PATTERNS = ['dots', 'grid', 'diagonal', 'waves', 'emoji', 'confetti'];
const IMPORT_CHUNK = 50; // questions par questionnaire : un gros fichier importé est découpé
const LATE_GRACE_MS = 2500;
const isStaff = (req) => Boolean(req.session && isStaffRole(req.session.role));
const me = (req) => (req.session && req.session.userId) || null;

function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

// Bilan des duels d'un joueur (victoires, défaites, égalités), éventuellement sur un thème.
async function duelRecord(userId, themeId = null) {
  return one(`SELECT COUNT(*) FILTER (WHERE p.outcome = 'win') AS wins, COUNT(*) FILTER (WHERE p.outcome = 'loss') AS losses,
                COUNT(*) FILTER (WHERE p.outcome = 'draw') AS draws
              FROM duel_players p JOIN duels d ON d.id = p.duel_id
              WHERE p.user_id = $1 AND p.kind = 'human' AND ($2::int IS NULL OR d.theme_id = $2)`, [userId, themeId]);
}

const PERIOD_SQL = {
  week: "AND ca.completed_at >= date_trunc('week', now())",
  month: "AND ca.completed_at >= date_trunc('month', now())",
  all: '',
};

async function canEditQuestionnaire(req, qn) {
  return qn && (qn.created_by === me(req) || isStaff(req));
}

function createArcade() {
  const router = express.Router();
  router.use(express.json({ limit: '1mb' }));

  // =================================================================
  // ACCUEIL : mes stats, fil d'activité, classement général
  // =================================================================
  router.get('/me', requireUser, route(async (req, res) => {
    const u = await one('SELECT * FROM users WHERE id = $1', [me(req)]);
    if (!u) return res.status(401).json({ error: 'auth_required' });
    const s = await one(`SELECT COALESCE(SUM(score), 0) AS xp, COUNT(*) AS attempts,
                           COALESCE(SUM(correct_count), 0) AS correct, COALESCE(SUM(question_count), 0) AS answered
                         FROM challenge_attempts WHERE user_id = $1 AND status = 'completed'`, [u.id]);
    const week = await one(`SELECT COALESCE(SUM(score), 0) AS xp FROM challenge_attempts
                            WHERE user_id = $1 AND status = 'completed' AND completed_at >= date_trunc('week', now())`, [u.id]);
    res.json({ ...publicUser(u), ...levelInfo(s.xp), attempts: s.attempts, accuracy: s.answered ? Math.round((100 * s.correct) / s.answered) : null,
      weekXp: week.xp, streak: await streakOf(u.id), duels: await duelRecord(u.id),
      achievements: (await P.listFor(u.id)).filter((a) => a.unlocked_at).length, achievements_total: P.ACHIEVEMENTS.length });
  }));

  router.get('/feed', route(async (req, res) => {
    const rows = await all(`
      (SELECT 'challenge' AS kind, ca.completed_at AS at, u.username, u.avatar, u.color, t.id AS theme_id, t.name AS theme_name, t.icon, t.color AS theme_color,
              ca.score, ca.correct_count, ca.question_count, NULL AS title
         FROM challenge_attempts ca JOIN users u ON u.id = ca.user_id JOIN themes t ON t.id = ca.theme_id
        WHERE ca.status = 'completed' AND ca.kind = 'solo' ORDER BY ca.completed_at DESC LIMIT 25)
      UNION ALL
      (SELECT CASE WHEN w.outcome = 'draw' THEN 'duel_draw' ELSE 'duel' END, d.created_at, u.username, u.avatar, u.color, t.id, t.name, t.icon, t.color,
              w.score, l.score, d.question_count, CASE l.kind WHEN 'ghost' THEN '👻 ' || l.name WHEN 'bot' THEN '🤖 ' || l.name ELSE l.name END
         FROM duels d JOIN duel_players w ON w.duel_id = d.id JOIN duel_players l ON l.duel_id = d.id AND l.seat <> w.seat
         JOIN users u ON u.id = w.user_id JOIN themes t ON t.id = d.theme_id
        WHERE w.kind = 'human' AND (w.outcome = 'win' OR (w.outcome = 'draw' AND w.seat = 0)) ORDER BY d.created_at DESC LIMIT 15)
      UNION ALL
      (SELECT 'questionnaire', q.created_at, u.username, u.avatar, u.color, t.id, t.name, t.icon, t.color, NULL, NULL,
              (SELECT COUNT(*)::int FROM questionnaire_questions WHERE questionnaire_id = q.id), q.title
         FROM questionnaires q JOIN users u ON u.id = q.created_by JOIN themes t ON t.id = q.theme_id
        WHERE q.status = 'approved' ORDER BY COALESCE(q.reviewed_at, q.created_at) DESC LIMIT 15)
      UNION ALL
      (SELECT 'theme', t.created_at, u.username, u.avatar, u.color, t.id, t.name, t.icon, t.color, NULL, NULL, NULL, NULL
         FROM themes t JOIN users u ON u.id = t.created_by ORDER BY t.created_at DESC LIMIT 10)
      ORDER BY at DESC LIMIT 30`);
    res.json(rows);
  }));

  router.get('/leaderboard', route(async (req, res) => {
    const period = PERIOD_SQL[req.query.period] !== undefined ? req.query.period : 'all';
    const rows = await all(`SELECT u.id, u.username, u.avatar, u.color, SUM(ca.score)::int AS xp, COUNT(*)::int AS attempts
                            FROM challenge_attempts ca JOIN users u ON u.id = ca.user_id
                            WHERE ca.status = 'completed' ${PERIOD_SQL[period]}
                            GROUP BY u.id ORDER BY xp DESC LIMIT 100`);
    // Le niveau dépend de l'XP totale, pas de celle de la période.
    const totals = new Map((await all(`SELECT user_id, SUM(score)::int AS xp FROM challenge_attempts WHERE status = 'completed' AND user_id = ANY($1) GROUP BY user_id`,
      [rows.map((r) => r.id)])).map((r) => [r.user_id, r.xp]));
    res.json(withRanks(rows.map((r) => ({ ...r, level: levelInfo(totals.get(r.id) || 0).level })), (r) => r.xp).slice(0, 50));
  }));

  // =================================================================
  // THÈMES
  // =================================================================
  router.get('/meta', route(async (req, res) => {
    const pending = isStaff(req) ? (await one("SELECT COUNT(*) AS n FROM questionnaires WHERE status = 'pending'")).n : null;
    res.json({ categories: CATEGORIES, patterns: PATTERNS, pending_reviews: pending });
  }));

  router.get('/themes', route(async (req, res) => {
    const uid = me(req);
    res.json(await all(`
      SELECT t.id, t.name, t.description, t.icon, t.color, t.category, t.pattern, t.created_at,
        (SELECT COUNT(*) FROM questionnaire_questions qq JOIN questionnaires q ON q.id = qq.questionnaire_id WHERE q.theme_id = t.id AND q.status = 'approved') AS question_count,
        (SELECT COUNT(*) FROM questionnaires q WHERE q.theme_id = t.id AND q.status = 'approved') AS questionnaire_count,
        (SELECT COUNT(*) FROM questionnaires q WHERE q.theme_id = t.id AND q.is_official AND q.status = 'approved') AS official_count,
        (SELECT COUNT(DISTINCT user_id) FROM challenge_attempts ca WHERE ca.theme_id = t.id AND ca.status = 'completed') AS player_count,
        (SELECT COUNT(*) FROM challenge_attempts ca WHERE ca.theme_id = t.id AND ca.status = 'completed' AND ca.completed_at > now() - interval '7 days') AS recent_plays,
        CASE WHEN $1::int IS NULL THEN NULL ELSE
          (SELECT COUNT(*) FROM user_seen_questions s JOIN questionnaire_questions qq ON qq.id = s.question_id
             JOIN questionnaires q ON q.id = qq.questionnaire_id WHERE q.theme_id = t.id AND q.status = 'approved' AND s.user_id = $1) END AS seen_count,
        CASE WHEN $1::int IS NULL THEN NULL ELSE
          (SELECT MAX(score) FROM challenge_attempts ca WHERE ca.theme_id = t.id AND ca.user_id = $1 AND ca.status = 'completed') END AS my_best
      FROM themes t ORDER BY recent_plays DESC, question_count DESC, lower(t.name)`, [uid]));
  }));

  router.post('/themes', requireUser, route(async (req, res) => {
    const { name, description, icon, color, category, pattern } = req.body || {};
    const n = String(name || '').trim().slice(0, 60);
    if (n.length < 2) return res.status(400).json({ error: 'Donne un nom au thème (2 caractères minimum).' });
    try {
      const t = await one('INSERT INTO themes (name, description, icon, color, created_by, category, pattern) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *',
        [n, String(description || '').slice(0, 300), String(icon || '✨').slice(0, 8) || '✨', COLOR_RE.test(color || '') ? color : '#3D4BFF', me(req),
          CATEGORIES.some((c) => c.key === category) ? category : 'divers', PATTERNS.includes(pattern) ? pattern : 'dots']);
      res.status(201).json(t);
    } catch (e) {
      if (!isUniqueViolation(e)) throw e;
      res.status(409).json({ error: 'Ce thème existe déjà.' });
    }
  }));

  router.get('/themes/:id', route(async (req, res) => {
    const t = await one(`SELECT t.*, u.username AS creator FROM themes t LEFT JOIN users u ON u.id = t.created_by WHERE t.id = $1`, [asId(req.params.id)]);
    if (!t) return res.status(404).json({ error: 'Thème introuvable.' });
    const uid = me(req);
    // Les questionnaires en attente ou refusés ne sont visibles que de leur auteur et des profs.
    const questionnaires = await all(`SELECT q.id, q.title, q.is_official, q.status, q.review_note, q.created_at, q.created_by, u.username AS author, u.avatar AS author_avatar,
                                        (SELECT COUNT(*) FROM questionnaire_questions WHERE questionnaire_id = q.id) AS question_count
                                      FROM questionnaires q LEFT JOIN users u ON u.id = q.created_by
                                      WHERE q.theme_id = $1 AND (q.status = 'approved' OR q.created_by = $2 OR $3)
                                      ORDER BY (q.status = 'approved') DESC, q.is_official DESC, q.created_at DESC`, [t.id, uid, isStaff(req)]);
    const experts = await all(`SELECT u.id, u.username, u.avatar, u.color, e.tagged_by FROM theme_experts e JOIN users u ON u.id = e.user_id
                               WHERE e.theme_id = $1 ORDER BY e.tagged_by DESC, lower(u.username)`, [t.id]);
    const questionCount = questionnaires.filter((q) => q.status === 'approved').reduce((s, q) => s + q.question_count, 0);
    const stats = await one(`SELECT COUNT(*) AS plays, COUNT(DISTINCT user_id) AS players FROM challenge_attempts WHERE theme_id = $1 AND status = 'completed'`, [t.id]);
    let mine = null;
    if (uid) {
      const m = await one(`SELECT COUNT(*) AS attempts, COALESCE(SUM(score), 0) AS xp, MAX(score) AS best FROM challenge_attempts
                           WHERE theme_id = $1 AND user_id = $2 AND status = 'completed'`, [t.id, uid]);
      const seen = await one(`SELECT COUNT(*) AS n FROM user_seen_questions s JOIN questionnaire_questions qq ON qq.id = s.question_id
                              JOIN questionnaires q ON q.id = qq.questionnaire_id WHERE q.theme_id = $1 AND q.status = 'approved' AND s.user_id = $2`, [t.id, uid]);
      const inProgress = await one(`SELECT id, current_index, question_count FROM challenge_attempts
                                    WHERE theme_id = $1 AND user_id = $2 AND status = 'in_progress' ORDER BY started_at DESC LIMIT 1`, [t.id, uid]);
      mine = { ...m, level: themeLevelInfo(m.xp), seen: seen.n, coverage: questionCount ? Math.round((100 * seen.n) / questionCount) : 0, in_progress: inProgress,
        duels: await duelRecord(uid, t.id) };
    }
    res.json({ ...t, question_count: questionCount, plays: stats.plays, players: stats.players, questionnaires, experts, mine,
      can_edit: Boolean(uid && (t.created_by === uid || isStaff(req))), can_moderate: isStaff(req) });
  }));

  router.put('/themes/:id', requireUser, route(async (req, res) => {
    const t = await one('SELECT * FROM themes WHERE id = $1', [asId(req.params.id)]);
    if (!t) return res.status(404).json({ error: 'Thème introuvable.' });
    if (t.created_by !== me(req) && !isStaff(req)) return res.status(403).json({ error: 'Seul le créateur du thème ou un prof peut le modifier.' });
    const { name, description, icon, color, category, pattern } = req.body || {};
    try {
      res.json(await one('UPDATE themes SET name = $1, description = $2, icon = $3, color = $4, category = $5, pattern = $6 WHERE id = $7 RETURNING *', [
        String(name === undefined ? t.name : name).trim().slice(0, 60) || t.name,
        String(description === undefined ? t.description : description).slice(0, 300),
        String(icon || t.icon).slice(0, 8), COLOR_RE.test(color || '') ? color : t.color,
        CATEGORIES.some((c) => c.key === category) ? category : t.category, PATTERNS.includes(pattern) ? pattern : t.pattern, t.id]));
    } catch (e) {
      if (!isUniqueViolation(e)) throw e;
      res.status(409).json({ error: 'Ce thème existe déjà.' });
    }
  }));

  router.delete('/themes/:id', requireStaff, route(async (req, res) => {
    const r = await query('DELETE FROM themes WHERE id = $1', [asId(req.params.id)]);
    if (!r.rowCount) return res.status(404).json({ error: 'Thème introuvable.' });
    res.json({ ok: true });
  }));

  router.get('/themes/:id/leaderboard', route(async (req, res) => {
    const themeId = asId(req.params.id);
    const period = req.query.period;
    let rows;
    if (period === 'level') {
      // Niveaux du thème : XP cumulée de chacun dans ce thème (défis et duels), tout temps.
      rows = await all(`SELECT ca.user_id AS id, u.username, u.avatar, u.color, SUM(ca.score)::int AS xp, COUNT(*)::int AS attempts
                        FROM challenge_attempts ca JOIN users u ON u.id = ca.user_id
                        WHERE ca.theme_id = $1 AND ca.status = 'completed' GROUP BY ca.user_id, u.id ORDER BY xp DESC`, [themeId]);
      rows = withRanks(rows.map((r) => { const l = themeLevelInfo(r.xp); return { ...r, level: l.level, title: l.title }; }), (r) => r.xp);
    } else if (period === 'fast') {
      // Fast run : uniquement les défis sans faute d'au moins 5 questions, sinon cliquer au hasard suffirait.
      rows = await all(`SELECT DISTINCT ON (ca.user_id) ca.user_id AS id, u.username, u.avatar, u.color, ca.duration_ms, ca.score, ca.question_count, ca.completed_at
                        FROM challenge_attempts ca JOIN users u ON u.id = ca.user_id
                        WHERE ca.theme_id = $1 AND ca.status = 'completed' AND ca.correct_count = ca.question_count AND ca.question_count >= 5
                        ORDER BY ca.user_id, ca.duration_ms ASC`, [themeId]);
      rows = withRanks(rows, (r) => -r.duration_ms);
    } else {
      const p = PERIOD_SQL[period] !== undefined ? period : 'all';
      rows = await all(`SELECT DISTINCT ON (ca.user_id) ca.user_id AS id, u.username, u.avatar, u.color, ca.score, ca.duration_ms, ca.correct_count, ca.question_count, ca.completed_at
                        FROM challenge_attempts ca JOIN users u ON u.id = ca.user_id
                        WHERE ca.theme_id = $1 AND ca.status = 'completed' ${PERIOD_SQL[p]}
                        ORDER BY ca.user_id, ca.score DESC, ca.duration_ms ASC`, [themeId]);
      rows = withRanks(rows, (r) => r.score);
    }
    const uid = me(req);
    res.json({ top: rows.slice(0, 20), me: uid ? rows.find((r) => r.id === uid) || null : null, total: rows.length });
  }));

  // ---- Experts (modération) ----
  router.post('/themes/:id/experts', requireStaff, route(async (req, res) => {
    const u = await one('SELECT id, username FROM users WHERE lower(username) = lower($1)', [String((req.body || {}).username || '').trim()]);
    if (!u) return res.status(404).json({ error: 'Aucun joueur avec ce pseudo.' });
    const t = await one('SELECT id FROM themes WHERE id = $1', [asId(req.params.id)]);
    if (!t) return res.status(404).json({ error: 'Thème introuvable.' });
    await query(`INSERT INTO theme_experts (user_id, theme_id, tagged_by) VALUES ($1, $2, 'staff')
                 ON CONFLICT (user_id, theme_id) DO UPDATE SET tagged_by = 'staff'`, [u.id, t.id]);
    res.status(201).json({ ok: true, user: u });
  }));

  router.delete('/themes/:id/experts/:userId', requireStaff, route(async (req, res) => {
    await query('DELETE FROM theme_experts WHERE theme_id = $1 AND user_id = $2', [asId(req.params.id), asId(req.params.userId)]);
    res.json({ ok: true });
  }));

  // =================================================================
  // QUESTIONNAIRES COMMUNAUTAIRES (types notés uniquement)
  // =================================================================
  function parseCommunityQuestions(list) {
    if (!Array.isArray(list) || !list.length) throw new Error('Ajoute au moins une question.');
    if (list.length > 50) throw new Error('50 questions au maximum par questionnaire.');
    return list.map((raw, i) => {
      try {
        const { data, time_limit } = fmt.parseQuestion(raw);
        if (!S.isGraded(data)) throw new Error('type non noté, impossible dans un défi');
        return { data, time_limit: Math.min(60, time_limit) };
      } catch (e) { throw new Error(`Question ${i + 1} : ${e.message}`); }
    });
  }

  async function saveQuestions(client, qnId, parsed) {
    // Les questions existantes sont mises à jour sur place (on garde leur id : « déjà vue » et
    // historique restent valables), les nouvelles sont ajoutées, les autres supprimées.
    const existing = (await client.query('SELECT id FROM questionnaire_questions WHERE questionnaire_id = $1 ORDER BY position', [qnId])).rows;
    for (let i = 0; i < parsed.length; i++) {
      const p = parsed[i];
      if (existing[i]) {
        await client.query('UPDATE questionnaire_questions SET position = $1, data = $2, time_limit = $3 WHERE id = $4',
          [i, JSON.stringify(p.data), p.time_limit, existing[i].id]);
      } else {
        await client.query('INSERT INTO questionnaire_questions (questionnaire_id, position, data, time_limit) VALUES ($1, $2, $3, $4)',
          [qnId, i, JSON.stringify(p.data), p.time_limit]);
      }
    }
    const extra = existing.slice(parsed.length).map((r) => r.id);
    if (extra.length) await client.query('DELETE FROM questionnaire_questions WHERE id = ANY($1)', [extra]);
  }

  // Crée un questionnaire : validé d'office pour un prof ou l'admin (qui devient expert du thème),
  // en attente de validation pour un joueur.
  async function createQuestionnaire(client, req, themeId, title, parsed) {
    const status = isStaff(req) ? 'approved' : 'pending';
    const row = (await client.query(`INSERT INTO questionnaires (theme_id, created_by, title, status, reviewed_by, reviewed_at)
                                     VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
    [themeId, me(req), title, status, status === 'approved' ? me(req) : null, status === 'approved' ? new Date() : null])).rows[0];
    await saveQuestions(client, row.id, parsed);
    if (status === 'approved') {
      await client.query(`INSERT INTO theme_experts (user_id, theme_id, tagged_by) VALUES ($1, $2, 'auto') ON CONFLICT DO NOTHING`, [me(req), themeId]);
    }
    return row;
  }

  router.get('/questionnaires/mine', requireUser, route(async (req, res) => {
    res.json(await all(`SELECT q.id, q.title, q.is_official, q.status, q.review_note, q.reviewed_at, q.created_at, q.theme_id, t.name AS theme_name, t.icon, t.color,
                          (SELECT COUNT(*) FROM questionnaire_questions WHERE questionnaire_id = q.id) AS question_count,
                          (SELECT COUNT(*) FROM challenge_answers ca JOIN questionnaire_questions qq ON qq.id = ca.question_id WHERE qq.questionnaire_id = q.id) AS times_answered
                        FROM questionnaires q JOIN themes t ON t.id = q.theme_id WHERE q.created_by = $1 ORDER BY q.created_at DESC`, [me(req)]));
  }));

  // Questions complètes (avec les réponses) : réservées à l'auteur et aux profs.
  router.get('/questionnaires/:id', requireUser, route(async (req, res) => {
    const qn = await one(`SELECT q.*, t.name AS theme_name, u.username AS author FROM questionnaires q
                          JOIN themes t ON t.id = q.theme_id LEFT JOIN users u ON u.id = q.created_by WHERE q.id = $1`, [asId(req.params.id)]);
    if (!qn) return res.status(404).json({ error: 'Questionnaire introuvable.' });
    if (!(await canEditQuestionnaire(req, qn))) return res.status(403).json({ error: 'Réservé à l\'auteur et aux profs.' });
    const rows = await all('SELECT data, time_limit FROM questionnaire_questions WHERE questionnaire_id = $1 ORDER BY position', [qn.id]);
    res.json({ ...qn, questions: rows.map(fmt.toEditable) });
  }));

  router.post('/questionnaires', requireUser, route(async (req, res) => {
    const { theme_id, title, questions } = req.body || {};
    const t = await one('SELECT id FROM themes WHERE id = $1', [asId(theme_id)]);
    if (!t) return res.status(404).json({ error: 'Thème introuvable.' });
    const ttl = String(title || '').trim().slice(0, 100);
    if (!ttl) return res.status(400).json({ error: 'Donne un titre au questionnaire.' });
    let parsed;
    try { parsed = parseCommunityQuestions(questions); } catch (e) { return res.status(400).json({ error: e.message }); }
    const qn = await tx((client) => createQuestionnaire(client, req, t.id, ttl, parsed));
    res.status(201).json({ ...qn, achievements: qn.status === 'approved' ? await P.evaluate(me(req)) : [] });
  }));

  router.put('/questionnaires/:id', requireUser, route(async (req, res) => {
    const qn = await one('SELECT * FROM questionnaires WHERE id = $1', [asId(req.params.id)]);
    if (!qn) return res.status(404).json({ error: 'Questionnaire introuvable.' });
    if (!(await canEditQuestionnaire(req, qn))) return res.status(403).json({ error: 'Réservé à l\'auteur et aux profs.' });
    const { title, questions } = req.body || {};
    let parsed;
    try { parsed = parseCommunityQuestions(questions); } catch (e) { return res.status(400).json({ error: e.message }); }
    // Un joueur qui modifie son questionnaire le renvoie en validation ; un prof le garde validé.
    // (Un prof qui corrige le questionnaire d'un joueur ne change pas son statut : il le valide à part.)
    const status = !isStaff(req) ? 'pending' : qn.created_by === me(req) ? 'approved' : qn.status;
    await tx(async (client) => {
      await client.query(`UPDATE questionnaires SET title = $1, status = $2,
                            submitted_at = CASE WHEN $2 = 'pending' AND status <> 'pending' THEN now() ELSE submitted_at END WHERE id = $3`,
      [String(title || qn.title).trim().slice(0, 100) || qn.title, status, qn.id]);
      await saveQuestions(client, qn.id, parsed);
    });
    res.json({ ok: true, status });
  }));

  router.delete('/questionnaires/:id', requireUser, route(async (req, res) => {
    const qn = await one('SELECT * FROM questionnaires WHERE id = $1', [asId(req.params.id)]);
    if (!qn) return res.status(404).json({ error: 'Questionnaire introuvable.' });
    if (!(await canEditQuestionnaire(req, qn))) return res.status(403).json({ error: 'Réservé à l\'auteur et aux profs.' });
    await query('DELETE FROM questionnaires WHERE id = $1', [qn.id]);
    res.json({ ok: true });
  }));

  router.patch('/questionnaires/:id/official', requireStaff, route(async (req, res) => {
    const cur = await one('SELECT status FROM questionnaires WHERE id = $1', [asId(req.params.id)]);
    if (!cur) return res.status(404).json({ error: 'Questionnaire introuvable.' });
    if (cur.status !== 'approved') return res.status(409).json({ error: 'Valide d\'abord ce questionnaire.' });
    const r = await one('UPDATE questionnaires SET is_official = $1 WHERE id = $2 RETURNING id, is_official', [Boolean((req.body || {}).is_official), asId(req.params.id)]);
    const author = await one('SELECT created_by FROM questionnaires WHERE id = $1', [r.id]);
    if (r.is_official && author && author.created_by) await P.evaluate(author.created_by);
    res.json(r);
  }));

  // ---- Validation des contributions (profs et admin) ----
  router.get('/moderation', requireStaff, route(async (req, res) => {
    const list = await all(`SELECT q.id, q.title, q.submitted_at, q.created_at, q.theme_id, t.name AS theme_name, t.icon, t.color,
                              u.username AS author, u.avatar AS author_avatar, u.color AS author_color,
                              (SELECT COUNT(*) FROM questionnaires o WHERE o.created_by = q.created_by AND o.status = 'approved') AS author_approved
                            FROM questionnaires q JOIN themes t ON t.id = q.theme_id LEFT JOIN users u ON u.id = q.created_by
                            WHERE q.status = 'pending' ORDER BY q.submitted_at`);
    for (const q of list) {
      q.questions = (await all('SELECT data, time_limit FROM questionnaire_questions WHERE questionnaire_id = $1 ORDER BY position', [q.id]))
        .map((r) => ({ ...fmt.toEditable(r), answer: S.correctAnswerDisplay(r.data), typeLabel: S.TYPE_LABELS[r.data.type] }));
    }
    const recent = await all(`SELECT q.id, q.title, q.status, q.review_note, q.reviewed_at, t.name AS theme_name, t.icon, u.username AS author, r.username AS reviewer
                              FROM questionnaires q JOIN themes t ON t.id = q.theme_id LEFT JOIN users u ON u.id = q.created_by
                              LEFT JOIN users r ON r.id = q.reviewed_by
                              WHERE q.reviewed_at IS NOT NULL AND q.reviewed_by IS DISTINCT FROM q.created_by -- pas les validations d'office
                              ORDER BY q.reviewed_at DESC LIMIT 10`);
    res.json({ pending: list, recent });
  }));

  router.post('/questionnaires/:id/review', requireStaff, route(async (req, res) => {
    const { decision, note } = req.body || {};
    if (!['approve', 'reject'].includes(decision)) return res.status(400).json({ error: 'Décision attendue : approve ou reject.' });
    const msg = String(note || '').trim().slice(0, 500);
    if (decision === 'reject' && !msg) return res.status(400).json({ error: 'Explique à l\'auteur pourquoi le questionnaire est refusé.' });
    const qn = await one('SELECT * FROM questionnaires WHERE id = $1', [asId(req.params.id)]);
    if (!qn) return res.status(404).json({ error: 'Questionnaire introuvable.' });
    const status = decision === 'approve' ? 'approved' : 'rejected';
    await tx(async (client) => {
      await client.query('UPDATE questionnaires SET status = $1, review_note = $2, reviewed_by = $3, reviewed_at = now() WHERE id = $4', [status, msg, me(req), qn.id]);
      // L'auteur d'un questionnaire validé devient expert du thème.
      if (status === 'approved' && qn.created_by) {
        await client.query(`INSERT INTO theme_experts (user_id, theme_id, tagged_by) VALUES ($1, $2, 'auto') ON CONFLICT DO NOTHING`, [qn.created_by, qn.theme_id]);
      }
    });
    if (status === 'approved' && qn.created_by) await P.evaluate(qn.created_by);
    res.json({ ok: true, status });
  }));

  // ---- Import (JSON MHBox / ancien Quorio, ou CSV) et export d'un questionnaire ----
  // Corps : { format: 'json' | 'csv', content, title? }. Un fichier de plus de 50 questions est découpé
  // en plusieurs questionnaires ; les types non notés (nuage de mots, question ouverte) sont ignorés.
  router.post('/themes/:id/import', requireUser, route(async (req, res) => {
    const t = await one('SELECT id FROM themes WHERE id = $1', [asId(req.params.id)]);
    if (!t) return res.status(404).json({ error: 'Thème introuvable.' });
    const { format, content } = req.body || {};
    let title = String((req.body || {}).title || '').trim();
    const parsed = []; let skipped = 0;
    try {
      let raw;
      if (format === 'csv') raw = fmt.csvToQuestions(String(content || ''));
      else {
        const data = typeof content === 'string' ? JSON.parse(content) : content;
        if (!data || typeof data !== 'object') throw new Error('JSON invalide');
        raw = Array.isArray(data) ? data : data.questions;
        if (!Array.isArray(data) && data.title) title = String(data.title).trim();
      }
      if (!Array.isArray(raw) || !raw.length) throw new Error('aucune question trouvée');
      if (raw.length > 500) throw new Error('500 questions au maximum par fichier');
      raw.forEach((r, i) => {
        const q = fmt.fromQuorio(r);
        if (q && ['nuage_mots', 'question_ouverte'].includes(q.type)) { skipped++; return; }
        try {
          const p = fmt.parseQuestion(q);
          parsed.push({ data: p.data, time_limit: Math.min(60, p.time_limit) });
        } catch (e) { throw new Error(`question ${i + 1} : ${e.message}`); }
      });
      if (!parsed.length) throw new Error('aucune question notée (QCM, vrai/faux, texte, curseur, puzzle, association)');
    } catch (e) {
      return res.status(400).json({ error: `Fichier invalide : ${e.message}` });
    }
    title = (title || 'Questionnaire importé').slice(0, 90);
    const parts = [];
    for (let i = 0; i < parsed.length; i += IMPORT_CHUNK) parts.push(parsed.slice(i, i + IMPORT_CHUNK));
    const created = await tx(async (client) => {
      const out = [];
      for (let k = 0; k < parts.length; k++) {
        out.push(await createQuestionnaire(client, req, t.id, parts.length > 1 ? `${title} (${k + 1}/${parts.length})` : title, parts[k]));
      }
      return out;
    });
    res.status(201).json({
      questionnaires: created.map((q) => ({ id: q.id, title: q.title, status: q.status })), question_count: parsed.length, skipped,
      status: created[0].status, achievements: created[0].status === 'approved' ? await P.evaluate(me(req)) : [],
    });
  }));

  router.get('/questionnaires/:id/export', requireUser, route(async (req, res) => {
    const qn = await one('SELECT * FROM questionnaires WHERE id = $1', [asId(req.params.id)]);
    if (!qn) return res.status(404).json({ error: 'Questionnaire introuvable.' });
    if (!(await canEditQuestionnaire(req, qn))) return res.status(403).json({ error: 'Réservé à l\'auteur et aux profs.' });
    const rows = await all('SELECT data, time_limit FROM questionnaire_questions WHERE questionnaire_id = $1 ORDER BY position', [qn.id]);
    const base = qn.title.replace(/[^\p{L}\p{N} _-]/gu, '').trim().replace(/\s+/g, '_') || 'questionnaire';
    if (req.query.format === 'csv') {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(base)}.csv"`);
      return res.send(fmt.questionsToCsv(rows));
    }
    res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(base)}.json"`);
    res.json({ title: qn.title, questions: rows.map(fmt.toEditable) });
  }));

  // =================================================================
  // DÉFIS SOLO
  // =================================================================
  async function serveQuestion(client, attempt) {
    // Question déjà servie (rechargement de page) : même affichage, le chrono continue.
    if (attempt.current_secret && attempt.current_secret.index === attempt.current_index) {
      return { view: attempt.current_secret.view, time: attempt.current_secret.time, sentAt: Number(attempt.question_sent_at) };
    }
    const qq = (await client.query('SELECT * FROM questionnaire_questions WHERE id = $1', [attempt.question_ids[attempt.current_index]])).rows[0];
    if (!qq) return null; // question supprimée entre-temps
    const prepared = S.prepareQuestion(qq.data);
    const sentAt = Date.now();
    await client.query('UPDATE challenge_attempts SET current_secret = $1, question_sent_at = $2 WHERE id = $3',
      [JSON.stringify({ index: attempt.current_index, secret: prepared.secret, view: prepared.view, time: qq.time_limit }), sentAt, attempt.id]);
    return { view: prepared.view, time: qq.time_limit, sentAt };
  }

  const questionOut = (attempt, served) => ({
    attempt_id: attempt.id, index: attempt.current_index, total: attempt.question_count, score: attempt.score,
    time: served.time, remainingMs: Math.max(0, served.sentAt + served.time * 1000 - Date.now()), ...served.view,
  });

  // Démarre un défi : questions jamais vues d'abord, puis les moins vues.
  router.post('/challenges', requireUser, route(async (req, res) => {
    const b = req.body || {};
    const theme = await one('SELECT * FROM themes WHERE id = $1', [asId(b.theme_id)]);
    if (!theme) return res.status(404).json({ error: 'Thème introuvable.' });
    const count = Math.min(30, Math.max(3, Math.round(Number(b.count) || 7)));
    const qnId = b.questionnaire_id ? asId(b.questionnaire_id) : null;
    const pool = await all(`SELECT qq.id, COALESCE(s.seen_count, 0) AS seen FROM questionnaire_questions qq
                            JOIN questionnaires q ON q.id = qq.questionnaire_id
                            LEFT JOIN user_seen_questions s ON s.question_id = qq.id AND s.user_id = $2
                            WHERE q.theme_id = $1 AND q.status = 'approved' AND ($3::int IS NULL OR q.id = $3)`, [theme.id, me(req), qnId]);
    if (!pool.length) return res.status(400).json({ error: 'Ce thème ne contient encore aucune question. Crée le premier questionnaire !' });
    const unseen = shuffle(pool.filter((p) => p.seen === 0));
    const seen = shuffle(pool.filter((p) => p.seen > 0)).sort((a, b) => a.seen - b.seen);
    const picked = (qnId ? shuffle([...pool]) : [...unseen, ...seen]).slice(0, Math.min(count, pool.length)).map((p) => p.id);

    const out = await tx(async (client) => {
      // Un seul défi en cours par thème : l'ancien est abandonné.
      await client.query("DELETE FROM challenge_attempts WHERE user_id = $1 AND theme_id = $2 AND status = 'in_progress'", [me(req), theme.id]);
      const attempt = (await client.query('INSERT INTO challenge_attempts (user_id, theme_id, question_ids, question_count) VALUES ($1, $2, $3, $4) RETURNING *',
        [me(req), theme.id, picked, picked.length])).rows[0];
      const served = await serveQuestion(client, attempt);
      return questionOut(attempt, served);
    });
    res.status(201).json({ ...out, theme: { id: theme.id, name: theme.name, icon: theme.icon, color: theme.color },
      new_available: unseen.length, fully_explored: unseen.length === 0 });
  }));

  async function lockAttempt(client, req) {
    return (await client.query('SELECT * FROM challenge_attempts WHERE id = $1 AND user_id = $2 FOR UPDATE', [asId(req.params.id), me(req)])).rows[0] || null;
  }

  // Question en cours (reprise après rechargement, ou question suivante après la correction).
  router.get('/challenges/:id/question', requireUser, route(async (req, res) => {
    const out = await tx(async (client) => {
      const a = await lockAttempt(client, req);
      if (!a) return { status: 404, body: { error: 'Défi introuvable.' } };
      if (a.status === 'completed') return { status: 200, body: { completed: true, attempt_id: a.id } };
      const served = await serveQuestion(client, a);
      if (!served) return { status: 410, body: { error: 'Une question de ce défi a été supprimée, relance un défi.' } };
      const theme = (await client.query('SELECT id, name, icon, color FROM themes WHERE id = $1', [a.theme_id])).rows[0];
      return { status: 200, body: { ...questionOut(a, served), theme } };
    });
    res.status(out.status).json(out.body);
  }));

  router.post('/challenges/:id/answer', requireUser, route(async (req, res) => {
    const out = await tx(async (client) => {
      const a = await lockAttempt(client, req);
      if (!a) return { status: 404, body: { error: 'Défi introuvable.' } };
      if (a.status === 'completed') return { status: 409, body: { error: 'Ce défi est terminé.' } };
      const cur = a.current_secret;
      if (!cur || cur.index !== a.current_index) return { status: 409, body: { error: 'Question périmée, recharge la page.' } };
      const qq = (await client.query('SELECT * FROM questionnaire_questions WHERE id = $1', [a.question_ids[a.current_index]])).rows[0];
      if (!qq) return { status: 410, body: { error: 'Question supprimée, relance un défi.' } };
      const elapsed = Math.max(0, Date.now() - Number(a.question_sent_at));
      const late = elapsed > cur.time * 1000 + LATE_GRACE_MS;
      const { isCorrect, ratio } = S.checkAnswer(qq.data, cur.secret, (req.body || {}).submission || {});
      const seenRow = (await client.query('SELECT seen_count FROM user_seen_questions WHERE user_id = $1 AND question_id = $2', [me(req), qq.id])).rows[0];
      const points = late ? 0 : S.onlinePoints(ratio, elapsed, { seenBefore: Boolean(seenRow) });
      const responseMs = Math.min(elapsed, cur.time * 1000);
      const correctText = S.correctAnswerDisplay(qq.data);
      await client.query(`INSERT INTO challenge_answers (attempt_id, question_id, position, question_text, correct_answer, is_correct, ratio, points, response_ms, was_new)
                          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [a.id, qq.id, a.current_index, qq.data.q, correctText, isCorrect && !late, late ? 0 : ratio, points, responseMs, !seenRow]);
      await client.query(`INSERT INTO user_seen_questions (user_id, question_id) VALUES ($1, $2)
                          ON CONFLICT (user_id, question_id) DO UPDATE SET seen_count = user_seen_questions.seen_count + 1, seen_at = now()`, [me(req), qq.id]);
      const nextIndex = a.current_index + 1;
      const completed = nextIndex >= a.question_count;
      const upd = (await client.query(`UPDATE challenge_attempts SET score = score + $1, correct_count = correct_count + $2, new_count = new_count + $3,
                                         current_index = $4, current_secret = NULL, question_sent_at = NULL,
                                         status = CASE WHEN $5 THEN 'completed' ELSE status END,
                                         completed_at = CASE WHEN $5 THEN now() ELSE NULL END,
                                         duration_ms = CASE WHEN $5 THEN (SELECT COALESCE(SUM(response_ms), 0) FROM challenge_answers WHERE attempt_id = $6) ELSE NULL END
                                       WHERE id = $6 RETURNING score`,
      [points, isCorrect && !late ? 1 : 0, seenRow ? 0 : 1, nextIndex, completed, a.id])).rows[0];
      return { status: 200, body: {
        isCorrect: isCorrect && !late, ratio: late ? 0 : ratio, points, late, wasNew: !seenRow, score: upd.score,
        correctText, correctIndexes: S.correctChoiceIndexes(qq.data), completed, index: a.current_index, total: a.question_count,
      }, attemptId: a.id };
    });
    if (out.body && out.body.completed) out.body.achievements = await P.evaluate(me(req), { attemptId: out.attemptId });
    res.status(out.status).json(out.body);
  }));

  router.get('/challenges/:id/result', requireUser, route(async (req, res) => {
    const a = await one(`SELECT ca.*, t.name AS theme_name, t.icon, t.color FROM challenge_attempts ca JOIN themes t ON t.id = ca.theme_id
                         WHERE ca.id = $1 AND ca.user_id = $2`, [asId(req.params.id), me(req)]);
    if (!a) return res.status(404).json({ error: 'Défi introuvable.' });
    const answers = await all('SELECT position, question_text, correct_answer, is_correct, ratio, points, response_ms, was_new FROM challenge_answers WHERE attempt_id = $1 ORDER BY position', [a.id]);
    const { current_secret: _s, question_ids: _q, ...meta } = a;
    if (a.status !== 'completed') return res.json({ ...meta, answers });
    // Rang dans le thème (meilleur score de chacun) et progression de niveau.
    const better = await one(`SELECT COUNT(*) AS n FROM (SELECT user_id, MAX(score) AS best FROM challenge_attempts
                              WHERE theme_id = $1 AND status = 'completed' GROUP BY user_id) b WHERE b.best > $2`, [a.theme_id, a.score]);
    const prevBest = await one(`SELECT MAX(score) AS best FROM challenge_attempts WHERE theme_id = $1 AND user_id = $2 AND status = 'completed' AND id <> $3`,
      [a.theme_id, me(req), a.id]);
    const xp = (await one("SELECT COALESCE(SUM(score), 0) AS xp FROM challenge_attempts WHERE user_id = $1 AND status = 'completed'", [me(req)])).xp;
    const before = levelInfo(xp - a.score);
    const after = levelInfo(xp);
    const total = (await one(`SELECT COUNT(*) AS n FROM questionnaire_questions qq JOIN questionnaires q ON q.id = qq.questionnaire_id WHERE q.theme_id = $1 AND q.status = 'approved'`, [a.theme_id])).n;
    const seen = (await one(`SELECT COUNT(*) AS n FROM user_seen_questions s JOIN questionnaire_questions qq ON qq.id = s.question_id
                             JOIN questionnaires q ON q.id = qq.questionnaire_id WHERE q.theme_id = $1 AND q.status = 'approved' AND s.user_id = $2`, [a.theme_id, me(req)])).n;
    const txp = await P.themeXp(me(req), a.theme_id);
    const themeAfter = themeLevelInfo(txp);
    res.json({ ...meta, answers, theme_rank: better.n + 1, personal_best: prevBest.best === null || a.score > prevBest.best,
      level: after, level_up: after.level > before.level, coverage: total ? Math.round((100 * seen) / total) : 0,
      theme_level: themeAfter, theme_level_up: themeAfter.level > themeLevelInfo(txp - a.score).level,
      achievements: await P.unlockedByAttempt(me(req), a.id) });
  }));

  // =================================================================
  // PROFILS PUBLICS
  // =================================================================
  router.get('/profile/:username', route(async (req, res) => {
    const u = await one('SELECT * FROM users WHERE lower(username) = lower($1)', [String(req.params.username)]);
    if (!u) return res.status(404).json({ error: 'Joueur introuvable.' });
    const s = await one(`SELECT COALESCE(SUM(score), 0) AS xp, COUNT(*) AS attempts, COALESCE(SUM(correct_count), 0) AS correct,
                           COALESCE(SUM(question_count), 0) AS answered FROM challenge_attempts WHERE user_id = $1 AND status = 'completed'`, [u.id]);
    const rankRow = await one(`SELECT COUNT(*) AS n FROM (SELECT user_id, SUM(score) AS xp FROM challenge_attempts WHERE status = 'completed' GROUP BY user_id) x WHERE x.xp > $1`, [s.xp]);
    const themes = await all(`
      SELECT t.id, t.name, t.icon, t.color, SUM(ca.score)::int AS xp, MAX(ca.score) AS best, COUNT(*)::int AS attempts,
        (SELECT COUNT(*) FROM user_seen_questions us JOIN questionnaire_questions qq ON qq.id = us.question_id
           JOIN questionnaires q ON q.id = qq.questionnaire_id WHERE q.theme_id = t.id AND q.status = 'approved' AND us.user_id = $1) AS seen,
        (SELECT COUNT(*) FROM questionnaire_questions qq JOIN questionnaires q ON q.id = qq.questionnaire_id WHERE q.theme_id = t.id AND q.status = 'approved') AS total,
        EXISTS (SELECT 1 FROM theme_experts e WHERE e.theme_id = t.id AND e.user_id = $1) AS expert
      FROM challenge_attempts ca JOIN themes t ON t.id = ca.theme_id
      WHERE ca.user_id = $1 AND ca.status = 'completed' GROUP BY t.id ORDER BY xp DESC`, [u.id]);
    const expertOnly = await all(`SELECT t.id, t.name, t.icon, t.color, e.tagged_by FROM theme_experts e JOIN themes t ON t.id = e.theme_id WHERE e.user_id = $1`, [u.id]);
    const recent = await all(`SELECT ca.id, ca.score, ca.correct_count, ca.question_count, ca.duration_ms, ca.completed_at, t.id AS theme_id, t.name AS theme_name, t.icon, t.color
                              FROM challenge_attempts ca JOIN themes t ON t.id = ca.theme_id
                              WHERE ca.user_id = $1 AND ca.status = 'completed' ORDER BY ca.completed_at DESC LIMIT 15`, [u.id]);
    const duels = await all(`SELECT d.id, d.created_at, d.opponent_kind, t.id AS theme_id, t.name AS theme_name, t.icon, me.score, me.outcome,
                               o.name AS opponent, o.kind AS opponent_type, o.score AS opponent_score
                             FROM duel_players me JOIN duels d ON d.id = me.duel_id JOIN duel_players o ON o.duel_id = d.id AND o.seat <> me.seat
                             JOIN themes t ON t.id = d.theme_id
                             WHERE me.user_id = $1 AND me.kind = 'human' ORDER BY d.created_at DESC LIMIT 8`, [u.id]);
    const authored = await all(`SELECT q.id, q.title, q.is_official, t.id AS theme_id, t.name AS theme_name, t.icon,
                                  (SELECT COUNT(*) FROM questionnaire_questions WHERE questionnaire_id = q.id) AS question_count
                                FROM questionnaires q JOIN themes t ON t.id = q.theme_id WHERE q.created_by = $1 AND q.status = 'approved' ORDER BY q.created_at DESC`, [u.id]);
    res.json({ ...publicUser(u), member_since: u.created_at, ...levelInfo(s.xp), global_rank: s.attempts ? rankRow.n + 1 : null,
      attempts: s.attempts, accuracy: s.answered ? Math.round((100 * s.correct) / s.answered) : null, streak: await streakOf(u.id),
      themes: themes.map((t) => ({ ...t, theme_level: themeLevelInfo(t.xp) })), experts: expertOnly, recent, authored, duels,
      duel_record: await duelRecord(u.id), achievements: await P.listFor(u.id), is_me: u.id === me(req) });
  }));

  return router;
}

module.exports = { createArcade, levelInfo };
