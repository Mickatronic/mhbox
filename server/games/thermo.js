// 🌡️ Thermomètre — « De 0 à 10, la pizza à l'ananas, c'est acceptable ? ». Chacun donne son avis
// (0 à 10), puis parie sur la MOYENNE du groupe. Révélation : la répartition des avis et la moyenne.
// Points : 100 pour un pari exact, −25 par point d'écart (jamais négatif). On apprend à connaître
// ses amis ! Contenu : packs « thermo » { questions: [{ q, low, high }] } (libellés des extrémités).
const { loadPacks, shuffle } = require('../content');
const { scheduleTimer, clearTimer } = require('../timerUtil');
const { endMiniGame } = require('../hub');

const clampInt = (v, min, max, def) => {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
};
const nameOf = (room, id) => { const p = room.players.get(id); return p ? p.name : '?'; };
const num = (v, step) => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  return Math.min(10, Math.max(0, Math.round(n / step) * step));
};

function loadQuestions(packNames) {
  const out = [];
  const seen = new Set();
  for (const p of loadPacks('thermo')) {
    if (packNames && packNames.length && !packNames.includes(p.name)) continue;
    for (const it of (p.data.questions || [])) {
      const raw = typeof it === 'string' ? { q: it } : it || {};
      const q = String(raw.q || '').trim();
      if (!q || seen.has(q.toLowerCase())) continue;
      seen.add(q.toLowerCase());
      out.push({ q, low: String(raw.low || 'Pas du tout').trim(), high: String(raw.high || 'Totalement').trim(), pack: p.name, icon: p.data.icon || '🌡️' });
    }
  }
  return out;
}

function start(room, io, config = {}) {
  const qs = shuffle(loadQuestions(config.packNames));
  const gs = room.gameState = {
    questions: qs,
    total: Math.min(qs.length, clampInt(config.rounds, 3, 20, 8)),
    answerMs: clampInt(config.answerSeconds, 10, 90, 35) * 1000,
    revealMs: clampInt(config.revealSeconds, 5, 30, 10) * 1000,
    playerIds: room.connectedPlayerIds(),
    totals: {},
    index: -1,
    phase: 'idle',
    current: null,
    timer: null,
  };
  gs.playerIds.forEach(id => { gs.totals[id] = { points: 0, errSum: 0, n: 0, bull: 0 }; });
  if (!gs.total) return finish(room, io, 'Aucune question disponible.');
  next(room, io);
}

function next(room, io) {
  const gs = room.gameState;
  clearTimer(gs);
  gs.index++;
  if (gs.index >= gs.total) return finish(room, io);
  gs.phase = 'answer';
  const q = gs.questions[gs.index];
  const startAt = Date.now();
  gs.current = { ...q, answers: {}, deadline: startAt + gs.answerMs };
  room.activate(io, {
    type: 'thermo', phase: 'answer', index: gs.index + 1, total: gs.total, q: q.q, low: q.low, high: q.high, icon: q.icon,
    deadline: gs.current.deadline, answerMs: gs.answerMs, received: 0, expected: room.connectedPlayerIds().length,
  });
  gs.playerIds.forEach(id => room.sendPrivate(io, id, { type: 'thermo', index: gs.index + 1, sent: null }));
  scheduleTimer(gs, gs.answerMs, () => resolve(room, io));
}

function answer(room, io, id, payload) {
  const gs = room.gameState;
  const c = gs.current;
  if (gs.phase !== 'answer' || !gs.totals[id] || c.answers[id]) return;
  const opinion = num(payload.opinion, 1), guess = num(payload.guess, 0.5);
  if (opinion === null || guess === null) return;
  c.answers[id] = { opinion, guess };
  room.sendPrivate(io, id, { type: 'thermo', index: gs.index + 1, sent: { opinion, guess } });
  const received = Object.keys(c.answers).length, expected = room.connectedPlayerIds().length;
  io.to(room.code).emit('game:update', { type: 'thermo', kind: 'progress', received, expected });
  if (received >= expected) resolve(room, io);
}

function resolve(room, io) {
  const gs = room.gameState;
  const c = gs.current;
  if (gs.phase !== 'answer') return;
  clearTimer(gs);
  gs.phase = 'reveal';
  const ans = Object.entries(c.answers);
  const avg = ans.length ? Math.round((ans.reduce((s, [, a]) => s + a.opinion, 0) / ans.length) * 10) / 10 : null;
  const histo = Array.from({ length: 11 }, (_, v) => ans.filter(([, a]) => a.opinion === v).map(([id]) => nameOf(room, id)));
  const results = gs.playerIds.map(id => {
    const a = c.answers[id];
    if (!a || avg === null) return { id, name: nameOf(room, id), answered: !!a, opinion: a ? a.opinion : null, guess: a ? a.guess : null, diff: null, points: 0 };
    const diff = Math.round(Math.abs(a.guess - avg) * 10) / 10;
    const points = Math.max(0, Math.round(100 - 25 * diff));
    const t = gs.totals[id];
    t.points += points; t.errSum += diff; t.n++;
    if (diff <= 0.5) t.bull++;
    if (points) room.addScore(id, points);
    return { id, name: nameOf(room, id), answered: true, opinion: a.opinion, guess: a.guess, diff, points };
  });
  const best = results.filter(r => r.diff !== null).sort((a, b) => a.diff - b.diff)[0];
  room.activate(io, {
    type: 'thermo', phase: 'reveal', index: gs.index + 1, total: gs.total, q: c.q, low: c.low, high: c.high, icon: c.icon,
    avg, histo, results, best: best ? { name: best.name, diff: best.diff } : null, isLast: gs.index + 1 >= gs.total, nextAt: Date.now() + gs.revealMs,
  });
  scheduleTimer(gs, gs.revealMs, () => next(room, io));
}

function finish(room, io, error) {
  const gs = room.gameState;
  clearTimer(gs);
  gs.phase = 'end';
  const ranking = Object.entries(gs.totals).map(([id, t]) => ({ id, name: nameOf(room, id), points: t.points, bull: t.bull, avgErr: t.n ? Math.round((t.errSum / t.n) * 10) / 10 : null }))
    .sort((a, b) => b.points - a.points);
  room.reveal(io, { type: 'thermo', phase: 'end', error: error || null, total: Math.min(gs.total, gs.index + 1), ranking, scores: room.leaderboard() });
}

function onPlayerAction(room, io, playerId, action, payload = {}) {
  const gs = room.gameState;
  if (!gs || gs.phase === 'end') return;
  if (action === 'answer') answer(room, io, playerId, payload);
}
function onHostAction(room, io, socket, action) {
  const gs = room.gameState;
  if (!gs) return;
  if (action === 'skipPhase') {
    if (gs.phase === 'answer') return resolve(room, io);
    if (gs.phase === 'reveal') return next(room, io);
  }
  if (action === 'finish') { clearTimer(gs); endMiniGame(room, io); }
}

module.exports = { start, onPlayerAction, onHostAction, loadQuestions };
