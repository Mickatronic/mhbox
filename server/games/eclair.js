// 🚦 Vrai ou Faux Éclair — des affirmations à toute vitesse : VRAI ou FAUX en quelques secondes.
// Bonne réponse : 50 pts + jusqu'à 50 pts de bonus de rapidité. Mauvaise réponse : −20 pts
// (sans jamais descendre sous 0 sur ce jeu). Pas de réponse : 0.
// Contenu : les packs « eclair » + (option, activée par défaut) les vrai/faux du Quiz Duel.
// Tirage : 40 à 60 % de VRAI, jamais plus de 3 réponses identiques d'affilée, et les affirmations
// déjà sorties lors des parties précédentes ne reviennent qu'après toutes les autres.
const { loadPacks, shuffle } = require('../content');
const { scheduleTimer, clearTimer } = require('../timerUtil');
const { endMiniGame } = require('../hub');

const clampInt = (v, min, max, def) => {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
};
function validItem(q) {
  return q && typeof q.q === 'string' && q.q.trim() && typeof q.correct === 'boolean';
}
function loadStatements(packNames, includeQuiz = true) {
  const out = [];
  const seen = new Set();
  const push = (q) => {
    const k = q.q.trim().toLowerCase();
    if (seen.has(k)) return;
    seen.add(k);
    out.push({ q: q.q.trim(), correct: q.correct, explication: String(q.explication || '').trim() });
  };
  for (const p of loadPacks('eclair')) {
    if (packNames && packNames.length && !packNames.includes(p.name)) continue;
    (p.data.statements || []).filter(validItem).forEach(push);
  }
  if (includeQuiz) {
    for (const p of loadPacks('quizduel')) (p.data.questions || []).filter(q => q.type === 'vrai_faux' && validItem(q)).forEach(push);
  }
  return out;
}
const nameOf = (room, id) => { const p = room.players.get(id); return p ? p.name : '?'; };

// --- Tirage : varié d'une partie à l'autre et équilibré entre VRAI et FAUX ---
// Mémoire des affirmations déjà jouées (en base, table question_history, tous salons confondus) :
// on pioche d'abord celles jamais sorties, puis les plus anciennes.
const seen = require('../seenHistory');
const keyOf = (it) => it.q.toLowerCase();
const freshFirst = (list) => seen.freshFirst('eclair', list, keyOf);
// Ordre aléatoire sans plus de 3 réponses identiques d'affilée : on tire pas à pas, en
// proportion de ce qui reste, et on force l'autre couleur après trois identiques.
function orderNoLongRuns(trues, falses, rand = Math.random) {
  let best = null;
  for (let attempt = 0; attempt < 50; attempt++) {
    const a = shuffle(trues), b = shuffle(falses), out = [];
    while (a.length || b.length) {
      const n = out.length;
      const v = n >= 3 && out[n - 1].correct === out[n - 2].correct && out[n - 2].correct === out[n - 3].correct ? out[n - 1].correct : null;
      let takeTrue;
      if (!a.length) takeTrue = false;
      else if (!b.length) takeTrue = true;
      else if (v !== null) takeTrue = !v;
      else takeTrue = rand() < a.length / (a.length + b.length);
      out.push(takeTrue ? a.pop() : b.pop());
    }
    const runs = out.filter((it, i) => i >= 3 && [1, 2, 3].every(d => out[i - d].correct === it.correct)).length;
    if (!runs) return out;
    if (!best || runs < best.runs) best = { out, runs };
  }
  return best.out; // cas extrême (une seule couleur disponible) : on fait au mieux
}
function pickStatements(pool, count, rand = Math.random) {
  const trues = freshFirst(pool.filter(it => it.correct));
  const falses = freshFirst(pool.filter(it => !it.correct));
  const total = Math.min(count, pool.length);
  // entre 40 et 60 % de VRAI, tiré au hasard (pour ne pas pouvoir « compter » les réponses)
  let nTrue = Math.round(total * (0.4 + rand() * 0.2));
  nTrue = Math.max(total - falses.length, Math.min(nTrue, trues.length));
  const picked = orderNoLongRuns(trues.slice(0, nTrue), falses.slice(0, total - nTrue), rand);
  seen.mark('eclair', picked.map(keyOf));
  return picked;
}

