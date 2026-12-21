// Quorio · duel façon QuizUp (namespace Socket.IO "/duel").
//  - 1 contre 1 sur un thème de l'arcade, 7 questions, points selon la vitesse, dernière question doublée ;
//  - adversaire en direct si quelqu'un cherche un duel sur le même thème ; sinon, après quelques
//    secondes, le « fantôme » d'un vrai joueur (sa partie enregistrée, rejouée avec ses temps de
//    réponse), et en dernier recours un robot dont le niveau suit celui du joueur ;
//  - défi entre amis par code ou lien, revanche à la fin.
// Les duels se jouent en mémoire (ils durent deux minutes) ; le résultat est enregistré à la fin :
// la partie de chaque humain devient un défi (kind = 'duel') qui compte pour l'XP, les questions vues
// et les classements, et qui pourra servir de fantôme à d'autres joueurs.
const crypto = require('crypto');
const { one, all, tx, asId } = require('../db');
const S = require('../shared/scoring');
const P = require('./progress');

const envMs = (k, d) => (process.env[k] !== undefined && process.env[k] !== '' && Number.isFinite(Number(process.env[k])) ? Number(process.env[k]) : d);
const CFG = {
  questions: 7,
  minQuestions: 3,
  maxTime: 20,                                    // secondes par question au maximum (rythme du duel)
  matchWaitMs: envMs('DUEL_MATCH_WAIT_MS', 7000), // attente d'un adversaire en direct avant le fantôme / robot
  introMs: envMs('DUEL_INTRO_MS', 3500),          // écran « VS »
  revealMs: envMs('DUEL_REVEAL_MS', 3200),        // correction entre deux questions
  botMaxMs: envMs('DUEL_BOT_MAX_MS', 0),          // 0 = rythme naturel ; les tests accélèrent le robot
  graceMs: 1500,                                  // marge réseau au-delà du temps imparti
  friendTtlMs: 15 * 60 * 1000,
  keepEndedMs: 3 * 60 * 1000,                     // un duel terminé reste en mémoire pour la revanche
};
const BOT = { name: 'Robot Quorio', avatar: '🤖', color: '#D6FF3D' };
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

