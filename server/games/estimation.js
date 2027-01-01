// 📏 À Vue de Nez — questions dont la réponse est un nombre ; le plus proche gagne.
// Variantes (réglage « variant ») :
//   proche        : la réponse la plus proche gagne
//   sansdepasser  : la plus proche SANS dépasser la vraie valeur
//   fourchette    : chacun donne un intervalle ; s'il contient la réponse, plus il est étroit, mieux c'est
//   plusmoins     : un joueur (chacun son tour) estime, les autres parient « plus » ou « moins »
//   mixte         : les variantes tournent d'une question à l'autre
const { loadPacks, shuffle } = require('../content');
const { scheduleTimer, clearTimer } = require('../timerUtil');
const { endMiniGame } = require('../hub');

const VARIANTS = ['proche', 'sansdepasser', 'fourchette', 'plusmoins'];
const RANK_POINTS = [300, 200, 100];
const EXACT_BONUS = 200;

const clampInt = (v, min, max, def) => {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
};
// « 1 665 », « 1665,5 », « 9.58 » → nombre ; sinon null.
function parseNum(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const t = String(v || '').replace(/[\s\u00a0\u202f]/g, '').replace(',', '.');
  if (!/^-?\d+(\.\d+)?$/.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) && Math.abs(n) < 1e13 ? n : null;
}

function loadQuestions(packNames) {
  const packs = loadPacks('estimation').filter(p => !packNames || !packNames.length || packNames.includes(p.name));
  const seen = new Set();
  const out = [];
  for (const p of packs) for (const q of (p.data.questions || [])) {
    const answer = parseNum(q && q.answer);
    const text = String((q && q.q) || '').trim();
    if (!text || answer === null || seen.has(text.toLowerCase())) continue;
    seen.add(text.toLowerCase());
    const level = [1, 2, 3].includes(Number(q.level)) ? Number(q.level) : 2;
    out.push({ q: text, answer, unit: String(q.unit || '').trim(), note: String(q.note || '').trim(), level, pack: p.name });
  }
  return out;
}

function start(room, io, config = {}) {
  const variant = VARIANTS.includes(config.variant) || config.variant === 'mixte' ? config.variant : 'proche';
  // Difficulté globale : facile (niveau 1), moyen (1-2), difficile (2-3), expert (3), tous.
  const LEVELS = { facile: [1], moyen: [1, 2], difficile: [2, 3], expert: [3] };
  const all = loadQuestions(config.packNames);
  const allowed = LEVELS[config.difficulty];
  const filtered = allowed ? all.filter(q => allowed.includes(q.level)) : all;
  const deck = shuffle(filtered.length ? filtered : all);
  const gs = room.gameState = {
    variant,
    totalRounds: Math.min(clampInt(config.rounds, 1, 20, 8), deck.length || 1),
    answerSeconds: clampInt(config.answerSeconds, 10, 90, 30),
    revealSeconds: clampInt(config.revealSeconds, 5, 60, 12),
    deck,
    round: 0,
    playerIds: room.connectedPlayerIds(),
    estimatorIdx: 0,
    totals: {},
    phase: 'idle',
    current: null,
    timer: null,
  };
  gs.playerIds.forEach(id => { gs.totals[id] = { points: 0, best: 0, exact: 0 }; });
  if (!deck.length) return finish(room, io, 'Aucune question disponible.');
  startRound(room, io);
}

const nameOf = (room, id) => { const p = room.players.get(id); return p ? p.name : '?'; };
const variantOf = (gs) => gs.variant === 'mixte' ? VARIANTS[(gs.round - 1) % VARIANTS.length] : gs.variant;
function base(gs) {
  const q = gs.current.q;
  return { type: 'estimation', round: gs.round, totalRounds: gs.totalRounds, variant: gs.current.variant, question: q.q, unit: q.unit, level: q.level };
}
function sendOwn(room, io, gs, id) {
  const c = gs.current;
  room.sendPrivate(io, id, { type: 'estimation', round: gs.round, phase: c.phase, mine: c.answers[id] || null, estimator: c.estimator === id });
}