function start(room, io, config = {}) {
  const items = pickStatements(loadStatements(config.packNames, config.includeQuiz !== false), clampInt(config.count, 5, 40, 20));
  const gs = room.gameState = {
    items,
    total: items.length,
    answerMs: clampInt(config.answerSeconds, 3, 15, 6) * 1000,
    revealMs: clampInt(config.revealSeconds, 2, 10, 4) * 1000,
    playerIds: room.connectedPlayerIds(),
    totals: {},
    index: -1,
    phase: 'idle',
    current: null,
    timer: null,
  };
  gs.playerIds.forEach(id => { gs.totals[id] = { points: 0, good: 0, bad: 0, streak: 0, best: 0 }; });
  if (!gs.total) return finish(room, io, 'Aucune affirmation disponible.');
  next(room, io);
}

function next(room, io) {
  const gs = room.gameState;
  clearTimer(gs);
  gs.index++;
  if (gs.index >= gs.total) return finish(room, io);
  gs.phase = 'answer';
  const item = gs.items[gs.index];
  const startAt = Date.now();
  gs.current = { ...item, answers: {}, startAt, deadline: startAt + gs.answerMs };
  room.activate(io, {
    type: 'eclair', phase: 'answer', index: gs.index + 1, total: gs.total, statement: item.q,
    deadline: gs.current.deadline, answerMs: gs.answerMs, received: 0, expected: room.connectedPlayerIds().length,
  });
  gs.playerIds.forEach(id => room.sendPrivate(io, id, { type: 'eclair', index: gs.index + 1, answer: null }));
  scheduleTimer(gs, gs.answerMs, () => resolve(room, io));
}

function answer(room, io, id, value) {
  const gs = room.gameState;
  const c = gs.current;
  if (gs.phase !== 'answer' || !gs.totals[id] || c.answers[id] || typeof value !== 'boolean') return;
  const now = Date.now();
  if (now > c.deadline + 250) return;
  c.answers[id] = { value, ms: Math.max(0, now - c.startAt) };
  room.sendPrivate(io, id, { type: 'eclair', index: gs.index + 1, answer: value });
  const received = Object.keys(c.answers).length, expected = room.connectedPlayerIds().length;
  io.to(room.code).emit('game:update', { type: 'eclair', kind: 'progress', received, expected });
  if (received >= expected) resolve(room, io);
}

function resolve(room, io) {
  const gs = room.gameState;
  const c = gs.current;
  if (gs.phase !== 'answer') return;
  clearTimer(gs);
  gs.phase = 'reveal';
  const results = gs.playerIds.map(id => {
    const a = c.answers[id];
    const t = gs.totals[id];
    let points = 0;
    if (a && a.value === c.correct) {
      points = 50 + Math.round(50 * Math.max(0, 1 - a.ms / gs.answerMs));
      t.good++; t.streak++; t.best = Math.max(t.best, t.streak);
    } else if (a) {
      points = -Math.min(20, t.points);
      t.bad++; t.streak = 0;
    } else t.streak = 0;
    if (points) { room.addScore(id, points); t.points += points; }
    return { id, name: nameOf(room, id), answered: !!a, ok: !!a && a.value === c.correct, ms: a ? a.ms : null, points, streak: t.streak };
  });
  const fastest = results.filter(r => r.ok).sort((a, b) => a.ms - b.ms)[0];
  const isLast = gs.index + 1 >= gs.total;
  room.activate(io, {
    type: 'eclair', phase: 'reveal', index: gs.index + 1, total: gs.total, statement: c.q, correct: c.correct, explication: c.explication,
    results, fastest: fastest ? { name: fastest.name, ms: fastest.ms } : null,
    good: results.filter(r => r.ok).length, scores: room.leaderboard(), isLast, nextAt: Date.now() + gs.revealMs,
  });
  scheduleTimer(gs, gs.revealMs, () => next(room, io));
}

function finish(room, io, error) {
  const gs = room.gameState;
  clearTimer(gs);
  gs.phase = 'end';
  const ranking = Object.entries(gs.totals).map(([id, t]) => ({ id, name: nameOf(room, id), points: t.points, good: t.good, bad: t.bad, best: t.best }))
    .sort((a, b) => b.points - a.points || b.good - a.good);
  room.reveal(io, { type: 'eclair', phase: 'end', error: error || null, total: gs.total, ranking, scores: room.leaderboard() });
}

function onPlayerAction(room, io, playerId, action, payload = {}) {
  const gs = room.gameState;
  if (!gs || gs.phase === 'end') return;
  if (action === 'answer') answer(room, io, playerId, payload.value);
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

module.exports = { start, onPlayerAction, onHostAction, loadStatements, pickStatements };
