// Quorio, mode classe : moteur temps réel des parties (namespace Socket.IO "/quiz").
//  - rythme « piloté » : tout le monde voit la même question, le prof passe à la suivante ;
//  - rythme « autonome » (et devoir à la maison) : chacun avance à son rythme, le prof suit
//    un tableau de bord de progression.
// Les parties et les réponses sont en base : un redémarrage du serveur ne perd ni les joueurs ni
// les scores (l'état en mémoire est reconstruit depuis PostgreSQL au retour des écrans).
const crypto = require('crypto');
const { query, one, all, asId, isUniqueViolation } = require('../db');
const { isStaffRole } = require('../accounts');
const { withRanks } = require('../room');
const S = require('../shared/scoring');

const LATE_GRACE_MS = 3000; // marge réseau au-delà du temps imparti (rythme autonome)

function createQuizLive(io) {
  const nsp = io.of('/quiz');
  const live = new Map();   // gameId -> état en mémoire
  const queues = new Map(); // gameId -> promesse : les actions d'une même partie passent une par une

  const roomAll = (id) => `g:${id}`;
  const roomHost = (id) => `g:${id}:host`;
  const roomPlayer = (pid) => `p:${pid}`;

  // Sérialise les traitements d'une partie (évite les doubles révélations, doubles scores…).
  function withGame(gameId, fn) {
    const prev = queues.get(gameId) || Promise.resolve();
    const next = prev.then(fn, fn);
    const settled = next.catch(() => {});
    queues.set(gameId, settled);
    settled.then(() => { if (queues.get(gameId) === settled) queues.delete(gameId); });
    return next;
  }

  async function getState(gameId) {
    if (live.has(gameId)) return live.get(gameId);
    const g = await one('SELECT * FROM quiz_games WHERE id = $1', [gameId]);
    if (!g || g.status === 'ended') return null;
    const cls = g.class_id ? await one('SELECT c.name, (SELECT COUNT(*) FROM students s WHERE s.class_id = c.id)::int AS n FROM classes c WHERE c.id = $1', [g.class_id]) : null;
    const st = {
      id: g.id, pin: g.pin, title: g.title, ownerId: g.owner_id,
      classId: cls ? g.class_id : null, className: cls ? cls.name : null, classSize: cls ? cls.n : 0,
      cfg: { mode: g.mode, pacing: g.pacing, revealMode: g.reveal_mode, showRecap: g.show_recap, speed: g.speed_scoring, deadline: g.deadline },
      questions: g.questions.map((q) => {
        const { time, ...data } = q;
        return { data, time: Number(time) || 20 };
      }),
      // Une partie pilotée interrompue par un redémarrage reprend sur la question en cours, révélée.
      phase: g.status === 'question' ? 'reveal' : g.status,
      index: g.current_index,
      prepared: null, startedAt: 0, endsAt: 0, timer: null,
      answered: new Map(), lastReveal: null,
      selfPrepared: new Map(), // rythme autonome : playerId -> { index, prepared, sentAt }
    };
    if (st.phase === 'reveal' && st.index >= 0) st.prepared = S.prepareQuestion(st.questions[st.index].data);
    live.set(gameId, st);
    return st;
  }

  const publicCfg = (st) => ({
    id: st.id, pin: st.pin, title: st.title, total: st.questions.length, ...st.cfg,
    className: st.className, classSize: st.classSize,
  });

  const playersOf = (gameId) => all(
    'SELECT id, nickname, user_id, score, current_index, finished, connected FROM quiz_players WHERE game_id = $1 ORDER BY created_at', [gameId]);

  async function broadcastPlayers(st) {
    const players = await playersOf(st.id);
    nsp.to(roomAll(st.id)).emit('players', players.map((p) => ({ id: p.id, nickname: p.nickname, connected: p.connected })));
    if (st.cfg.pacing === 'self') {
      nsp.to(roomHost(st.id)).emit('progress', {
        total: st.questions.length,
        players: withRanks(players.map((p) => ({ id: p.id, nickname: p.nickname, score: p.score, current: p.current_index, finished: p.finished, connected: p.connected })), (p) => p.score),
      });
    }
  }

  function questionPayload(st, index, prepared, sentAt) {
    const q = st.questions[index];
    return {
      index, total: st.questions.length, time: q.time,
      remainingMs: Math.max(0, sentAt + q.time * 1000 - Date.now()),
      speed: st.cfg.speed, graded: S.isGraded(q.data), ...prepared.view,
    };
  }

  // Valeurs de soumission acceptées (rien d'autre n'est stocké).
  function sanitize(sub) {
    const s = sub && typeof sub === 'object' ? sub : {};
    const out = {};
    if (Number.isInteger(s.choice)) out.choice = s.choice;
    if (Array.isArray(s.choices)) out.choices = s.choices.filter(Number.isInteger).slice(0, 6);
    if (typeof s.text === 'string') out.text = s.text.trim().slice(0, 500);
    if (typeof s.value === 'number' || (typeof s.value === 'string' && s.value.trim() !== '' && Number.isFinite(Number(s.value)))) out.value = Number(s.value);
    if (Array.isArray(s.order)) out.order = s.order.map(String).slice(0, 8);
    if (Array.isArray(s.pairs)) out.pairs = s.pairs.slice(0, 8).map((p) => ({ leftId: String(p && p.leftId), rightId: String(p && p.rightId) }));
    return out;
  }

  // Note et enregistre une réponse. Renvoie null si le joueur avait déjà répondu à cette question.
  async function recordAnswer(st, playerId, index, prepared, submission, elapsedMs, { late = false } = {}) {
    const q = st.questions[index].data;
    const sub = sanitize(submission);
    const graded = S.isGraded(q);
    const { isCorrect, ratio } = graded ? S.checkAnswer(q, prepared.secret, sub) : { isCorrect: false, ratio: 0 };
    const points = graded && !late ? S.computePoints(ratio, elapsedMs, { speed: st.cfg.speed }) : 0;
    const r = await query(`INSERT INTO quiz_answers (game_id, player_id, question_index, submission, is_correct, ratio, points, response_ms)
                           VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT (player_id, question_index) DO NOTHING`,
    [st.id, playerId, index, JSON.stringify(sub), isCorrect, ratio, points, Math.round(elapsedMs)]);
    if (!r.rowCount) return null;
    const p = await one('UPDATE quiz_players SET score = score + $1 WHERE id = $2 RETURNING score', [points, playerId]);
    return { isCorrect, ratio, points, score: p ? p.score : 0, graded, yourAnswer: S.submissionDisplay(q, prepared.secret, sub) };
  }

  async function rankOf(st, playerId) {
    const ranked = withRanks(await playersOf(st.id), (p) => p.score);
    const me = ranked.find((p) => p.id === playerId);
    return { rank: me ? me.rank : null, of: ranked.length };
  }

  async function buildRecap(st, playerId) {
    const answers = await all('SELECT question_index, submission, is_correct, ratio, points FROM quiz_answers WHERE player_id = $1', [playerId]);
    return st.questions.map((q, i) => {
      const a = answers.find((x) => x.question_index === i);
      return {
        index: i, q: q.data.q, type: q.data.type, graded: S.isGraded(q.data),
        correct: S.correctAnswerDisplay(q.data),
        answered: Boolean(a), isCorrect: a ? a.is_correct : false, ratio: a ? a.ratio : 0, points: a ? a.points : 0,
        yourAnswer: a ? S.submissionDisplay(q.data, {}, a.submission) : '',
      };
    });
  }

  // ===================================================================
  // RYTHME PILOTÉ
  // ===================================================================
  async function startQuestion(st, index) {
    clearTimeout(st.timer);
    st.index = index;
    st.phase = 'question';
    st.answered = new Map();
    st.prepared = S.prepareQuestion(st.questions[index].data);
    st.startedAt = Date.now();
    st.endsAt = st.startedAt + st.questions[index].time * 1000;
    st.lastReveal = null;
    await query("UPDATE quiz_games SET status = 'question', current_index = $1 WHERE id = $2", [index, st.id]);
    nsp.to(roomAll(st.id)).emit('question', questionPayload(st, index, st.prepared, st.startedAt));
    st.timer = setTimeout(() => withGame(st.id, () => revealQuestion(st)).catch((e) => console.error('❌ quiz reveal', e)),
      st.questions[index].time * 1000 + 400);
  }

  function revealStats(st, rows, players) {
    const q = st.questions[st.index].data;
    const subs = rows.map((r) => r.submission);
    if (q.type === 'qcm' || q.type === 'vrai_faux') {
      const n = q.type === 'vrai_faux' ? 2 : q.choices.length;
      const counts = Array(n).fill(0);
      subs.forEach((s) => (Array.isArray(s.choices) ? s.choices : [s.choice]).forEach((i) => { if (Number.isInteger(i) && i < n) counts[i]++; }));
      return { counts };
    }
    if (q.type === 'curseur') return { values: subs.map((s) => s.value).filter(Number.isFinite) };
    if (q.type === 'texte_libre' || q.type === 'nuage_mots') {
      const groups = new Map();
      for (const s of subs) {
        const key = S.normalizeText(s.text);
        if (!key) continue;
        const g = groups.get(key) || { text: String(s.text).trim().slice(0, 40), count: 0 };
        g.count++;
        groups.set(key, g);
      }
      const list = [...groups.entries()].map(([key, g]) => ({
        ...g, correct: q.type === 'texte_libre' ? q.answers.some((a) => S.normalizeText(a) === key) : undefined,
      })).sort((a, b) => b.count - a.count).slice(0, q.type === 'nuage_mots' ? 60 : 12);
      return { words: list };
    }
    if (q.type === 'question_ouverte') {
      const nick = new Map(players.map((p) => [p.id, p.nickname]));
      return { responses: rows.filter((r) => r.submission.text).map((r) => ({ nickname: nick.get(r.player_id) || '?', text: r.submission.text })) };
    }
    const full = rows.filter((r) => r.ratio >= 1).length;
    const zero = rows.filter((r) => r.ratio <= 0).length;
    return { full, partial: rows.length - full - zero, zero, avg: rows.length ? Math.round(100 * rows.reduce((s, r) => s + r.ratio, 0) / rows.length) : 0 };
  }

  async function revealQuestion(st) {
    if (st.phase !== 'question') return;
    clearTimeout(st.timer);
    st.phase = 'reveal';
    await query("UPDATE quiz_games SET status = 'reveal' WHERE id = $1", [st.id]);
    const q = st.questions[st.index].data;
    const rows = await all('SELECT player_id, submission, is_correct, ratio, points FROM quiz_answers WHERE game_id = $1 AND question_index = $2', [st.id, st.index]);
    const players = await playersOf(st.id);
    // Après un redémarrage, les réponses déjà en base ne sont plus en mémoire : on les reprend.
    for (const r of rows) {
      if (!st.answered.has(r.player_id)) {
        st.answered.set(r.player_id, { isCorrect: r.is_correct, ratio: r.ratio, points: r.points, yourAnswer: S.submissionDisplay(q, st.prepared.secret, r.submission) });
      }
    }
    const gains = new Map(rows.map((r) => [r.player_id, r.points]));
    const ranked = withRanks(players.map((p) => ({ id: p.id, nickname: p.nickname, score: p.score, gain: gains.get(p.id) || 0 })), (p) => p.score);
    st.lastReveal = {
      index: st.index, total: st.questions.length, ...st.prepared.view, graded: S.isGraded(q),
      correctText: S.correctAnswerDisplay(q), correctIndexes: S.correctChoiceIndexes(q),
      correctValue: q.type === 'curseur' ? q.correct : undefined, tolerance: q.type === 'curseur' ? q.tolerance : undefined,
      correctOrder: q.type === 'puzzle' ? q.items : undefined, correctPairs: q.type === 'association' ? q.pairs : undefined,
      answeredCount: rows.length, playerCount: players.length,
      stats: revealStats(st, rows, players),
      leaderboard: ranked.slice(0, 10),
      isLast: st.index >= st.questions.length - 1,
    };
    nsp.to(roomHost(st.id)).emit('reveal', st.lastReveal);
    for (const p of ranked) nsp.to(roomPlayer(p.id)).emit('result', playerResult(st, p.id, ranked));
  }

  function playerResult(st, playerId, ranked) {
    const q = st.questions[st.index].data;
    const a = st.answered.get(playerId);
    const me = ranked.find((p) => p.id === playerId);
    const base = { index: st.index, answered: Boolean(a), graded: S.isGraded(q), score: me ? me.score : 0, rank: me ? me.rank : null, of: ranked.length };
    if (st.cfg.revealMode === 'at_end') return { ...base, deferred: true };
    return { ...base, isCorrect: a ? a.isCorrect : false, ratio: a ? a.ratio : 0, points: a ? a.points : 0, yourAnswer: a ? a.yourAnswer : '', correctText: S.correctAnswerDisplay(q) };
  }

  async function endGame(st) {
    clearTimeout(st.timer);
    st.phase = 'ended';
    await query("UPDATE quiz_games SET status = 'ended', ended_at = now() WHERE id = $1 AND status <> 'ended'", [st.id]);
    const ranked = withRanks((await playersOf(st.id)).map((p) => ({ id: p.id, nickname: p.nickname, score: p.score })), (p) => p.score);
    nsp.to(roomHost(st.id)).emit('end', { leaderboard: ranked });
    for (const p of ranked) {
      const recap = st.cfg.showRecap === 'answers' ? await buildRecap(st, p.id) : null;
      nsp.to(roomPlayer(p.id)).emit('end', { leaderboard: ranked.slice(0, 10), you: { score: p.score, rank: p.rank, of: ranked.length }, recap });
    }
    live.delete(st.id);
  }

  // ===================================================================
  // RYTHME AUTONOME / DEVOIR
  // ===================================================================
  async function sendSelfQuestion(st, socket, player) {
    if (player.current_index >= st.questions.length) {
      if (!player.finished) await query('UPDATE quiz_players SET finished = TRUE WHERE id = $1', [player.id]);
      const recap = st.cfg.showRecap === 'answers' ? await buildRecap(st, player.id) : null;
      socket.emit('finished', { score: player.score, total: st.questions.length, ...(await rankOf(st, player.id)), recap });
      return;
    }
    let cur = st.selfPrepared.get(player.id);
    if (!cur || cur.index !== player.current_index) {
      cur = { index: player.current_index, prepared: S.prepareQuestion(st.questions[player.current_index].data), sentAt: Date.now() };
      st.selfPrepared.set(player.id, cur);
    }
    socket.emit('question', questionPayload(st, cur.index, cur.prepared, cur.sentAt));
  }

  const deadlinePassed = (st) => st.cfg.deadline && new Date(st.cfg.deadline) < new Date();

  // Clôture automatique des devoirs dont la date limite est passée.
  async function sweepDeadlines() {
    const rows = await all(`SELECT id FROM quiz_games WHERE mode = 'homework' AND status <> 'ended' AND deadline IS NOT NULL AND deadline < now()`);
    for (const r of rows) {
      await withGame(r.id, async () => {
        const st = await getState(r.id);
        if (st) await endGame(st);
      });
    }
  }
  setInterval(() => sweepDeadlines().catch((e) => console.error('⚠️  quiz deadlines', e.message)), 60 * 1000).unref();

  // ===================================================================
  // SOCKETS
  // ===================================================================
  nsp.use((socket, next) => {
    const sess = socket.request.session;
    socket.data.userId = sess && sess.userId ? sess.userId : null;
    socket.data.role = sess && sess.role ? sess.role : null;
    next();
  });

  nsp.on('connection', (socket) => {
    const on = (event, fn) => socket.on(event, async (payload, cb) => {
      const reply = typeof cb === 'function' ? cb : () => {};
      try { await fn(payload || {}, reply); } catch (e) {
        console.error(`❌ quiz ${event}`, e);
        reply({ error: 'Erreur du serveur, réessaie.' });
      }
    });
    const gameOf = () => socket.data.gameId;

    // ---------------- ÉCRAN DE PROJECTION (prof) ----------------
    on('host:join', async ({ pin }, reply) => {
      if (!socket.data.userId || !isStaffRole(socket.data.role)) return reply({ error: 'Connecte-toi avec un compte prof.' });
      const g = await one("SELECT id, owner_id FROM quiz_games WHERE pin = $1 AND status <> 'ended'", [String(pin || '')]);
      if (!g) return reply({ error: 'Partie introuvable ou terminée.' });
      if (g.owner_id !== socket.data.userId && socket.data.role !== 'admin') return reply({ error: 'Cette partie appartient à un autre compte.' });
      await withGame(g.id, async () => {
        const st = await getState(g.id);
        if (!st) return reply({ error: 'Partie terminée.' });
        socket.data.gameId = st.id;
        socket.data.isHost = true;
        socket.join(roomAll(st.id));
        socket.join(roomHost(st.id));
        const players = await playersOf(st.id);
        reply({ ok: true, game: publicCfg(st), phase: st.phase, players: players.map((p) => ({ id: p.id, nickname: p.nickname, connected: p.connected })) });
        if (st.phase === 'question') {
          socket.emit('question', questionPayload(st, st.index, st.prepared, st.startedAt));
          socket.emit('answers', { count: st.answered.size, total: players.length });
        } else if (st.phase === 'reveal' && st.lastReveal) socket.emit('reveal', st.lastReveal);
        else if (st.phase === 'reveal') await revealAgain(st);
        if (st.cfg.pacing === 'self') await broadcastPlayers(st);
      });
    });

    // Après un redémarrage, une question en cours est relancée en « révélée » sans statistiques en mémoire.
    async function revealAgain(st) {
      st.phase = 'question';
      await revealQuestion(st);
    }

    const hostOn = (event, fn) => on(event, async (payload, reply) => {
      if (!socket.data.isHost || !gameOf()) return reply({ error: 'Non autorisé.' });
      await withGame(gameOf(), async () => {
        const st = await getState(gameOf());
        if (!st) return reply({ error: 'Partie terminée.' });
        await fn(st, payload, reply);
      });
    });

    hostOn('host:start', async (st, _p, reply) => {
      if (st.phase !== 'lobby') return reply({ error: 'La partie a déjà commencé.' });
      if (st.cfg.pacing === 'host') {
        await startQuestion(st, 0);
      } else {
        st.phase = 'active';
        await query("UPDATE quiz_games SET status = 'active' WHERE id = $1", [st.id]);
        nsp.to(roomAll(st.id)).emit('started', {});
        for (const s of await nsp.in(roomAll(st.id)).fetchSockets()) {
          if (!s.data.playerId) continue;
          const p = await one('SELECT * FROM quiz_players WHERE id = $1', [s.data.playerId]);
          const real = nsp.sockets.get(s.id);
          if (p && real) await sendSelfQuestion(st, real, p);
        }
        await broadcastPlayers(st);
      }
      reply({ ok: true });
    });

    hostOn('host:reveal', async (st, _p, reply) => {
      if (st.cfg.pacing !== 'host' || st.phase !== 'question') return reply({ error: 'Rien à révéler.' });
      await revealQuestion(st);
      reply({ ok: true });
    });

    hostOn('host:next', async (st, _p, reply) => {
      if (st.cfg.pacing !== 'host') return reply({ error: 'Rythme autonome.' });
      if (st.phase === 'question') { await revealQuestion(st); return reply({ ok: true }); }
      if (st.phase !== 'reveal') return reply({ error: 'Pas maintenant.' });
      if (st.index + 1 >= st.questions.length) await endGame(st);
      else await startQuestion(st, st.index + 1);
      reply({ ok: true });
    });

    hostOn('host:end', async (st, _p, reply) => { await endGame(st); reply({ ok: true }); });

    // Retirer un joueur (pseudo inapproprié…). Il pourra revenir avec un autre pseudo.
    hostOn('host:kick', async (st, { playerId }, reply) => {
      const pid = asId(playerId);
      const r = await query('DELETE FROM quiz_players WHERE id = $1 AND game_id = $2', [pid, st.id]);
      if (!r.rowCount) return reply({ error: 'Joueur introuvable.' });
      st.answered.delete(pid);
      nsp.to(roomPlayer(pid)).emit('kicked', {});
      for (const s of await nsp.in(roomPlayer(pid)).fetchSockets()) { s.leave(roomAll(st.id)); s.data.playerId = null; }
      await broadcastPlayers(st);
      reply({ ok: true });
    });

    // ---------------- JOUEUR ----------------
    on('player:join', async ({ pin, nickname, token, studentId }, reply) => {
      const g = await one("SELECT id FROM quiz_games WHERE pin = $1 AND status <> 'ended'", [String(pin || '')]);
      if (!g) return reply({ error: 'Code introuvable ou partie terminée.' });
      await withGame(g.id, async () => {
        const st = await getState(g.id);
        if (!st) return reply({ error: 'Partie terminée.' });
        let player = token ? await one('SELECT * FROM quiz_players WHERE game_id = $1 AND token = $2', [st.id, String(token)]) : null;
        if (!player && st.classId) {
          // Partie d'une classe : l'élève choisit son nom dans la liste (pas de pseudo libre).
          const student = asId(studentId) ? await one('SELECT * FROM students WHERE id = $1 AND class_id = $2', [asId(studentId), st.classId]) : null;
          if (!student) return reply({ error: 'Choisis ton nom dans la liste de la classe.' });
          const existing = await one('SELECT * FROM quiz_players WHERE game_id = $1 AND student_id = $2', [st.id, student.id]);
          if (existing) {
            // Reprise de sa place seulement si l'élève n'est plus connecté ailleurs.
            if ((await nsp.in(roomPlayer(existing.id)).fetchSockets()).length) return reply({ error: 'Ce nom est déjà connecté sur un autre appareil. Préviens ton prof si ce n\'est pas toi.' });
            player = await one('UPDATE quiz_players SET token = $1, connected = TRUE WHERE id = $2 RETURNING *', [crypto.randomBytes(16).toString('hex'), existing.id]);
          } else {
            if (st.cfg.pacing === 'host' && st.phase !== 'lobby') return reply({ error: 'La partie a déjà commencé.' });
            if (deadlinePassed(st)) return reply({ error: 'La date limite de ce devoir est passée.' });
            const full = `${student.first_name} ${student.last_name}`.trim().replace(/\s+/g, ' ') || 'Élève';
            for (const nick of [full.slice(0, 40), `${full.slice(0, 34)} (${student.id})`]) {
              try {
                player = await one(`INSERT INTO quiz_players (game_id, user_id, student_id, nickname, token) VALUES ($1, $2, $3, $4, $5)
                                    ON CONFLICT (game_id, student_id) WHERE student_id IS NOT NULL DO NOTHING RETURNING *`,
                [st.id, socket.data.userId, student.id, nick, crypto.randomBytes(16).toString('hex')]);
                if (!player) return reply({ error: 'Ce nom vient d\'être pris sur un autre appareil.' });
                break;
              } catch (e) {
                if (!isUniqueViolation(e)) throw e; // homonyme : on distingue avec l'identifiant
              }
            }
            if (!player) return reply({ error: 'Impossible de rejoindre, réessaie.' });
          }
        } else if (!player) {
          if (st.cfg.pacing === 'host' && st.phase !== 'lobby') return reply({ error: 'La partie a déjà commencé.' });
          if (deadlinePassed(st)) return reply({ error: 'La date limite de ce devoir est passée.' });
          const nick = String(nickname || '').trim().replace(/\s+/g, ' ').slice(0, 20);
          if (!nick) return reply({ error: 'Choisis un pseudo.' });
          try {
            player = await one('INSERT INTO quiz_players (game_id, user_id, nickname, token) VALUES ($1, $2, $3, $4) RETURNING *',
              [st.id, socket.data.userId, nick, crypto.randomBytes(16).toString('hex')]);
          } catch (e) {
            if (!isUniqueViolation(e)) throw e;
            return reply({ error: 'Ce pseudo est déjà pris dans cette partie.' });
          }
        } else {
          await query('UPDATE quiz_players SET connected = TRUE WHERE id = $1', [player.id]);
        }
        socket.data.gameId = st.id;
        socket.data.playerId = player.id;
        socket.join(roomAll(st.id));
        socket.join(roomPlayer(player.id));
        reply({ ok: true, playerId: player.id, token: player.token, nickname: player.nickname, game: publicCfg(st), phase: st.phase, score: player.score });
        await broadcastPlayers(st);

        // Reprise de la partie là où elle en est.
        if (st.cfg.pacing === 'host') {
          if (st.phase === 'question') {
            if (st.answered.has(player.id)) socket.emit('answered', { index: st.index });
            else socket.emit('question', questionPayload(st, st.index, st.prepared, st.startedAt));
          } else if (st.phase === 'reveal' && st.lastReveal) {
            const ranked = withRanks(await playersOf(st.id), (p) => p.score);
            socket.emit('result', playerResult(st, player.id, ranked));
          }
        } else if (st.phase === 'active') {
          await sendSelfQuestion(st, socket, player);
        }
      });
    });

    const playerOn = (event, fn) => on(event, async (payload, reply) => {
      if (!socket.data.playerId || !gameOf()) return reply({ error: 'Rejoins d\'abord une partie.' });
      await withGame(gameOf(), async () => {
        const st = await getState(gameOf());
        if (!st) return reply({ error: 'Partie terminée.' });
        const player = await one('SELECT * FROM quiz_players WHERE id = $1 AND game_id = $2', [socket.data.playerId, st.id]);
        if (!player) return reply({ error: 'Tu as été retiré de la partie.' });
        await fn(st, player, payload, reply);
      });
    });

    // Rythme piloté : une réponse par question, avant la fin du temps.
    playerOn('player:answer', async (st, player, { index, submission }, reply) => {
      if (st.cfg.pacing !== 'host' || st.phase !== 'question') return reply({ error: 'Trop tard !' });
      if (index !== undefined && index !== st.index) return reply({ error: 'Question terminée.' });
      if (st.answered.has(player.id)) return reply({ error: 'Déjà répondu.' });
      const res = await recordAnswer(st, player.id, st.index, st.prepared, submission, Date.now() - st.startedAt);
      if (!res) return reply({ error: 'Déjà répondu.' });
      st.answered.set(player.id, res);
      reply({ ok: true });
      const total = (await one('SELECT COUNT(*) AS n FROM quiz_players WHERE game_id = $1 AND connected', [st.id])).n;
      nsp.to(roomHost(st.id)).emit('answers', { count: st.answered.size, total });
      if (st.answered.size >= total) await revealQuestion(st); // tout le monde a répondu : on n'attend pas la fin du temps
    });

    // Rythme autonome : on répond, on voit (ou non) la correction, puis on demande la suivante.
    playerOn('player:submit', async (st, player, { index, submission }, reply) => {
      if (st.cfg.pacing !== 'self' || st.phase !== 'active') return reply({ error: 'La partie n\'est pas ouverte.' });
      if (deadlinePassed(st)) return reply({ error: 'La date limite est passée.' });
      const cur = st.selfPrepared.get(player.id);
      if (!cur || cur.index !== player.current_index || (index !== undefined && index !== cur.index)) return reply({ error: 'Question périmée, recharge la page.' });
      const elapsed = Date.now() - cur.sentAt;
      const late = elapsed > st.questions[cur.index].time * 1000 + LATE_GRACE_MS;
      const res = await recordAnswer(st, player.id, cur.index, cur.prepared, submission, elapsed, { late });
      const upd = await one('UPDATE quiz_players SET current_index = current_index + 1 WHERE id = $1 AND current_index = $2 RETURNING current_index, score',
        [player.id, cur.index]);
      st.selfPrepared.delete(player.id);
      const q = st.questions[cur.index].data;
      const score = upd ? upd.score : player.score;
      if (!res || st.cfg.revealMode === 'at_end') reply({ ok: true, deferred: true, graded: S.isGraded(q), score });
      else reply({ ok: true, ...res, late, score, correctText: S.correctAnswerDisplay(q) });
      await broadcastPlayers(st);
    });

    playerOn('player:next', async (st, player, _p, reply) => {
      if (st.cfg.pacing !== 'self' || st.phase !== 'active') return reply({ error: 'La partie n\'est pas ouverte.' });
      reply({ ok: true });
      await sendSelfQuestion(st, socket, player);
      if (player.current_index >= st.questions.length) await broadcastPlayers(st);
    });

    socket.on('disconnect', () => {
      const pid = socket.data.playerId;
      const gid = gameOf();
      if (!pid || !gid) return;
      withGame(gid, async () => {
        // Un autre onglet du même joueur peut encore être connecté.
        if ((await nsp.in(roomPlayer(pid)).fetchSockets()).length) return;
        await query('UPDATE quiz_players SET connected = FALSE WHERE id = $1', [pid]);
        const st = live.get(gid);
        if (st) await broadcastPlayers(st);
      }).catch((e) => console.error('❌ quiz disconnect', e));
    });
  });

  return { nsp };
}

module.exports = { createQuizLive };