function startRound(room, io) {
  const gs = room.gameState;
  clearTimer(gs);
  gs.round++;
  const q = gs.deck[gs.round - 1];
  const variant = variantOf(gs);
  gs.current = { q, variant, answers: {}, phase: 'answer', estimator: null, estimate: null };
  if (variant === 'plusmoins') {
    // Plus ou moins : il faut au moins 2 joueurs ; l'estimateur tourne.
    const ids = gs.playerIds.filter(id => room.players.get(id) && room.players.get(id).connected);
    if (ids.length >= 2) {
      gs.current.estimator = ids[gs.estimatorIdx++ % ids.length];
      gs.current.phase = 'estimate';
    } else gs.current.variant = 'proche';
  }
  openPhase(room, io);
}

function expectedIds(room, gs) {
  const c = gs.current;
  const ids = room.connectedPlayerIds().filter(id => gs.totals[id]);
  if (c.phase === 'estimate') return [c.estimator];
  if (c.phase === 'bet') return ids.filter(id => id !== c.estimator);
  return ids;
}

function openPhase(room, io) {
  const gs = room.gameState;
  const c = gs.current;
  const deadline = Date.now() + gs.answerSeconds * 1000;
  c.deadline = deadline;
  const extra = c.phase === 'estimate' || c.phase === 'bet'
    ? { estimatorId: c.estimator, estimatorName: nameOf(room, c.estimator), estimate: c.phase === 'bet' ? c.estimate : null }
    : {};
  room.activate(io, { ...base(gs), ...extra, phase: c.phase, deadline, received: 0, expected: expectedIds(room, gs).length });
  gs.playerIds.forEach(id => sendOwn(room, io, gs, id));
  scheduleTimer(gs, gs.answerSeconds * 1000, () => closePhase(room, io));
}

function received(gs) {
  const c = gs.current;
  if (c.phase === 'estimate') return c.estimate === null ? 0 : 1;
  return Object.keys(c.answers).filter(id => c.phase !== 'bet' || id !== c.estimator).length;
}
function progress(room, io, gs) {
  const r = received(gs), e = expectedIds(room, gs).length;
  io.to(room.code).emit('game:update', { type: 'estimation', kind: 'progress', received: r, expected: e });
  if (r >= e) closePhase(room, io);
}

function closePhase(room, io) {
  const gs = room.gameState;
  const c = gs.current;
  clearTimer(gs);
  if (c.phase === 'estimate') {
    if (c.estimate === null) return resolveRound(room, io); // pas d'estimation : on révèle sans points
    c.phase = 'bet';
    return openPhase(room, io);
  }
  if (c.phase === 'answer' || c.phase === 'bet') resolveRound(room, io);
}

function answer(room, io, id, payload) {
  const gs = room.gameState;
  const c = gs.current;
  if (!c || !gs.totals[id]) return;
  if (c.phase === 'estimate') {
    if (id !== c.estimator || c.estimate !== null) return;
    const v = parseNum(payload.value);
    if (v === null) return;
    c.estimate = v;
    c.answers[id] = { value: v };
    sendOwn(room, io, gs, id);
    return progress(room, io, gs);
  }
  if (c.answers[id]) return;
  if (c.phase === 'bet') {
    if (id === c.estimator || !['plus', 'moins'].includes(payload.bet)) return;
    c.answers[id] = { bet: payload.bet };
  } else if (c.phase === 'answer') {
    if (c.variant === 'fourchette') {
      let lo = parseNum(payload.low), hi = parseNum(payload.high);
      if (lo === null || hi === null) return;
      if (lo > hi) [lo, hi] = [hi, lo];
      c.answers[id] = { low: lo, high: hi };
    } else {
      const v = parseNum(payload.value);
      if (v === null) return;
      c.answers[id] = { value: v };
    }
  } else return;
  sendOwn(room, io, gs, id);
  progress(room, io, gs);
}

// Points par rang (300 / 200 / 100) avec égalités partagées ; `key` = écart à minimiser.
function rankPoints(entries, key) {
  const sorted = entries.slice().sort((a, b) => key(a) - key(b));
  let rank = 0;
  sorted.forEach((e, i) => {
    if (i > 0 && key(e) !== key(sorted[i - 1])) rank = i;
    e.rank = rank + 1;
    e.points += RANK_POINTS[rank] || 0;
  });
}

