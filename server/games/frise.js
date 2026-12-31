// 📅 Frise Express — remettre des événements dans l'ordre chronologique.
// Chaque manche, quelques cartes (événements, inventions, films…) arrivent en vrac sur les
// téléphones : chacun les range du plus ancien au plus récent. Points : 40 par carte à la bonne
// place, +100 si la frise est parfaite, +50 à la première frise parfaite envoyée.
const { loadPacks, shuffle } = require('../content');
const { scheduleTimer, clearTimer } = require('../timerUtil');
const { endMiniGame } = require('../hub');

const clampInt = (v, min, max, def) => {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
};

function loadEvents(packNames) {
  const out = [];
  const seen = new Set();
  for (const p of loadPacks('frise')) {
    if (packNames && packNames.length && !packNames.includes(p.name)) continue;
    for (const e of (p.data.events || [])) {
      const label = String((e && e.label) || '').trim();
      const year = Number(e && e.year);
      if (!label || !Number.isInteger(year) || seen.has(label.toLowerCase())) continue;
      seen.add(label.toLowerCase());
      out.push({ label, year, pack: p.name });
    }
  }
  return out;
}

// Tire `n` cartes d'années toutes différentes dans la pioche (en consommant la pioche).
function drawCards(gs, n) {
  const picked = [];
  const years = new Set();
  let guard = 0;
  while (picked.length < n && guard++ < 2000) {
    if (!gs.pool.length) gs.pool = shuffle(gs.all.slice());
    const e = gs.pool.pop();
    if (years.has(e.year) || picked.some(p => p.label === e.label)) continue;
    years.add(e.year);
    picked.push(e);
  }
  return picked;
}

function start(room, io, config = {}) {
  const all = loadEvents(config.packNames);
  const gs = room.gameState = {
    all,
    pool: shuffle(all.slice()),
    totalRounds: clampInt(config.rounds, 1, 12, 5),
    cards: clampInt(config.cards, 3, 7, 5),
    roundSeconds: clampInt(config.roundSeconds, 20, 120, 45),
    revealSeconds: clampInt(config.revealSeconds, 5, 60, 14),
    round: 0,
    playerIds: room.connectedPlayerIds(),
    totals: {},
    phase: 'idle',
    current: null,
    timer: null,
  };
  gs.playerIds.forEach(id => { gs.totals[id] = { points: 0, perfect: 0, placed: 0 }; });
  const years = new Set(all.map(e => e.year));
  if (years.size < gs.cards) return finish(room, io, 'Pas assez d\'événements disponibles.');
  startRound(room, io);
}

const nameOf = (room, id) => { const p = room.players.get(id); return p ? p.name : '?'; };

function startRound(room, io) {
  const gs = room.gameState;
  clearTimer(gs);
  gs.round++;
  const cards = drawCards(gs, gs.cards).map((e, i) => ({ id: `c${i + 1}`, label: e.label, year: e.year }));
  gs.current = { cards, answers: {}, firstPerfect: null, phase: 'order', deadline: Date.now() + gs.roundSeconds * 1000 };
  room.activate(io, {
    type: 'frise', phase: 'order', round: gs.round, totalRounds: gs.totalRounds, deadline: gs.current.deadline,
    cards: shuffle(cards.map(c => ({ id: c.id, label: c.label }))), received: 0, expected: room.connectedPlayerIds().length,
  });
  gs.playerIds.forEach(id => room.sendPrivate(io, id, { type: 'frise', round: gs.round, sent: null }));
  scheduleTimer(gs, gs.roundSeconds * 1000, () => resolveRound(room, io));
}

function submit(room, io, id, order) {
  const gs = room.gameState;
  const c = gs.current;
  if (!c || c.phase !== 'order' || !gs.totals[id] || c.answers[id] || !Array.isArray(order)) return;
  const ids = c.cards.map(x => x.id);
  if (order.length !== ids.length || new Set(order).size !== ids.length || !order.every(x => ids.includes(x))) return;
  const truth = c.cards.slice().sort((a, b) => a.year - b.year).map(x => x.id);
  const correct = order.filter((x, i) => truth[i] === x).length;
  const perfect = correct === ids.length;
  c.answers[id] = { order, correct, perfect, at: Date.now() };
  if (perfect && !c.firstPerfect) c.firstPerfect = id;
  room.sendPrivate(io, id, { type: 'frise', round: gs.round, sent: order });
  const received = Object.keys(c.answers).length;
  const expected = room.connectedPlayerIds().length;
  io.to(room.code).emit('game:update', { type: 'frise', kind: 'progress', received, expected });
  if (received >= expected) resolveRound(room, io);
}

function resolveRound(room, io) {
  const gs = room.gameState;
  const c = gs.current;
  if (!c || c.phase !== 'order') return;
  clearTimer(gs);
  c.phase = 'reveal';
  const sorted = c.cards.slice().sort((a, b) => a.year - b.year);
  const results = gs.playerIds.map(id => {
    const a = c.answers[id];
    if (!a) return { id, name: nameOf(room, id), correct: 0, points: 0, perfect: false, answered: false };
    const points = a.correct * 40 + (a.perfect ? 100 : 0) + (c.firstPerfect === id ? 50 : 0);
    gs.totals[id].points += points;
    gs.totals[id].placed += a.correct;
    if (a.perfect) gs.totals[id].perfect++;
    if (points) room.addScore(id, points);
    return { id, name: nameOf(room, id), correct: a.correct, points, perfect: a.perfect, first: c.firstPerfect === id, answered: true, order: a.order };
  }).sort((x, y) => y.points - x.points);
  const isLast = gs.round >= gs.totalRounds;
  const nextAt = Date.now() + gs.revealSeconds * 1000;
  room.activate(io, { type: 'frise', phase: 'reveal', round: gs.round, totalRounds: gs.totalRounds, cards: sorted, total: sorted.length, results, scores: room.leaderboard(), isLast, nextAt });
  scheduleTimer(gs, gs.revealSeconds * 1000, () => (isLast ? finish(room, io) : startRound(room, io)));
}

function finish(room, io, error) {
  const gs = room.gameState;
  clearTimer(gs);
  gs.phase = 'end';
  const ranking = Object.entries(gs.totals).map(([id, t]) => ({ id, name: nameOf(room, id), ...t })).sort((a, b) => b.points - a.points);
  room.reveal(io, { type: 'frise', phase: 'end', error: error || null, ranking, scores: room.leaderboard() });
}

function onPlayerAction(room, io, playerId, action, payload = {}) {
  const gs = room.gameState;
  if (!gs || gs.phase === 'end') return;
  if (action === 'order') submit(room, io, playerId, payload.order);
}
function onHostAction(room, io, socket, action) {
  const gs = room.gameState;
  if (!gs) return;
  if (action === 'skipPhase' && gs.current && gs.phase !== 'end') {
    if (gs.current.phase === 'order') return resolveRound(room, io);
    clearTimer(gs);
    return gs.round >= gs.totalRounds ? finish(room, io) : startRound(room, io);
  }
  if (action === 'finish') { clearTimer(gs); endMiniGame(room, io); }
}

module.exports = { start, onPlayerAction, onHostAction, loadEvents };
