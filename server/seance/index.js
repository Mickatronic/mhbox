// Module "Séance de cours" (ex-Chronopeda) : minuteur projetable, badges de contraintes,
// TP avec checklist, classes/élèves, suivi d'avancement en temps réel.
//  - REST : /api/seance/*  (comptes enseignants, classes, TP, badges, séances)
//  - Temps réel : namespace Socket.IO "/seance" (isolé des événements des soirées jeux)
const crypto = require('crypto');
const express = require('express');
const QRCode = require('qrcode');
const {
  query, one, all, tx, asId, isUniqueViolation, hashPassword, verifyPassword, genCode, CATEGORIES,
} = require('../db');
const { loginHandler } = require('../accounts');

const nowIso = () => new Date().toISOString();

function requireAuth(req, res, next) {
  if (!req.session || !req.session.teacherId) return res.status(401).json({ error: 'auth_required' });
  next();
}

// Route asynchrone : toute erreur (base indisponible…) part vers le gestionnaire d'erreurs Express.
const route = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// Neutralise l'injection de formules quand le CSV est ouvert dans un tableur.
function csvCell(v) {
  let s = v === null || v === undefined ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function createSeanceModule(io) {
  const router = express.Router();
  router.use(express.json({ limit: '2mb' }));
  const nsp = io.of('/seance');

  // ===================================================================
  // AUTH & COMPTES
  // ===================================================================
  // Connexion réservée aux comptes prof/admin (même compte MHBox que /connexion).
  router.post('/auth/login', route((req, res) => loginHandler(req, res, { staffOnly: true })));

  router.post('/auth/logout', (req, res) => {
    req.session.destroy(() => res.json({ ok: true }));
  });

  router.get('/auth/me', route(async (req, res) => {
    if (!req.session || !req.session.teacherId) return res.json({ authenticated: false });
    const t = await one('SELECT id, username, must_change_password FROM users WHERE id = $1', [req.session.teacherId]);
    if (!t) return res.json({ authenticated: false });
    res.json({ authenticated: true, id: t.id, username: t.username, mustChangePassword: Boolean(t.must_change_password) });
  }));

  router.post('/auth/change-password', requireAuth, route(async (req, res) => {
    const { oldPassword, newPassword } = req.body || {};
    const teacher = await one('SELECT * FROM users WHERE id = $1', [req.session.teacherId]);
    if (!teacher || !verifyPassword(String(oldPassword || ''), teacher.salt, teacher.hash)) {
      return res.status(401).json({ error: 'wrong_password' });
    }
    if (!newPassword || String(newPassword).length < 8) return res.status(400).json({ error: 'password_too_short' });
    const { salt, hash } = hashPassword(String(newPassword));
    await query('UPDATE users SET salt = $1, hash = $2, must_change_password = FALSE WHERE id = $3', [salt, hash, teacher.id]);
    res.json({ ok: true });
  }));

  router.get('/teachers', requireAuth, route(async (req, res) => {
    res.json(await all("SELECT id, username, role, created_at FROM users WHERE role IN ('admin', 'prof') ORDER BY id"));
  }));

  router.post('/teachers', requireAuth, route(async (req, res) => {
    const { username, password } = req.body || {};
    if (!username || !String(username).trim() || !password || String(password).length < 8) {
      return res.status(400).json({ error: 'invalid_input' });
    }
    try {
      const { salt, hash } = hashPassword(String(password));
      const row = await one("INSERT INTO users (username, salt, hash, must_change_password, role, created_at) VALUES ($1, $2, $3, TRUE, 'prof', $4) RETURNING id",
        [String(username).trim(), salt, hash, nowIso()]);
      res.json({ id: row.id, username: String(username).trim() });
    } catch (e) {
      if (!isUniqueViolation(e)) throw e;
      res.status(400).json({ error: 'username_taken' });
    }
  }));

  router.delete('/teachers/:id', requireAuth, route(async (req, res) => {
    const total = (await one("SELECT COUNT(*) AS n FROM users WHERE role IN ('admin', 'prof')")).n;
    if (total <= 1) return res.status(400).json({ error: 'cannot_delete_last_teacher' });
    if (Number(req.params.id) === req.session.teacherId) return res.status(400).json({ error: 'cannot_delete_self' });
    // Seuls les comptes prof se suppriment d'ici : un admin ou un joueur se gère dans /compte.
    await query("DELETE FROM users WHERE id = $1 AND role = 'prof'", [asId(req.params.id)]);
    res.json({ ok: true });
  }));

  // ===================================================================
  // CLASSES & ÉTUDIANTS
  // ===================================================================
  router.get('/classes', requireAuth, route(async (req, res) => {
    const classes = await all('SELECT * FROM classes ORDER BY name');
    const counts = await all('SELECT class_id, COUNT(*) AS n FROM students GROUP BY class_id');
    const countMap = Object.fromEntries(counts.map((c) => [c.class_id, c.n]));
    res.json(classes.map((c) => ({ ...c, studentCount: countMap[c.id] || 0 })));
  }));

  router.post('/classes', requireAuth, route(async (req, res) => {
    const name = String((req.body || {}).name || '').trim();
    if (!name) return res.status(400).json({ error: 'invalid_name' });
    try {
      const row = await one('INSERT INTO classes (name, created_at) VALUES ($1, $2) RETURNING id', [name, nowIso()]);
      res.json({ id: row.id, name });
    } catch (e) {
      if (!isUniqueViolation(e)) throw e;
      res.status(400).json({ error: 'name_taken' });
    }
  }));

  router.delete('/classes/:id', requireAuth, route(async (req, res) => {
    await query('DELETE FROM classes WHERE id = $1', [asId(req.params.id)]);
    res.json({ ok: true });
  }));

  router.get('/students', requireAuth, route(async (req, res) => {
    const { classId } = req.query;
    const rows = classId
      ? await all('SELECT * FROM students WHERE class_id = $1 ORDER BY last_name, first_name', [asId(classId)])
      : await all('SELECT * FROM students ORDER BY last_name, first_name');
    res.json(rows);
  }));

  router.post('/students', requireAuth, route(async (req, res) => {
    const { firstName, lastName, classId } = req.body || {};
    if (!firstName || !lastName) return res.status(400).json({ error: 'invalid_input' });
    const row = await one('INSERT INTO students (first_name, last_name, class_id, created_at) VALUES ($1, $2, $3, $4) RETURNING id',
      [String(firstName).trim(), String(lastName).trim(), asId(classId), nowIso()]);
    res.json({ id: row.id });
  }));

  router.delete('/students/:id', requireAuth, route(async (req, res) => {
    await query('DELETE FROM students WHERE id = $1', [asId(req.params.id)]);
    res.json({ ok: true });
  }));

  // Import CSV : "Nom;Prénom" ou "Nom,Prénom", avec ou sans ligne d'en-tête.
  router.post('/students/import', requireAuth, route(async (req, res) => {
    const { classId, csvText } = req.body || {};
    if (!classId || !csvText) return res.status(400).json({ error: 'invalid_input' });
    const lines = String(csvText).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (!lines.length) return res.status(400).json({ error: 'empty_csv' });

    const delimiter = lines[0].includes(';') ? ';' : ',';
    let rows = lines.map((l) => l.split(delimiter).map((c) => c.trim()));
    const headerCandidate = rows[0].map((c) => c.toLowerCase());
    let idxLast = 0, idxFirst = 1;
    if (headerCandidate.some((c) => /nom|prenom|prénom|name/.test(c))) {
      idxLast = headerCandidate.findIndex((c) => /^(nom|last.?name)/.test(c));
      idxFirst = headerCandidate.findIndex((c) => /(prenom|prénom|first.?name)/.test(c));
      if (idxLast === -1) idxLast = 0;
      if (idxFirst === -1) idxFirst = 1;
      rows = rows.slice(1);
    }
    const now = nowIso();
    const imported = await tx(async (client) => {
      let n = 0;
      for (const r of rows) {
        const lastName = r[idxLast], firstName = r[idxFirst];
        if (!lastName && !firstName) continue;
        await client.query('INSERT INTO students (first_name, last_name, class_id, created_at) VALUES ($1, $2, $3, $4)',
          [(firstName || '').trim(), (lastName || '').trim(), asId(classId), now]);
        n++;
      }
      return n;
    });
    res.json({ imported });
  }));

  // ===================================================================
  // BADGES (catalogue dynamique)
  // ===================================================================
  function serializeBadge(row) {
    return {
      id: row.id, label: row.label, kind: row.kind, color: row.color, icon: row.icon,
      category: row.category, sortOrder: row.sort_order, builtin: Boolean(row.builtin),
      states: row.states_json ? JSON.parse(row.states_json) : undefined,
    };
  }

  router.get('/badges', route(async (req, res) => {
    const rows = await all('SELECT * FROM badges ORDER BY category, sort_order');
    res.json({ categories: CATEGORIES, badges: rows.map(serializeBadge) });
  }));

  router.post('/badges', requireAuth, route(async (req, res) => {
    const { label, kind, color, icon, category, states } = req.body || {};
    if (!label || !['toggle', 'tristate'].includes(kind)) return res.status(400).json({ error: 'invalid_input' });
    if (kind === 'tristate' && (!Array.isArray(states) || states.length < 1)) {
      return res.status(400).json({ error: 'tristate_needs_states' });
    }
    const id = `custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const cat = category || 'personnalise';
    const row = await one(`INSERT INTO badges (id, label, kind, color, icon, category, states_json, sort_order, builtin)
                VALUES ($1, $2, $3, $4, $5, $6, $7,
                        (SELECT COALESCE(MAX(sort_order), 0) + 10 FROM badges WHERE category = $6), FALSE)
                RETURNING *`,
    [id, label, kind, color || null, icon || '🏷️', cat, kind === 'tristate' ? JSON.stringify(states) : null]);
    res.json(serializeBadge(row));
  }));

  router.put('/badges/:id', requireAuth, route(async (req, res) => {
    const existing = await one('SELECT * FROM badges WHERE id = $1', [req.params.id]);
    if (!existing) return res.status(404).json({ error: 'not_found' });
    const { label, color, icon, category, states } = req.body || {};
    const row = await one('UPDATE badges SET label = $1, color = $2, icon = $3, category = $4, states_json = $5 WHERE id = $6 RETURNING *',
      [label ?? existing.label, color ?? existing.color, icon ?? existing.icon, category ?? existing.category,
        states ? JSON.stringify(states) : existing.states_json, req.params.id]);
    res.json(serializeBadge(row));
  }));

  router.delete('/badges/:id', requireAuth, route(async (req, res) => {
    await query('DELETE FROM badges WHERE id = $1', [req.params.id]);
    res.json({ ok: true });
  }));

  router.post('/badges/reorder', requireAuth, route(async (req, res) => {
    const { order } = req.body || {};
    if (!Array.isArray(order)) return res.status(400).json({ error: 'invalid_input' });
    await tx(async (client) => {
      for (const it of order) {
        await client.query('UPDATE badges SET category = $1, sort_order = $2 WHERE id = $3', [it.category, it.sortOrder, it.id]);
      }
    });
    res.json({ ok: true });
  }));

  // ===================================================================
  // TP (modèles réutilisables)
  // ===================================================================
  const normalizeChecklist = (list) => (Array.isArray(list) ? list : [])
    .filter((t) => t && String(t.label || '').trim())
    .map((t, i) => ({ id: t.id || `t${i}-${Date.now().toString(36)}`, label: String(t.label).trim() }));

  router.get('/tps', requireAuth, route(async (req, res) => {
    const rows = await all('SELECT * FROM tps ORDER BY updated_at DESC');
    res.json(rows.map((r) => ({ ...r, checklist: JSON.parse(r.checklist_json) })));
  }));

  router.post('/tps', requireAuth, route(async (req, res) => {
    const { title, instruction, checklist } = req.body || {};
    if (!title) return res.status(400).json({ error: 'invalid_input' });
    const now = nowIso();
    const list = normalizeChecklist(checklist);
    const row = await one('INSERT INTO tps (title, instruction, checklist_json, created_at, updated_at) VALUES ($1, $2, $3, $4, $5) RETURNING id',
      [title, instruction || '', JSON.stringify(list), now, now]);
    res.json({ id: row.id, title, instruction: instruction || '', checklist: list });
  }));

  router.put('/tps/:id', requireAuth, route(async (req, res) => {
    const existing = await one('SELECT * FROM tps WHERE id = $1', [asId(req.params.id)]);
    if (!existing) return res.status(404).json({ error: 'not_found' });
    const { title, instruction, checklist } = req.body || {};
    const list = normalizeChecklist(checklist || JSON.parse(existing.checklist_json));
    await query('UPDATE tps SET title = $1, instruction = $2, checklist_json = $3, updated_at = $4 WHERE id = $5',
      [title ?? existing.title, instruction ?? existing.instruction, JSON.stringify(list), nowIso(), existing.id]);
    res.json({ ok: true });
  }));

  router.delete('/tps/:id', requireAuth, route(async (req, res) => {
    await query('DELETE FROM tps WHERE id = $1', [asId(req.params.id)]);
    res.json({ ok: true });
  }));

  // ===================================================================
  // SÉANCES (instances live d'un TP, pour une classe)
  // ===================================================================
  const getSessionRow = async (id) => {
    const sid = asId(id);
    return sid ? one(`SELECT s.*, COALESCE((SELECT MAX(extra_pct) FROM session_students WHERE session_id = s.id), 0) AS extra_max_pct
                      FROM sessions s WHERE s.id = $1`, [sid]) : null;
  };

  function serializeSession(row) {
    return {
      id: row.id, code: row.code, tpId: row.tp_id, classId: row.class_id,
      title: row.title, instruction: row.instruction, checklist: JSON.parse(row.checklist_json),
      mode: row.mode, durationSeconds: row.duration_seconds, status: row.status,
      alertThresholds: JSON.parse(row.alert_thresholds_json), badges: JSON.parse(row.badges_json),
      displaySynthesis: Boolean(row.display_synthesis), anonymizeMode: row.anonymize_mode,
      createdAt: row.created_at, endedAt: row.ended_at,
      message: row.message_text ? { text: row.message_text, at: Number(row.message_at) } : null,
      extraMaxPct: row.extra_max_pct || 0,
    };
  }

  function computeElapsed(row) {
    const live = row.status === 'running' && row.started_at ? (Date.now() - row.started_at) / 1000 : 0;
    return row.accumulated_seconds + live;
  }

  function computeSessionView(row) {
    const elapsed = computeElapsed(row);
    const remaining = row.mode === 'countdown' ? Math.max(0, row.duration_seconds - elapsed) : null;
    const percent = row.mode === 'countdown' && row.duration_seconds > 0
      ? Math.min(100, (elapsed / row.duration_seconds) * 100) : null;
    return {
      ...serializeSession(row),
      elapsedSeconds: Math.floor(elapsed),
      remainingSeconds: remaining === null ? null : Math.ceil(remaining),
      percentElapsed: percent,
      percentRemaining: percent === null ? null : Math.max(0, 100 - percent),
      endAt: row.mode === 'countdown' && remaining !== null ? Date.now() + remaining * 1000 : null,
      // Tiers-temps : le minuteur continue jusqu'à la fin du plus long temps majoré.
      extraEndAt: row.mode === 'countdown' && row.extra_max_pct > 0 && row.status !== 'ended'
        ? Date.now() + (row.duration_seconds * (1 + row.extra_max_pct / 100) - elapsed) * 1000 : null,
      serverTime: nowIso(),
    };
  }

  function publicBaseUrl(req) {
    if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/$/, '');
    return `${req.protocol}://${req.get('host')}`;
  }

  // Séances ouvertes : réservé aux enseignants (sinon n'importe qui récupère les codes).
  router.get('/sessions/live', requireAuth, route(async (req, res) => {
    const rows = await all(`
      SELECT s.id, s.code, s.title, s.status, c.name AS class_name
      FROM sessions s LEFT JOIN classes c ON c.id = s.class_id
      WHERE s.status != 'ended' ORDER BY s.created_at DESC LIMIT 20`);
    res.json(rows.map((r) => ({ id: r.id, code: r.code, title: r.title, status: r.status, className: r.class_name })));
  }));

  router.get('/sessions', requireAuth, route(async (req, res) => {
    const rows = await all(`
      SELECT s.*, t.title AS tp_title, c.name AS class_name
      FROM sessions s LEFT JOIN tps t ON t.id = s.tp_id LEFT JOIN classes c ON c.id = s.class_id
      ORDER BY s.created_at DESC`);
    res.json(rows.map((r) => ({ ...computeSessionView(r), tpTitle: r.tp_title, className: r.class_name })));
  }));

  router.post('/sessions', requireAuth, route(async (req, res) => {
    const { tpId, classId, title, instruction, mode, durationSeconds } = req.body || {};
    let checklist = [], finalTitle = title, finalInstruction = instruction || '';
    const tp = asId(tpId) ? await one('SELECT * FROM tps WHERE id = $1', [asId(tpId)]) : null;
    if (tp) {
      checklist = JSON.parse(tp.checklist_json);
      finalTitle = finalTitle || tp.title;
      finalInstruction = finalInstruction || tp.instruction;
    }
    // Code unique : on retente si un code tiré existe déjà (contrainte UNIQUE en base).
    for (let attempt = 0; ; attempt++) {
      try {
        const row = await one(`INSERT INTO sessions
          (code, tp_id, class_id, title, instruction, checklist_json, mode, duration_seconds, status, accumulated_seconds, alert_thresholds_json, fired_alerts_json, badges_json, created_at)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'idle', 0, $9, '[]', '{}', $10) RETURNING *`,
        [genCode(), tp ? tp.id : null, asId(classId), finalTitle || 'Séance', finalInstruction, JSON.stringify(checklist),
          mode === 'stopwatch' ? 'stopwatch' : 'countdown', Math.max(60, Math.round(Number(durationSeconds)) || 3600),
          JSON.stringify([50, 25, 10, 5]), nowIso()]);
        return res.json(computeSessionView(row));
      } catch (e) {
        if (!(isUniqueViolation(e) && e.constraint === 'sessions_code_key' && attempt < 10)) throw e;
      }
    }
  }));

  router.get('/sessions/:id', requireAuth, route(async (req, res) => {
    const row = await getSessionRow(req.params.id);
    if (!row) return res.status(404).json({ error: 'not_found' });
    res.json(computeSessionView(row));
  }));

  router.delete('/sessions/:id', requireAuth, route(async (req, res) => {
    await query('DELETE FROM sessions WHERE id = $1', [asId(req.params.id)]);
    res.json({ ok: true });
  }));

  router.post('/sessions/:id/close', requireAuth, route(async (req, res) => {
    const row = await getSessionRow(req.params.id);
    if (!row) return res.status(404).json({ error: 'not_found' });
    const elapsed = computeElapsed(row);
    await query("UPDATE sessions SET status = 'ended', started_at = NULL, accumulated_seconds = $1, ended_at = $2 WHERE id = $3",
      [elapsed, nowIso(), row.id]);
    await broadcastSessionState(row.id);
    res.json({ ok: true });
  }));

  router.get('/sessions/:id/qrcode.png', requireAuth, route(async (req, res) => {
    const row = await getSessionRow(req.params.id);
    if (!row) return res.status(404).end();
    res.type('png');
    QRCode.toFileStream(res, `${publicBaseUrl(req)}/seance/join?code=${row.code}`, { width: 320, margin: 1 });
  }));

  router.get('/sessions/:id/export.csv', requireAuth, route(async (req, res) => {
    const session = await getSessionRow(req.params.id);
    if (!session) return res.status(404).end();
    const checklist = JSON.parse(session.checklist_json);
    const students = await all('SELECT * FROM session_students WHERE session_id = $1 ORDER BY display_name', [session.id]);
    const statusMap = await taskStatusMap(session.id);
    const header = ['Nom', 'Tâches terminées', 'Tâches totales', ...checklist.map((t) => t.label), 'Bloqué', 'Terminé', 'Commentaire', 'Dernière activité'];
    const lines = [header.map(csvCell).join(';')];
    for (const st of students) {
      const s = statusMap[st.id] || {};
      const done = checklist.filter((t) => s[t.id]).length;
      lines.push([
        st.display_name, done, checklist.length, ...checklist.map((t) => (s[t.id] ? 'X' : '')),
        st.blocked ? 'Oui' : 'Non', st.finished ? 'Oui' : 'Non', st.comment || '', st.last_activity_at,
      ].map(csvCell).join(';'));
    }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="seance-${session.code}.csv"`);
    res.send('\uFEFF' + lines.join('\n'));
  }));

  // Infos publiques pour rejoindre une séance (élève).
  router.get('/join/:code', route(async (req, res) => {
    const s = await one('SELECT * FROM sessions WHERE code = $1', [String(req.params.code).toUpperCase()]);
    if (!s || s.status === 'ended') return res.status(404).json({ error: 'not_found' });
    const cls = s.class_id ? await one('SELECT * FROM classes WHERE id = $1', [s.class_id]) : null;
    const students = cls
      ? await all('SELECT id, first_name, last_name FROM students WHERE class_id = $1 ORDER BY last_name, first_name', [cls.id])
      : [];
    res.json({
      session: { id: s.id, code: s.code, title: s.title, instruction: s.instruction, status: s.status, checklistCount: JSON.parse(s.checklist_json).length },
      class: cls ? { id: cls.id, name: cls.name } : null,
      students,
    });
  }));

  // ===================================================================
  // TEMPS RÉEL
  // ===================================================================
  // Salles : "s:<id>" = tout le monde (état minuteur, alertes)
  //          "t:<id>" = enseignants (liste nominative complète)
  //          "d:<id>" = projection (synthèse respectant le mode d'anonymat)
  const roomAll = (id) => `s:${id}`;
  const roomTeacher = (id) => `t:${id}`;
  const roomDisplay = (id) => `d:${id}`;
  const liveStudentSockets = new Map(); // sessionStudentId -> Set(socket.id)

  async function taskStatusMap(sessionId) {
    const map = {};
    for (const s of await all('SELECT * FROM session_task_status WHERE session_id = $1', [sessionId])) {
      (map[s.session_student_id] = map[s.session_student_id] || {})[s.task_id] = Boolean(s.done);
    }
    return map;
  }

  async function serializeRoster(sessionId) {
    const session = await getSessionRow(sessionId);
    const checklist = session ? JSON.parse(session.checklist_json) : [];
    const students = session
      ? await all('SELECT * FROM session_students WHERE session_id = $1 ORDER BY joined_at, id', [session.id]) : [];
    const statusMap = session ? await taskStatusMap(session.id) : {};
    const roster = students.map((st) => {
      const tasksDone = checklist.filter((t) => statusMap[st.id]?.[t.id]).length;
      return {
        id: st.id, displayName: st.display_name, joinedAt: st.joined_at, lastActivityAt: st.last_activity_at,
        online: liveStudentSockets.has(st.id),
        blocked: Boolean(st.blocked), handRaised: Boolean(st.hand_raised), finished: Boolean(st.finished),
        handRaisedAt: st.hand_raised_at ? Number(st.hand_raised_at) : null, handSeenAt: st.hand_seen_at ? Number(st.hand_seen_at) : null,
        extraPct: st.extra_pct,
        comment: st.comment, tasksDone, tasksTotal: checklist.length,
        progressPct: checklist.length ? Math.round((tasksDone / checklist.length) * 100) : 0,
        taskStatus: statusMap[st.id] || {},
      };
    });
    const synthesis = {
      connected: roster.length,
      finished: roster.filter((r) => r.finished).length,
      blocked: roster.filter((r) => r.blocked).length,
      hands: roster.filter((r) => r.handRaised).length,
      avgProgress: roster.length ? Math.round(roster.reduce((a, r) => a + r.progressPct, 0) / roster.length) : 0,
      taskProgress: checklist.map((t) => ({
        id: t.id, label: t.label, done: roster.filter((r) => r.taskStatus[t.id]).length, total: roster.length,
      })),
    };
    return { checklist, roster, synthesis, anonymizeMode: session ? session.anonymize_mode : 'nominatif' };
  }

  // Vue projection : jamais de commentaires ni de statut "bloqué" nominatif, et les noms
  // seulement si l'enseignant a choisi le mode nominatif.
  function displayView(full) {
    const finished = full.roster.filter((r) => r.finished);
    let finishedNames = [];
    if (full.anonymizeMode === 'nominatif') finishedNames = finished.map((r) => r.displayName);
    else if (full.anonymizeMode === 'anonymise') finishedNames = finished.map((r, i) => `Élève ${i + 1}`);
    return { synthesis: full.synthesis, finishedNames };
  }

  async function broadcastSessionState(sessionId) {
    const row = await getSessionRow(sessionId);
    if (row) nsp.to(roomAll(row.id)).emit('state:update', computeSessionView(row));
  }

  async function broadcastRoster(sessionId) {
    const full = await serializeRoster(sessionId);
    nsp.to(roomTeacher(sessionId)).emit('roster:update', full);
    nsp.to(roomDisplay(sessionId)).emit('synthesis:update', displayView(full));
  }

  const ALERT_LABEL = (pct, minutes) => `Il reste ${pct}% du temps (${minutes} min)`;

  async function checkAlerts(row) {
    if (!row || row.mode !== 'countdown' || row.status !== 'running') return;
    const thresholds = JSON.parse(row.alert_thresholds_json).slice().sort((a, b) => b - a);
    const fired = JSON.parse(row.fired_alerts_json);
    const remaining = row.duration_seconds - computeElapsed(row);
    const remainingPct = row.duration_seconds > 0 ? (remaining / row.duration_seconds) * 100 : 0;
    const remainingMinutes = Math.max(0, Math.ceil(remaining / 60));
    const alerts = [];
    for (const pct of thresholds) {
      const key = `pct-${pct}`;
      if (!fired.includes(key) && remainingPct <= pct && remaining > 0) {
        fired.push(key);
        alerts.push({ key, label: ALERT_LABEL(pct, remainingMinutes) });
      }
    }
    let ended = false;
    const extra = row.extra_max_pct || 0;
    if (!fired.includes('end') && remaining <= 0) {
      fired.push('end');
      alerts.push({ key: 'end', label: extra ? 'Temps écoulé ! (le tiers-temps continue)' : 'Temps écoulé !', extra: Boolean(extra) });
      ended = !extra;
    }
    const totalWithExtra = row.duration_seconds * (1 + extra / 100);
    if (extra && fired.includes('end') && !fired.includes('end-extra') && computeElapsed(row) >= totalWithExtra) {
      fired.push('end-extra');
      alerts.push({ key: 'end-extra', label: 'Fin du tiers-temps !' });
      ended = true;
    }
    if (!alerts.length) return;
    // Écriture conditionnelle : si l'enseignant a mis en pause / réinitialisé entre-temps
    // (started_at a changé), on n'écrase pas son action et on n'émet pas d'alerte périmée.
    const r = ended
      ? await query(`UPDATE sessions SET fired_alerts_json = $1, status = 'finished', started_at = NULL, accumulated_seconds = $2
                     WHERE id = $3 AND status = 'running' AND started_at = $4`,
      [JSON.stringify(fired), Math.ceil(totalWithExtra), row.id, row.started_at])
      : await query(`UPDATE sessions SET fired_alerts_json = $1
                     WHERE id = $2 AND status = 'running' AND started_at = $3`,
      [JSON.stringify(fired), row.id, row.started_at]);
    if (r.rowCount) for (const a of alerts) nsp.to(roomAll(row.id)).emit('alert', a);
  }

  nsp.use((socket, next) => {
    const sess = socket.request.session;
    socket.data.teacherId = sess && sess.teacherId ? sess.teacherId : null;
    next();
  });

  // Handler socket asynchrone : une erreur est journalisée (et signalée au client s'il attend
  // une réponse) au lieu de devenir une promesse rejetée non gérée qui arrêterait Node.
  const safeHandler = (event, fn) => async (payload, cb) => {
    try {
      await fn(payload || {}, cb);
    } catch (e) {
      console.error(`❌ seance ${event}`, e);
      if (typeof cb === 'function') cb({ error: 'server_error' });
    }
  };

  nsp.on('connection', (socket) => {
    const isTeacher = () => Boolean(socket.data.teacherId);
    const on = (event, fn) => socket.on(event, safeHandler(event, fn));

    // Toutes les commandes enseignant passent par ici : refusées si le socket n'a pas de session enseignant.
    const teacherOn = (event, handler) => on(event, async (payload, cb) => {
      if (!isTeacher()) return typeof cb === 'function' && cb({ error: 'auth_required' });
      const row = await getSessionRow(payload.sessionId);
      if (!row) return typeof cb === 'function' && cb({ error: 'not_found' });
      try { await handler(row, payload); } catch (e) { console.error(`❌ seance ${event}`, e); }
      await broadcastSessionState(row.id);
      if (typeof cb === 'function') cb({ ok: true });
    });

    // ---- Abonnements ----
    on('teacher:watch', async ({ sessionId }, cb) => {
      if (!isTeacher()) return typeof cb === 'function' && cb({ error: 'auth_required' });
      const row = await getSessionRow(sessionId);
      if (!row) return typeof cb === 'function' && cb({ error: 'not_found' });
      const roster = await serializeRoster(row.id);
      for (const r of socket.rooms) if (r !== socket.id) socket.leave(r);
      socket.join([roomAll(row.id), roomTeacher(row.id)]);
      socket.emit('state:update', computeSessionView(row));
      socket.emit('roster:update', roster);
      if (typeof cb === 'function') cb({ ok: true });
    });

    on('display:watch', async ({ sessionId }, cb) => {
      const row = await getSessionRow(sessionId);
      if (!row) return typeof cb === 'function' && cb({ error: 'not_found' });
      const roster = await serializeRoster(row.id);
      socket.join([roomAll(row.id), roomDisplay(row.id)]);
      socket.emit('state:update', computeSessionView(row));
      socket.emit('synthesis:update', displayView(roster));
      if (typeof cb === 'function') cb({ ok: true });
    });

    // ---- Contrôle enseignant ----
    teacherOn('session:configure', async (row, { title, instruction, mode, durationSeconds, alertThresholds }) => {
      const thresholds = Array.isArray(alertThresholds)
        ? alertThresholds.map(Number).filter((n) => Number.isFinite(n) && n > 0 && n < 100) : null;
      await query('UPDATE sessions SET title = $1, instruction = $2, mode = $3, duration_seconds = $4, alert_thresholds_json = $5 WHERE id = $6', [
        typeof title === 'string' && title.trim() ? title.slice(0, 200) : row.title,
        typeof instruction === 'string' ? instruction.slice(0, 5000) : row.instruction,
        mode === 'countdown' || mode === 'stopwatch' ? mode : row.mode,
        Number.isFinite(durationSeconds) ? Math.max(60, Math.round(durationSeconds)) : row.duration_seconds,
        thresholds ? JSON.stringify(thresholds) : row.alert_thresholds_json,
        row.id,
      ]);
    });

    // Les conditions sur status dans les WHERE reprennent les tests JS : deux commandes
    // simultanées ne peuvent pas s'écraser l'une l'autre.
    teacherOn('timer:start', async (row) => {
      if (row.status === 'running' || row.status === 'ended') return;
      await query("UPDATE sessions SET status = 'running', started_at = $1, fired_alerts_json = '[]' WHERE id = $2 AND status NOT IN ('running', 'ended')",
        [Date.now(), row.id]);
    });

    teacherOn('timer:pause', async (row) => {
      if (row.status !== 'running') return;
      await query("UPDATE sessions SET status = 'paused', accumulated_seconds = $1, started_at = NULL WHERE id = $2 AND status = 'running' AND started_at = $3",
        [computeElapsed(row), row.id, row.started_at]);
    });

    teacherOn('timer:resume', async (row) => {
      if (row.status !== 'paused') return;
      await query("UPDATE sessions SET status = 'running', started_at = $1 WHERE id = $2 AND status = 'paused'", [Date.now(), row.id]);
    });

    teacherOn('timer:add', async (row, { seconds }) => {
      const delta = Number.isFinite(seconds) ? Math.round(Math.abs(seconds)) : 300;
      await query("UPDATE sessions SET duration_seconds = duration_seconds + $1, status = CASE WHEN status = 'finished' THEN 'paused' ELSE status END WHERE id = $2",
        [delta, row.id]);
    });

    teacherOn('timer:remove', async (row, { seconds }) => {
      const delta = Number.isFinite(seconds) ? Math.round(Math.abs(seconds)) : 300;
      await query('UPDATE sessions SET duration_seconds = GREATEST(0, duration_seconds - $1) WHERE id = $2', [delta, row.id]);
    });

    teacherOn('timer:reset', async (row) => {
      await query("UPDATE sessions SET status = 'idle', started_at = NULL, accumulated_seconds = 0, fired_alerts_json = '[]' WHERE id = $1", [row.id]);
    });

    teacherOn('badge:set', async (row, { id, value }) => {
      const badge = await one('SELECT * FROM badges WHERE id = $1', [String(id)]);
      if (!badge) return;
      const badges = JSON.parse(row.badges_json);
      if (badge.kind === 'toggle') badges[id] = Boolean(value);
      else {
        const allowed = ['off', ...(badge.states_json ? JSON.parse(badge.states_json).map((s) => s.value) : [])];
        if (allowed.includes(value)) badges[id] = value;
      }
      await query('UPDATE sessions SET badges_json = $1 WHERE id = $2', [JSON.stringify(badges), row.id]);
    });

    teacherOn('display:settings', async (row, { displaySynthesis, anonymizeMode }) => {
      const mode = ['nominatif', 'anonymise', 'statistique'].includes(anonymizeMode) ? anonymizeMode : row.anonymize_mode;
      await query('UPDATE sessions SET display_synthesis = $1, anonymize_mode = $2 WHERE id = $3', [Boolean(displaySynthesis), mode, row.id]);
      await broadcastRoster(row.id);
    });

    // ---- Mains levées, tiers-temps, message ----
    const studentRow = (row, id) => one('SELECT * FROM session_students WHERE id = $1 AND session_id = $2', [asId(id), row.id]);
    const toStudent = (sid, ev, data) => { for (const id of liveStudentSockets.get(sid) || []) nsp.to(id).emit(ev, data); };

    // « Je passe voir » : l'élève sait que l'enseignant arrive.
    teacherOn('hand:visit', async (row, { studentId }) => {
      const st = await studentRow(row, studentId);
      if (!st || !st.hand_raised) return;
      await query('UPDATE session_students SET hand_seen_at = $1 WHERE id = $2', [Date.now(), st.id]);
      toStudent(st.id, 'student:hand-state', { handRaised: true, seen: true });
      await broadcastRoster(row.id);
    });
    // « Résolu » : la main est baissée et l'élève quitte la file.
    teacherOn('hand:resolve', async (row, { studentId }) => {
      const st = await studentRow(row, studentId);
      if (!st) return;
      await query('UPDATE session_students SET hand_raised = FALSE, hand_raised_at = NULL, hand_seen_at = NULL, blocked = FALSE WHERE id = $1', [st.id]);
      toStudent(st.id, 'student:hand-state', { handRaised: false, seen: false, resolved: true });
      await broadcastRoster(row.id);
    });

    // Tiers-temps : 0 (aucun) à 100 % ; mémorisé sur l'élève de la classe pour les séances suivantes.
    teacherOn('student:extra', async (row, { studentId, pct }) => {
      const st = await studentRow(row, studentId);
      const v = Math.max(0, Math.min(100, Math.round(Number(pct) || 0)));
      if (!st) return;
      await query('UPDATE session_students SET extra_pct = $1 WHERE id = $2', [v, st.id]);
      if (st.student_id) await query('UPDATE students SET extra_pct = $1 WHERE id = $2', [v, st.student_id]);
      toStudent(st.id, 'student:extra', { extraPct: v });
      await broadcastRoster(row.id);
    });

    // Message de l'enseignant : bandeau projeté et notification sur les téléphones.
    teacherOn('message:send', async (row, { text }) => {
      const t = String(text || '').trim().slice(0, 280);
      await query('UPDATE sessions SET message_text = $1, message_at = $2 WHERE id = $3', [t, t ? Date.now() : null, row.id]);
      if (t) nsp.to(roomAll(row.id)).emit('message', { text: t, at: Date.now() });
    });

    // ---- Élèves ----
    async function attachStudent(st) {
      socket.data.sessionId = st.session_id;
      socket.data.sessionStudentId = st.id;
      socket.join(roomAll(st.session_id));
      if (!liveStudentSockets.has(st.id)) liveStudentSockets.set(st.id, new Set());
      liveStudentSockets.get(st.id).add(socket.id);
      const own = (await taskStatusMap(st.session_id))[st.id] || {};
      socket.emit('student:registered', {
        sessionStudentId: st.id, token: st.token, displayName: st.display_name, taskStatus: own,
        blocked: Boolean(st.blocked), handRaised: Boolean(st.hand_raised), finished: Boolean(st.finished),
        handSeen: Boolean(st.hand_seen_at), extraPct: st.extra_pct,
      });
      const srow = await getSessionRow(st.session_id);
      if (srow) socket.emit('state:update', computeSessionView(srow));
      await broadcastRoster(st.session_id);
    }

    const ALREADY_CONNECTED = 'Ce nom est déjà connecté sur un autre appareil. Demande à ton enseignant.';

    on('student:join', async ({ sessionId, studentId, displayName }, cb) => {
      const reply = (r) => typeof cb === 'function' && cb(r);
      const session = await getSessionRow(sessionId);
      if (!session || session.status === 'ended') return reply({ error: 'Séance introuvable ou terminée.' });
      const now = nowIso();
      const token = crypto.randomBytes(16).toString('hex');
      let st = null;

      // Élève de la classe : l'id doit appartenir à la classe de la séance.
      const student = asId(studentId) && session.class_id
        ? await one('SELECT * FROM students WHERE id = $1 AND class_id = $2', [asId(studentId), session.class_id]) : null;
      if (student) {
        const existing = await one('SELECT * FROM session_students WHERE session_id = $1 AND student_id = $2', [session.id, student.id]);
        if (existing && liveStudentSockets.has(existing.id)) return reply({ error: ALREADY_CONNECTED });
        const name = `${student.first_name} ${student.last_name}`.trim();
        if (existing) {
          st = await one('UPDATE session_students SET token = $1, last_activity_at = $2 WHERE id = $3 RETURNING *', [token, now, existing.id]);
        } else {
          // Deux appareils qui choisissent le même nom au même instant : le second tombe sur
          // la contrainte UNIQUE(session_id, student_id) et reçoit le même refus qu'en séquentiel.
          st = await one(`INSERT INTO session_students (session_id, student_id, display_name, token, joined_at, last_activity_at, extra_pct)
                          VALUES ($1, $2, $3, $4, $5, $6, $7)
                          ON CONFLICT (session_id, student_id) DO NOTHING RETURNING *`,
          [session.id, student.id, name, token, now, now, student.extra_pct || 0]);
          if (!st) return reply({ error: ALREADY_CONNECTED });
        }
      } else {
        const name = String(displayName || '').trim().slice(0, 60);
        if (!name) return reply({ error: 'Merci de saisir ton prénom et nom.' });
        st = await one(`INSERT INTO session_students (session_id, student_id, display_name, token, joined_at, last_activity_at)
                        VALUES ($1, NULL, $2, $3, $4, $5) RETURNING *`,
        [session.id, `${name} (invité)`, token, now, now]);
      }
      await attachStudent(st);
      reply({ ok: true });
    });

    // Reconnexion (refresh, veille du téléphone) grâce au jeton privé stocké dans le navigateur.
    on('student:resume', async ({ sessionId, token }, cb) => {
      const reply = (r) => typeof cb === 'function' && cb(r);
      if (!token || !asId(sessionId)) return reply({ error: 'invalid_token' });
      const st = await one('SELECT * FROM session_students WHERE session_id = $1 AND token = $2', [asId(sessionId), String(token)]);
      const session = st && await getSessionRow(st.session_id);
      if (!st || !session || session.status === 'ended') return reply({ error: 'invalid_token' });
      await attachStudent(st);
      reply({ ok: true });
    });

    // Les actions élève n'utilisent QUE l'identité attachée au socket (jamais un id envoyé par le client).
    const studentOn = (event, handler) => on(event, async (payload) => {
      const sid = socket.data.sessionStudentId;
      if (!sid) return;
      const session = await getSessionRow(socket.data.sessionId);
      if (!session || session.status === 'ended') return;
      await handler(sid, payload, session);
      await query('UPDATE session_students SET last_activity_at = $1 WHERE id = $2', [nowIso(), sid]);
      await broadcastRoster(session.id);
    });

    studentOn('student:task-toggle', async (sid, { taskId, done }, session) => {
      const checklist = JSON.parse(session.checklist_json);
      if (!checklist.some((t) => t.id === taskId)) return;
      await query(`INSERT INTO session_task_status (session_id, session_student_id, task_id, done, done_at)
                   VALUES ($1, $2, $3, $4, $5)
                   ON CONFLICT (session_student_id, task_id) DO UPDATE SET done = excluded.done, done_at = excluded.done_at`,
      [session.id, sid, String(taskId), Boolean(done), done ? nowIso() : null]);
    });
    studentOn('student:comment', async (sid, { comment }) => {
      await query('UPDATE session_students SET comment = $1 WHERE id = $2', [String(comment || '').slice(0, 300), sid]);
    });
    studentOn('student:blocked', async (sid, { value }) => {
      await query('UPDATE session_students SET blocked = $1 WHERE id = $2', [Boolean(value), sid]);
    });
    // La main levée garde son heure d'arrivée : c'est l'ordre de la file côté enseignant.
    studentOn('student:hand', async (sid, { value }) => {
      if (value) await query('UPDATE session_students SET hand_raised = TRUE, hand_raised_at = COALESCE(hand_raised_at, $1) WHERE id = $2', [Date.now(), sid]);
      else await query('UPDATE session_students SET hand_raised = FALSE, hand_raised_at = NULL, hand_seen_at = NULL WHERE id = $1', [sid]);
    });
    studentOn('student:finished', async (sid, { value }) => {
      await query('UPDATE session_students SET finished = $1 WHERE id = $2', [Boolean(value), sid]);
    });

    socket.on('disconnect', () => {
      const sid = socket.data.sessionStudentId;
      if (!sid) return;
      const set = liveStudentSockets.get(sid);
      if (set) { set.delete(socket.id); if (!set.size) liveStudentSockets.delete(sid); }
      broadcastRoster(socket.data.sessionId).catch((e) => console.error('❌ seance disconnect', e));
    });
  });

  // Tick serveur : alertes de seuil + diffusion de l'état des minuteurs en cours.
  // Un seul tick à la fois : si la base est lente, on saute un battement plutôt que d'empiler.
  let ticking = false;
  const tick = setInterval(async () => {
    if (ticking) return;
    ticking = true;
    try {
      for (const { id } of await all("SELECT id FROM sessions WHERE status = 'running'")) {
        const row = await getSessionRow(id);
        if (!row) continue;
        await checkAlerts(row);
        await broadcastSessionState(row.id);
      }
    } catch (e) {
      console.error('❌ seance tick', e.message);
    } finally {
      ticking = false;
    }
  }, 1000);
  tick.unref();

  return { router };
}

module.exports = { createSeanceModule };