function score(room, gs) {
  const c = gs.current;
  const A = c.q.answer;
  const entries = Object.entries(c.answers).map(([id, a]) => ({ id, name: nameOf(room, id), ...a, points: 0, ok: false, rank: null }));
  if (c.variant === 'proche' || c.variant === 'sansdepasser') {
    const valid = entries.filter(e => c.variant === 'proche' || e.value <= A);
    valid.forEach(e => { e.ok = true; });
    rankPoints(valid, e => Math.abs(e.value - A));
    entries.forEach(e => { if (e.value === A) { e.points += EXACT_BONUS; e.exact = true; } });
  } else if (c.variant === 'fourchette') {
    const inside = entries.filter(e => e.low <= A && A <= e.high);
    inside.forEach(e => { e.ok = true; });
    rankPoints(inside, e => e.high - e.low);
    inside.forEach(e => { if (!e.points) e.points = 50; });
  } else if (c.variant === 'plusmoins') {
    const est = entries.find(e => e.id === c.estimator);
    const bettors = entries.filter(e => e.id !== c.estimator);
    if (est) {
      if (est.value === A) {
        est.points += 300; est.exact = true; est.ok = true;
      } else {
        const truth = A > est.value ? 'plus' : 'moins';
        bettors.forEach(b => { b.ok = b.bet === truth; if (b.ok) b.points += 100; });
        est.points += 100 * bettors.filter(b => !b.ok).length;
        est.ok = bettors.length > 0 && bettors.every(b => !b.ok);
      }
    }
  }
  return entries;
}

function resolveRound(room, io) {
  const gs = room.gameState;
  const c = gs.current;
  if (c.phase === 'reveal') return;
  clearTimer(gs);
  c.phase = 'reveal';
  const entries = score(room, gs);
  entries.forEach(e => {
    if (!gs.totals[e.id]) return;
    if (e.points) room.addScore(e.id, e.points);
    gs.totals[e.id].points += e.points;
    if (e.rank === 1) gs.totals[e.id].best++;
    if (e.exact) gs.totals[e.id].exact++;
  });
  // Bornes de la ligne graduée : toutes les valeurs données + la réponse.
  const vals = [c.q.answer];
  entries.forEach(e => { ['value', 'low', 'high'].forEach(k => { if (typeof e[k] === 'number') vals.push(e[k]); }); });
  const isLast = gs.round >= gs.totalRounds;
  const nextAt = Date.now() + gs.revealSeconds * 1000;
  room.activate(io, {
    ...base(gs), phase: 'reveal', answer: c.q.answer, note: c.q.note,
    estimatorId: c.estimator, estimatorName: c.estimator ? nameOf(room, c.estimator) : null, estimate: c.estimate,
    entries, min: Math.min(...vals), max: Math.max(...vals), scores: room.leaderboard(), isLast, nextAt,
  });
  scheduleTimer(gs, gs.revealSeconds * 1000, () => (isLast ? finish(room, io) : startRound(room, io)));
}

function finish(room, io, error) {
  const gs = room.gameState;
  clearTimer(gs);
  gs.phase = 'end';
  const ranking = Object.entries(gs.totals).map(([id, t]) => ({ id, name: nameOf(room, id), ...t })).sort((a, b) => b.points - a.points);
  room.reveal(io, { type: 'estimation', phase: 'end', error: error || null, ranking, scores: room.leaderboard() });
}

function onPlayerAction(room, io, playerId, action, payload = {}) {
  const gs = room.gameState;
  if (!gs || gs.phase === 'end' || !gs.current) return;
  if (action === 'answer') answer(room, io, playerId, payload);
}

function onHostAction(room, io, socket, action) {
  const gs = room.gameState;
  if (!gs) return;
  if (action === 'skipPhase') {
    if (!gs.current || gs.phase === 'end') return;
    if (gs.current.phase === 'reveal') {
      clearTimer(gs);
      return gs.round >= gs.totalRounds ? finish(room, io) : startRound(room, io);
    }
    closePhase(room, io);
  } else if (action === 'finish') {
    clearTimer(gs);
    endMiniGame(room, io);
  }
}

module.exports = { start, onPlayerAction, onHostAction, loadQuestions, parseNum, VARIANTS };
