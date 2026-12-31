// 🔥 Sondage Maison — « Qui est le plus susceptible de… ? » : chacun vote en secret pour un
// joueur (soi-même compris). La TV dévoile les barres de votes. Ceux qui ont voté comme la
// majorité gagnent +100 ; le « élu » de la question gagne aussi +50 (pour le fun).
const { loadPacks, shuffle } = require('../content');
const { scheduleTimer, clearTimer } = require('../timerUtil');
const { endMiniGame } = require('../hub');

const clampInt = (v, min, max, def) => {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
};
function loadQuestions(packNames) {
  const out = [];
  const seen = new Set();
  for (const p of loadPacks('sondage')) {
    if (packNames && packNames.length && !packNames.includes(p.name)) continue;
    for (const q of (p.data.questions || [])) {
      const t = String(q || '').trim();
      if (t && !seen.has(t.toLowerCase())) { seen.add(t.toLowerCase()); out.push(t); }
    }
  }
  return out;
}
const nameOf = (room, id) => { const p = room.players.get(id); return p ? p.name : '?'; };

function start(room, io, config = {}) {
  const gs = room.gameState = {
    questions: shuffle(loadQuestions(config.packNames)),
    totalRounds: clampInt(config.rounds, 3, 20, 8),
    voteSeconds: clampInt(config.voteSeconds, 8, 60, 20),
    revealSeconds: clampInt(config.revealSeconds, 4, 30, 9),
    playerIds: room.connectedPlayerIds(),
    totals: {},
    round: 0,
    phase: 'idle',
    current: null,
    timer: null,
  };
  gs.playerIds.forEach(id => { gs.totals[id] = { points: 0, majority: 0, elected: 0 }; });
  if (gs.playerIds.length < 3) return finish(room, io, 'Il faut au moins 3 joueurs.');
  gs.totalRounds = Math.min(gs.totalRounds, gs.questions.length);
  if (!gs.totalRounds) return finish(room, io, 'Aucune question disponible.');
  nextRound(room, io);
}

function nextRound(room, io) {
  const gs = room.gameState;
  clearTimer(gs);
  if (gs.round >= gs.totalRounds) return finish(room, io);
  gs.round++;
  gs.phase = 'vote';
  const deadline = Date.now() + gs.voteSeconds * 1000;
  gs.current = { question: gs.questions[gs.round - 1], votes: {}, deadline };
  room.activate(io, {
    type: 'sondage', phase: 'vote', round: gs.round, totalRounds: gs.totalRounds, question: gs.current.question, deadline,
    candidates: gs.playerIds.map(id => ({ id, name: nameOf(room, id) })), received: 0, expected: room.connectedPlayerIds().length,
  });
  gs.playerIds.forEach(id => room.sendPrivate(io, id, { type: 'sondage', round: gs.round, voted: null }));
  scheduleTimer(gs, gs.voteSeconds * 1000, () => resolveRound(room, io));
}

function vote(room, io, id, target) {
  const gs = room.gameState;
  const c = gs.current;
  if (gs.phase !== 'vote' || !gs.totals[id] || c.votes[id] || !gs.playerIds.includes(target)) return;
  c.votes[id] = target;
  room.sendPrivate(io, id, { type: 'sondage', round: gs.round, voted: target });
  const received = Object.keys(c.votes).length, expected = room.connectedPlayerIds().length;
  io.to(room.code).emit('game:update', { type: 'sondage', kind: 'progress', received, expected });
  if (received >= expected) resolveRound(room, io);
}

function resolveRound(room, io) {
  const gs = room.gameState;
  const c = gs.current;
  if (gs.phase !== 'vote') return;
  clearTimer(gs);
  gs.phase = 'reveal';
  const count = {};
  Object.values(c.votes).forEach(t => { count[t] = (count[t] || 0) + 1; });
  const max = Math.max(0, ...Object.values(count));
  const winners = max ? Object.keys(count).filter(t => count[t] === max) : [];
  const gains = {};
  Object.entries(c.votes).forEach(([voter, t]) => {
    if (winners.includes(t)) { gains[voter] = (gains[voter] || 0) + 100; gs.totals[voter].majority++; }
  });
  winners.forEach(w => { gains[w] = (gains[w] || 0) + 50; gs.totals[w].elected++; });
  Object.entries(gains).forEach(([id, n]) => { room.addScore(id, n); gs.totals[id].points += n; });
  const bars = gs.playerIds.map(id => ({
    id, name: nameOf(room, id), votes: count[id] || 0, top: winners.includes(id),
    voters: Object.entries(c.votes).filter(([, t]) => t === id).map(([v]) => nameOf(room, v)),
  })).sort((a, b) => b.votes - a.votes);
  const isLast = gs.round >= gs.totalRounds;
  const nextAt = Date.now() + gs.revealSeconds * 1000;
  room.activate(io, {
    type: 'sondage', phase: 'reveal', round: gs.round, totalRounds: gs.totalRounds, question: c.question, bars,
    total: Object.keys(c.votes).length, winners: winners.map(w => nameOf(room, w)),
    gains: Object.entries(gains).map(([id, points]) => ({ id, name: nameOf(room, id), points })), isLast, nextAt,
  });
  scheduleTimer(gs, gs.revealSeconds * 1000, () => nextRound(room, io));
}

function finish(room, io, error) {
  const gs = room.gameState;
  clearTimer(gs);
  gs.phase = 'end';
  const ranking = Object.entries(gs.totals).map(([id, t]) => ({ id, name: nameOf(room, id), ...t })).sort((a, b) => b.points - a.points);
  const star = ranking.slice().sort((a, b) => b.elected - a.elected)[0];
  room.reveal(io, { type: 'sondage', phase: 'end', error: error || null, ranking, star: star && star.elected ? star : null, scores: room.leaderboard() });
}

function onPlayerAction(room, io, playerId, action, payload = {}) {
  const gs = room.gameState;
  if (!gs || gs.phase === 'end') return;
  if (action === 'vote') vote(room, io, playerId, payload.target);
}
function onHostAction(room, io, socket, action) {
  const gs = room.gameState;
  if (!gs) return;
  if (action === 'skipPhase') {
    if (gs.phase === 'vote') return resolveRound(room, io);
    if (gs.phase === 'reveal') return nextRound(room, io);
  }
  if (action === 'finish') { clearTimer(gs); endMiniGame(room, io); }
}

module.exports = { start, onPlayerAction, onHostAction, loadQuestions };
