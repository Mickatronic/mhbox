// 🔔 Buzzer — l'ambiance plateau télé. La question s'affiche (sans les réponses) : le premier qui
// buzze sur son téléphone voit alors les propositions et a quelques secondes pour répondre.
// Juste : +100 pts. Faux (ou trop lent) : -50 pts (réglable) et il est bloqué pour cette question ;
// les autres peuvent buzzer à leur tour sur le temps restant. Questions : thèmes du Quiz Duel
// (QCM à une bonne réponse, au moins 3 propositions).
const { shuffle } = require('../content');
const { scheduleTimer, clearTimer } = require('../timerUtil');
const { endMiniGame } = require('../hub');
const { loadQuestions } = require('./cagnotte');

const clampInt = (v, min, max, def) => {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
};
const nameOf = (room, id) => { const p = room.players.get(id); return p ? p.name : '?'; };

function start(room, io, config = {}) {
  const level = ['normal', 'difficile'].includes(config.level) ? config.level : 'mixte';
  const qs = loadQuestions(config.packNames, level).filter(q => q.choices.length >= 3);
  const gs = room.gameState = {
    questions: shuffle(qs),
    total: Math.min(qs.length, clampInt(config.rounds, 3, 30, 10)),
    buzzMs: clampInt(config.buzzSeconds, 5, 60, 20) * 1000,
    answerMs: clampInt(config.answerSeconds, 3, 20, 7) * 1000,
    revealMs: clampInt(config.revealSeconds, 4, 30, 7) * 1000,
    penalty: config.penalty === false ? 0 : 50,
    playerIds: room.connectedPlayerIds(),
    totals: {},
    index: -1,
    phase: 'idle',
    current: null,
    timer: null,
  };
  gs.playerIds.forEach(id => { gs.totals[id] = { points: 0, good: 0, wrong: 0, buzzes: 0, fastest: null }; });
  if (!gs.total) return finish(room, io, 'Aucune question disponible.');
  next(room, io);
}

function basePayload(gs, c) {
  return { type: 'buzzer', index: gs.index + 1, total: gs.total, q: c.q, theme: c.theme, icon: c.icon, level: c.hard, locked: [...c.locked].map(id => ({ id, name: c.names[id] })) };
}

function next(room, io) {
  const gs = room.gameState;
  clearTimer(gs);
  gs.index++;
  if (gs.index >= gs.total) return finish(room, io);
  const q = gs.questions[gs.index];
  gs.current = { ...q, locked: new Set(), names: {}, tries: [], remaining: gs.buzzMs, openedAt: 0, winner: null };
  openBuzz(room, io);
}

// Ouvre (ou rouvre) les buzzers pour le temps restant.
function openBuzz(room, io) {
  const gs = room.gameState;
  const c = gs.current;
  const eligible = room.connectedPlayerIds().filter(id => gs.totals[id] && !c.locked.has(id));
  if (c.remaining <= 300 || !eligible.length) return resolve(room, io);
  gs.phase = 'buzz';
  c.openedAt = Date.now();
  c.deadline = c.openedAt + c.remaining;
  room.activate(io, { ...basePayload(gs, c), phase: 'buzz', deadline: c.deadline, buzzMs: gs.buzzMs, reopened: c.tries.length > 0, lastTry: c.tries[c.tries.length - 1] || null });
  scheduleTimer(gs, c.remaining, () => resolve(room, io));
}

function buzz(room, io, id) {
  const gs = room.gameState;
  const c = gs.current;
  if (gs.phase !== 'buzz' || !gs.totals[id] || c.locked.has(id)) return;
  const now = Date.now();
  if (now > c.deadline + 150) return;
  clearTimer(gs);
  c.remaining = Math.max(0, c.deadline - now);
  const reaction = now - c.openedAt;
  gs.phase = 'answer';
  c.buzzerId = id;
  c.names[id] = nameOf(room, id);
  gs.totals[id].buzzes++;
  if (!c.tries.length) gs.totals[id].fastest = gs.totals[id].fastest === null ? reaction : Math.min(gs.totals[id].fastest, reaction);
  c.answerDeadline = now + gs.answerMs;
  room.activate(io, {
    ...basePayload(gs, c), phase: 'answer', activeId: id, buzzerName: c.names[id], reaction, choices: c.choices,
    answerDeadline: c.answerDeadline, answerMs: gs.answerMs,
  });
  scheduleTimer(gs, gs.answerMs, () => answer(room, io, id, null, true));
}

function answer(room, io, id, choice, timeout = false) {
  const gs = room.gameState;
  const c = gs.current;
  if (gs.phase !== 'answer' || c.buzzerId !== id) return;
  const idx = parseInt(choice, 10);
  if (!timeout && !(idx >= 0 && idx < c.choices.length)) return;
  clearTimer(gs);
  const ok = !timeout && idx === c.correct;
  const t = gs.totals[id];
  if (ok) {
    t.good++; t.points += 100;
    room.addScore(id, 100);
    c.winner = { id, name: c.names[id], choice: idx };
    c.tries.push({ id, name: c.names[id], ok: true, choice: idx });
    return resolve(room, io);
  }
  t.wrong++;
  if (gs.penalty) { t.points -= gs.penalty; room.addScore(id, -gs.penalty); }
  c.locked.add(id);
  c.tries.push({ id, name: c.names[id], ok: false, choice: timeout ? null : idx, timeout });
  c.buzzerId = null;
  openBuzz(room, io);
}

function resolve(room, io) {
  const gs = room.gameState;
  const c = gs.current;
  if (gs.phase === 'reveal' || gs.phase === 'end') return;
  clearTimer(gs);
  gs.phase = 'reveal';
  const isLast = gs.index + 1 >= gs.total;
  room.activate(io, {
    ...basePayload(gs, c), phase: 'reveal', choices: c.choices, correct: c.correct, explication: c.explication,
    winner: c.winner, tries: c.tries.map(x => ({ ...x, choiceText: x.choice !== null && x.choice !== undefined ? c.choices[x.choice] : null })),
    penalty: gs.penalty, isLast, nextAt: Date.now() + gs.revealMs,
  });
  scheduleTimer(gs, gs.revealMs, () => next(room, io));
}

function finish(room, io, error) {
  const gs = room.gameState;
  clearTimer(gs);
  gs.phase = 'end';
  const ranking = Object.entries(gs.totals).map(([id, t]) => ({ id, name: nameOf(room, id), points: t.points, good: t.good, wrong: t.wrong, buzzes: t.buzzes, fastest: t.fastest }))
    .sort((a, b) => b.points - a.points || b.good - a.good);
  room.reveal(io, { type: 'buzzer', phase: 'end', error: error || null, total: Math.min(gs.total, gs.index + 1), ranking, scores: room.leaderboard() });
}

function onPlayerAction(room, io, playerId, action, payload = {}) {
  const gs = room.gameState;
  if (!gs || gs.phase === 'end') return;
  if (action === 'buzz') buzz(room, io, playerId);
  if (action === 'answer') answer(room, io, playerId, payload.choice);
}
function onHostAction(room, io, socket, action) {
  const gs = room.gameState;
  if (!gs) return;
  if (action === 'skipPhase') {
    if (gs.phase === 'buzz' || gs.phase === 'answer') return resolve(room, io);
    if (gs.phase === 'reveal') return next(room, io);
  }
  if (action === 'finish') { clearTimer(gs); endMiniGame(room, io); }
}

module.exports = { start, onPlayerAction, onHostAction };