function createDuel(io) {
  const nsp = io.of('/duel');
  const queue = new Map();    // themeId -> [entrée en attente d'un adversaire]
  const friends = new Map();  // code -> défi entre amis en attente
  const waiting = new Map();  // userId -> { type: 'queue' | 'friend', entry }
  const duels = new Map();    // id -> duel
  const byUser = new Map();   // userId -> duel (en cours ou terminé récemment)

  const userRoom = (uid) => `u:${uid}`;
  const toUser = (uid, ev, data) => nsp.to(userRoom(uid)).emit(ev, data);
  const isOnline = (uid) => ((nsp.adapter.rooms.get(userRoom(uid)) || { size: 0 }).size > 0);
  const humans = (d) => d.seats.filter((s) => s.kind === 'human');
  const seatOf = (d, uid) => d.seats.findIndex((s) => s.kind === 'human' && s.userId === uid);
  const broadcast = (d, ev, data) => humans(d).forEach((s) => toUser(s.userId, ev, typeof data === 'function' ? data(s) : data));

  // ------------------------------------------------------------------ données
  // Comme dans QuizUp, le niveau affiché en duel est le niveau du joueur dans le thème joué.
  async function profileOf(userId, themeId) {
    const u = await one(`SELECT u.id, u.username, u.avatar, u.color,
                           (SELECT COALESCE(SUM(score), 0) FROM challenge_attempts WHERE user_id = u.id AND theme_id = $2 AND status = 'completed') AS xp
                         FROM users u WHERE u.id = $1`, [userId, themeId]);
    if (!u) return null;
    const l = P.themeLevelInfo(u.xp);
    return { userId: u.id, name: u.username, avatar: u.avatar, color: u.color, level: l.level, title: l.title };
  }

  const themeOf = (id) => one('SELECT id, name, icon, color FROM themes WHERE id = $1', [asId(id)]);
  async function poolSize(themeId) {
    return (await one(`SELECT COUNT(*) AS n FROM questionnaire_questions qq JOIN questionnaires q ON q.id = qq.questionnaire_id
                       WHERE q.theme_id = $1 AND q.status = 'approved'`, [themeId])).n;
  }

  // Questions d'un duel entre humains ou contre le robot : les moins vues par les joueurs d'abord.
  async function pickQuestions(themeId, userIds) {
    const rows = await all(`SELECT qq.id, qq.data, qq.time_limit,
                              COALESCE((SELECT SUM(s.seen_count) FROM user_seen_questions s WHERE s.question_id = qq.id AND s.user_id = ANY($2)), 0) AS seen
                            FROM questionnaire_questions qq JOIN questionnaires q ON q.id = qq.questionnaire_id
                            WHERE q.theme_id = $1 AND q.status = 'approved'`, [themeId, userIds]);
    return shuffle(rows).sort((a, b) => a.seen - b.seen).slice(0, CFG.questions);
  }

  // Fantôme : un défi terminé par un autre joueur sur ce thème, dont on rejoue les réponses.
  async function findGhost(themeId, userId) {
    const cands = shuffle(await all(`SELECT id, user_id FROM challenge_attempts
                                     WHERE theme_id = $1 AND user_id <> $2 AND status = 'completed' AND question_count >= $3 AND correct_count > 0
                                     ORDER BY completed_at DESC LIMIT 40`, [themeId, userId, CFG.minQuestions]));
    for (const c of cands.slice(0, 6)) {
      const answers = await all(`SELECT a.position, a.ratio, a.is_correct, a.response_ms, qq.id, qq.data, qq.time_limit
                                 FROM challenge_answers a JOIN questionnaire_questions qq ON qq.id = a.question_id
                                 JOIN questionnaires q ON q.id = qq.questionnaire_id
                                 WHERE a.attempt_id = $1 AND q.status = 'approved' ORDER BY a.position LIMIT $2`, [c.id, CFG.questions]);
      if (answers.length < CFG.minQuestions) continue; // questions supprimées depuis
      const owner = await profileOf(c.user_id, themeId);
      if (owner) return { owner, attemptId: c.id, answers };
    }
    return null;
  }

  // Niveau du robot : la réussite du joueur sur ce thème (60 % sans historique), bornée.
  async function botAccuracy(themeId, userId) {
    const r = await one(`SELECT COUNT(*) AS n, COALESCE(SUM(a.ratio), 0) AS ok FROM challenge_answers a
                         JOIN challenge_attempts ca ON ca.id = a.attempt_id WHERE ca.theme_id = $1 AND ca.user_id = $2`, [themeId, userId]);
    const acc = r.n >= 5 ? Number(r.ok) / r.n : 0.6;
    return Math.min(0.85, Math.max(0.4, acc));
  }

  // ------------------------------------------------------------------ vues envoyées aux écrans
  const publicSeat = (s) => ({
    kind: s.kind, name: s.name, avatar: s.avatar, color: s.color, level: s.level, title: s.title || null, score: s.score,
    connected: s.kind !== 'human' || (isOnline(s.userId) && !s.left), ghostDate: s.ghostDate || null,
  });

  function questionOut(d) {
    const q = d.questions[d.index];
    return {
      ...d.prepared.view, index: d.index, total: d.questions.length, time: q.time,
      remainingMs: Math.max(0, d.sentAt + q.time * 1000 - Date.now()), double: d.index === d.questions.length - 1,
    };
  }

  function snapshot(d, seat) {
    const you = seatOf(d, seat.userId);
    return {
      id: d.id, theme: d.theme, via: d.via, opponentKind: d.opponentKind, total: d.questions.length, you,
      seats: d.seats.map(publicSeat), phase: d.phase, index: d.index,
      introMs: d.phase === 'intro' ? Math.max(0, d.introEndsAt - Date.now()) : 0,
      question: d.phase === 'question' ? questionOut(d) : null,
      answered: d.phase === 'question' ? d.answers.map(Boolean) : [false, false],
      reveal: d.phase === 'reveal' ? revealFor(d, seat) : null,
      end: d.phase === 'ended' && d.endInfo ? endFor(d, seat) : null,
    };
  }

  // ------------------------------------------------------------------ déroulé
  function later(d, ms, fn) {
    const t = setTimeout(() => { d.timers.delete(t); try { fn(); } catch (e) { console.error('❌ duel', e); } }, ms);
    d.timers.add(t);
  }
  const clearTimers = (d) => { d.timers.forEach(clearTimeout); d.timers.clear(); };

  async function launch({ themeId, via, specs, questions }) {
    const theme = await themeOf(themeId);
    const humanIds = specs.filter((s) => s.kind === 'human').map((s) => s.userId);
    const seenRows = await all('SELECT user_id, question_id FROM user_seen_questions WHERE user_id = ANY($1) AND question_id = ANY($2)',
      [humanIds, questions.map((q) => q.id)]);
    const seen = new Map(humanIds.map((uid) => [uid, new Set()]));
    seenRows.forEach((r) => seen.get(r.user_id).add(r.question_id));
    const d = {
      id: crypto.randomBytes(6).toString('hex'), theme, via,
      opponentKind: specs[1].kind === 'human' ? 'live' : specs[1].kind,
      seats: specs.map((s) => ({ ...s, score: 0, correct: 0, xp: 0, results: [], left: false })),
      questions: questions.map((q) => ({ id: q.id, data: q.data, time: Math.min(CFG.maxTime, Math.max(5, Number(q.time_limit) || 20)) })),
      index: -1, phase: 'intro', introEndsAt: Date.now() + CFG.introMs, prepared: null, sentAt: 0, answers: [null, null],
      timers: new Set(), seen, rematch: new Set(), endInfo: null,
    };
    duels.set(d.id, d);
    humanIds.forEach((uid) => { leaveWaiting(uid); const old = byUser.get(uid); if (old && old !== d) old.rematch.clear(); byUser.set(uid, d); });
    broadcast(d, 'duel:start', (s) => snapshot(d, s));
    later(d, CFG.introMs, () => nextQuestion(d));
    return d;
  }

  function nextQuestion(d) {
    clearTimers(d);
    d.index++;
    if (d.index >= d.questions.length) { finish(d).catch((e) => console.error('❌ duel finish', e)); return; }
    const q = d.questions[d.index];
    d.prepared = S.prepareQuestion(q.data);
    d.sentAt = Date.now();
    d.phase = 'question';
    d.answers = [null, null];
    broadcast(d, 'duel:question', questionOut(d));
    const limitMs = q.time * 1000;
    d.seats.forEach((s, i) => {
      if (s.kind === 'ghost') {
        const a = s.script[d.index];
        if (a && a.response_ms < limitMs) later(d, a.response_ms, () => record(d, i, { ratio: a.ratio, isCorrect: a.is_correct, elapsed: a.response_ms }));
      } else if (s.kind === 'bot') {
        const ms = CFG.botMaxMs ? Math.random() * CFG.botMaxMs : (0.25 + 0.5 * Math.random()) * Math.min(q.time, 12) * 1000;
        const ok = Math.random() < s.accuracy;
        later(d, ms, () => record(d, i, { ratio: ok ? 1 : 0, isCorrect: ok, elapsed: ms }));
      }
    });
    later(d, limitMs + CFG.graceMs, () => reveal(d));
    checkAllDone(d);
  }

  // Un humain parti (onglet fermé, page quittée) ne fait pas attendre l'autre, ni un fantôme qui
  // n'avait pas répondu à temps à cette question dans sa partie.
  function seatDone(d, i) {
    const s = d.seats[i];
    if (d.answers[i]) return true;
    if (s.kind === 'human') return s.left || !isOnline(s.userId);
    if (s.kind === 'ghost') { const a = s.script[d.index]; return !a || a.response_ms >= d.questions[d.index].time * 1000; }
    return false;
  }
  function checkAllDone(d) {
    if (d.phase === 'question' && d.seats.every((_, i) => seatDone(d, i))) later(d, 400, () => reveal(d));
  }

  function record(d, i, { ratio, isCorrect, elapsed }) {
    if (d.phase !== 'question' || d.answers[i]) return false;
    const q = d.questions[d.index];
    const last = d.index === d.questions.length - 1;
    const late = elapsed > q.time * 1000 + CFG.graceMs;
    const res = {
      answered: true, late, ratio: late ? 0 : ratio, isCorrect: Boolean(isCorrect) && !late,
      points: late ? 0 : S.duelPoints(ratio, elapsed, { last }), responseMs: Math.min(Math.round(elapsed), q.time * 1000),
    };
    const s = d.seats[i];
    if (s.kind === 'human') {
      const seenBefore = d.seen.get(s.userId).has(q.id);
      res.wasNew = !seenBefore;
      res.xp = late ? 0 : S.onlinePoints(ratio, elapsed, { seenBefore });
    }
    d.answers[i] = res;
    broadcast(d, 'duel:answered', { seat: i });
    checkAllDone(d);
    return true;
  }

  function revealFor(d, seat) {
    const you = seatOf(d, seat.userId);
    const mine = d.lastReveal.results[you] || {};
    return { ...d.lastReveal, results: d.lastReveal.results.map(({ xp, wasNew, ...r }) => r), xp: mine.xp || 0, wasNew: Boolean(mine.wasNew) };
  }

  function reveal(d) {
    if (d.phase !== 'question') return;
    clearTimers(d);
    d.phase = 'reveal';
    const q = d.questions[d.index];
    d.answers = d.answers.map((a, i) => a || {
      answered: false, late: true, ratio: 0, isCorrect: false, points: 0, responseMs: q.time * 1000,
      ...(d.seats[i].kind === 'human' ? { xp: 0, wasNew: !d.seen.get(d.seats[i].userId).has(q.id) } : {}),
    });
    d.seats.forEach((s, i) => {
      const a = d.answers[i];
      s.score += a.points;
      if (a.isCorrect) s.correct++;
      if (s.kind === 'human') s.xp += a.xp;
      s.results.push(a);
    });
    d.lastReveal = {
      index: d.index, correctText: S.correctAnswerDisplay(q.data), correctIndexes: S.correctChoiceIndexes(q.data),
      results: d.answers, scores: d.seats.map((s) => s.score), last: d.index === d.questions.length - 1,
    };
    broadcast(d, 'duel:reveal', (s) => revealFor(d, s));
    later(d, CFG.revealMs, () => nextQuestion(d));
  }

  async function finish(d) {
    d.phase = 'ended';
    clearTimers(d);
    const [a, b] = d.seats;
    const outcomes = a.score > b.score ? ['win', 'loss'] : a.score < b.score ? ['loss', 'win'] : ['draw', 'draw'];
    try {
      await tx(async (c) => {
        const row = (await c.query('INSERT INTO duels (theme_id, opponent_kind, via, question_count) VALUES ($1, $2, $3, $4) RETURNING id',
          [d.theme.id, d.opponentKind, d.via, d.questions.length])).rows[0];
        d.dbId = row.id;
        for (let i = 0; i < d.seats.length; i++) {
          const s = d.seats[i];
          let attemptId = s.kind === 'ghost' ? s.attemptId : null;
          if (s.kind === 'human') {
            const newCount = s.results.filter((r) => r.wasNew).length;
            const duration = s.results.reduce((t, r) => t + r.responseMs, 0);
            attemptId = (await c.query(`INSERT INTO challenge_attempts (user_id, theme_id, question_ids, question_count, current_index, score, correct_count,
                                          new_count, status, completed_at, duration_ms, kind)
                                        VALUES ($1, $2, $3, $4, $4, $5, $6, $7, 'completed', now(), $8, 'duel') RETURNING id`,
            [s.userId, d.theme.id, d.questions.map((q) => q.id), d.questions.length, s.xp, s.correct, newCount, duration])).rows[0].id;
            s.savedAttemptId = attemptId;
            for (let k = 0; k < d.questions.length; k++) {
              const q = d.questions[k];
              const r = s.results[k];
              await c.query(`INSERT INTO challenge_answers (attempt_id, question_id, position, question_text, correct_answer, is_correct, ratio, points, response_ms, was_new)
                             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
              [attemptId, q.id, k, q.data.q, S.correctAnswerDisplay(q.data), r.isCorrect, r.ratio, r.xp, r.responseMs, r.wasNew]);
              await c.query(`INSERT INTO user_seen_questions (user_id, question_id) VALUES ($1, $2)
                             ON CONFLICT (user_id, question_id) DO UPDATE SET seen_count = user_seen_questions.seen_count + 1, seen_at = now()`, [s.userId, q.id]);
            }
          }
          await c.query(`INSERT INTO duel_players (duel_id, seat, kind, user_id, name, score, correct_count, outcome, attempt_id)
                         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [row.id, i, s.kind, s.kind === 'bot' ? null : s.userId, s.name, s.score, s.correct, outcomes[i], attemptId]);
        }
      });
    } catch (e) {
      console.error('❌ duel : enregistrement impossible', e);
    }
    // Progression de chaque humain : niveau global, niveau dans le thème, succès débloqués.
    for (const s of humans(d)) {
      try {
        const xp = (await one("SELECT COALESCE(SUM(score), 0) AS xp FROM challenge_attempts WHERE user_id = $1 AND status = 'completed'", [s.userId])).xp;
        s.levelAfter = P.levelInfo(xp);
        s.levelUp = s.levelAfter.level > P.levelInfo(xp - s.xp).level;
        const txp = await P.themeXp(s.userId, d.theme.id);
        s.themeLevelAfter = P.themeLevelInfo(txp);
        s.themeLevelUp = s.themeLevelAfter.level > P.themeLevelInfo(txp - s.xp).level;
        s.achievements = s.savedAttemptId ? await P.evaluate(s.userId, { attemptId: s.savedAttemptId }) : [];
      } catch (e) { console.error('❌ duel : progression', e); }
    }
    d.endInfo = {
      outcomes, scores: d.seats.map((s) => s.score), correct: d.seats.map((s) => s.correct), duelId: d.dbId || null,
      recap: d.questions.map((q, k) => ({
        question: q.data.q, answer: S.correctAnswerDisplay(q.data),
        results: d.seats.map((s) => ({ points: s.results[k].points, isCorrect: s.results[k].isCorrect, ratio: s.results[k].ratio, answered: s.results[k].answered })),
      })),
    };
    broadcast(d, 'duel:end', (s) => endFor(d, s));
    setTimeout(() => {
      duels.delete(d.id);
      humans(d).forEach((s) => { if (byUser.get(s.userId) === d) byUser.delete(s.userId); });
    }, CFG.keepEndedMs).unref();
  }

  function endFor(d, seat) {
    const you = seatOf(d, seat.userId);
    const s = d.seats[you];
    return {
      ...d.endInfo, you, outcome: d.endInfo.outcomes[you], xp: s.xp, newCount: s.results.filter((r) => r.wasNew).length,
      level: s.levelAfter || null, levelUp: Boolean(s.levelUp), themeLevel: s.themeLevelAfter || null, themeLevelUp: Boolean(s.themeLevelUp),
      achievements: s.achievements || [], theme: d.theme, opponentKind: d.opponentKind,
      seats: d.seats.map(publicSeat), rematchAsked: [...d.rematch].map((uid) => seatOf(d, uid)),
    };
  }

  // ------------------------------------------------------------------ mise en relation
  function leaveWaiting(uid) {
    const w = waiting.get(uid);
    if (!w) return;
    waiting.delete(uid);
    clearTimeout(w.entry.timer);
    if (w.type === 'queue') {
      const list = (queue.get(w.entry.themeId) || []).filter((e) => e !== w.entry);
      if (list.length) queue.set(w.entry.themeId, list); else queue.delete(w.entry.themeId);
    } else {
      friends.delete(w.entry.code);
    }
  }

  const activeDuel = (uid) => { const d = byUser.get(uid); return d && d.phase !== 'ended' ? d : null; };

  async function launchLive(themeId, via, userIds) {
    const specs = [];
    for (const uid of userIds) specs.push({ kind: 'human', ...(await profileOf(uid, themeId)) });
    const questions = await pickQuestions(themeId, userIds);
    return launch({ themeId, via, specs, questions });
  }

  async function launchSolo(themeId, uid, via = 'random') {
    const me = { kind: 'human', ...(await profileOf(uid, themeId)) };
    const ghost = await findGhost(themeId, uid);
    if (ghost) {
      return launch({ themeId, via, questions: ghost.answers, specs: [me, {
        kind: 'ghost', userId: ghost.owner.userId, name: ghost.owner.name, avatar: ghost.owner.avatar, color: ghost.owner.color, level: ghost.owner.level,
        attemptId: ghost.attemptId, script: ghost.answers, ghostDate: (await one('SELECT completed_at FROM challenge_attempts WHERE id = $1', [ghost.attemptId])).completed_at,
      }] });
    }
    return launch({ themeId, via, questions: await pickQuestions(themeId, [uid]), specs: [me, {
      kind: 'bot', ...BOT, level: me.level, accuracy: await botAccuracy(themeId, uid),
    }] });
  }

  async function checkTheme(themeId) {
    const theme = await themeOf(themeId);
    if (!theme) return { error: 'Thème introuvable.' };
    if ((await poolSize(theme.id)) < CFG.minQuestions) return { error: `Ce thème n'a pas encore assez de questions pour un duel (${CFG.minQuestions} minimum).` };
    return { theme };
  }

  // ===================================================================
  // SOCKETS
  // ===================================================================
  nsp.use((socket, next) => {
    const sess = socket.request.session;
    socket.data.userId = sess && sess.userId ? sess.userId : null;
    next();
  });

  nsp.on('connection', (socket) => {
    const uid = socket.data.userId;
    if (uid) socket.join(userRoom(uid));

    const on = (event, fn) => socket.on(event, async (payload, cb) => {
      const reply = typeof cb === 'function' ? cb : () => {};
      if (!uid) return reply({ error: 'Connecte-toi pour jouer en duel.' });
      try { await fn(payload || {}, reply); } catch (e) {
        console.error(`❌ duel ${event}`, e);
        reply({ error: 'Erreur du serveur, réessaie.' });
      }
    });

    // Reprise (rechargement de page, retour sur l'écran du duel).
    on('duel:resume', async (p, reply) => {
      const d = byUser.get(uid);
      if (d && (d.phase !== 'ended' || p.includeEnded)) {
        const s = d.seats[seatOf(d, uid)];
        s.left = false;
        broadcast(d, 'duel:presence', { seat: seatOf(d, uid), connected: true });
        return reply({ duel: snapshot(d, s) });
      }
      reply({ none: true });
    });

    // Duel au hasard sur un thème.
    on('duel:search', async ({ themeId }, reply) => {
      const cur = activeDuel(uid);
      if (cur) return reply({ duel: snapshot(cur, cur.seats[seatOf(cur, uid)]) });
      leaveWaiting(uid);
      const { theme, error } = await checkTheme(themeId);
      if (error) return reply({ error });
      if (activeDuel(uid)) return reply({ error: 'Tu es déjà en duel.' });
      const list = queue.get(theme.id) || [];
      const rival = list.find((e) => e.userId !== uid && isOnline(e.userId) && !activeDuel(e.userId));
      if (rival) {
        leaveWaiting(rival.userId);
        reply({ matched: true, theme });
        await launchLive(theme.id, 'random', [rival.userId, uid]);
        return;
      }
      const entry = { userId: uid, themeId: theme.id };
      entry.timer = setTimeout(() => {
        if (!waiting.get(uid) || waiting.get(uid).entry !== entry) return;
        leaveWaiting(uid);
        launchSolo(theme.id, uid).catch((e) => { console.error('❌ duel fallback', e); toUser(uid, 'duel:error', { error: 'Impossible de lancer le duel, réessaie.' }); });
      }, CFG.matchWaitMs);
      queue.set(theme.id, [...list, entry]);
      waiting.set(uid, { type: 'queue', entry });
      reply({ waiting: true, waitMs: CFG.matchWaitMs, theme });
    });

    // Défi entre amis : un code (et un lien) à partager.
    on('duel:friend', async ({ themeId }, reply) => {
      if (activeDuel(uid)) return reply({ error: 'Tu es déjà en duel.' });
      leaveWaiting(uid);
      const { theme, error } = await checkTheme(themeId);
      if (error) return reply({ error });
      let code;
      do { code = Array.from({ length: 5 }, () => CODE_CHARS[crypto.randomInt(CODE_CHARS.length)]).join(''); } while (friends.has(code));
      const entry = { code, userId: uid, themeId: theme.id, host: await profileOf(uid, theme.id) };
      entry.timer = setTimeout(() => { if (friends.get(code) === entry) { leaveWaiting(uid); toUser(uid, 'duel:error', { error: 'Ton défi a expiré : personne ne l\'a accepté.' }); } }, CFG.friendTtlMs);
      friends.set(code, entry);
      waiting.set(uid, { type: 'friend', entry });
      reply({ code, theme });
    });

    on('duel:info', async ({ code }, reply) => {
      const entry = friends.get(String(code || '').toUpperCase());
      if (!entry) return reply({ error: 'Ce défi n\'existe pas ou a expiré.' });
      reply({ host: { name: entry.host.name, avatar: entry.host.avatar, color: entry.host.color, level: entry.host.level }, theme: await themeOf(entry.themeId), mine: entry.userId === uid });
    });

    on('duel:join', async ({ code }, reply) => {
      const entry = friends.get(String(code || '').toUpperCase());
      if (!entry) return reply({ error: 'Ce défi n\'existe pas ou a expiré.' });
      if (entry.userId === uid) return reply({ error: 'C\'est ton propre défi : envoie le lien à un ami.' });
      if (activeDuel(uid)) return reply({ error: 'Tu es déjà en duel.' });
      if (!isOnline(entry.userId)) { leaveWaiting(entry.userId); return reply({ error: 'Ton ami n\'est plus connecté.' }); }
      leaveWaiting(entry.userId);
      reply({ ok: true });
      await launchLive(entry.themeId, 'friend', [entry.userId, uid]);
    });

    on('duel:cancel', async (p, reply) => { leaveWaiting(uid); reply({ ok: true }); });

    // Quitter l'écran du duel : l'adversaire n'attend plus nos réponses.
    on('duel:leave', async (p, reply) => {
      leaveWaiting(uid);
      const d = activeDuel(uid);
      if (d) {
        d.seats[seatOf(d, uid)].left = true;
        broadcast(d, 'duel:presence', { seat: seatOf(d, uid), connected: false });
        checkAllDone(d);
      }
      reply({ ok: true });
    });

    on('duel:answer', async ({ submission }, reply) => {
      const d = activeDuel(uid);
      if (!d || d.phase !== 'question') return reply({ error: 'Aucune question en cours.' });
      const i = seatOf(d, uid);
      if (d.answers[i]) return reply({ error: 'Tu as déjà répondu.' });
      const q = d.questions[d.index];
      const { isCorrect, ratio } = S.checkAnswer(q.data, d.prepared.secret, submission || {});
      record(d, i, { ratio, isCorrect, elapsed: Date.now() - d.sentAt });
      reply({ ok: true });
    });

    // Revanche : contre un humain, il faut que les deux la demandent.
    on('duel:rematch', async (p, reply) => {
      const d = byUser.get(uid);
      if (!d || d.phase !== 'ended') return reply({ error: 'Aucun duel terminé à rejouer.' });
      if (d.opponentKind !== 'live') {
        reply({ ok: true });
        await launchSolo(d.theme.id, uid, 'rematch');
        return;
      }
      const other = d.seats.find((s) => s.userId !== uid);
      if (byUser.get(other.userId) !== d || !isOnline(other.userId)) return reply({ error: `${other.name} est déjà reparti.` });
      d.rematch.add(uid);
      if (d.rematch.size < 2) {
        toUser(other.userId, 'duel:rematch', { seat: seatOf(d, uid), name: d.seats[seatOf(d, uid)].name });
        return reply({ waiting: true });
      }
      d.rematch.clear();
      reply({ ok: true });
      await launchLive(d.theme.id, 'rematch', d.seats.map((s) => s.userId));
    });

    socket.on('disconnect', () => {
      if (!uid || isOnline(uid)) return; // un autre onglet du joueur est encore ouvert
      leaveWaiting(uid);
      const d = activeDuel(uid);
      if (d) { broadcast(d, 'duel:presence', { seat: seatOf(d, uid), connected: false }); checkAllDone(d); }
    });
  });

  return { config: CFG };
}

module.exports = { createDuel, DUEL_CONFIG: CFG };
