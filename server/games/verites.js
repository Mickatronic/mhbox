// 🤥 Deux vérités, un mensonge — chacun écrit sur son téléphone trois affirmations sur lui-même,
// dont une fausse. Puis, joueur par joueur, la TV affiche ses trois affirmations et les autres votent
// pour celle qu'ils croient fausse. Trouver le mensonge : +100 pts. Le menteur gagne +50 pts par
// joueur qu'il a berné. Aucun contenu à préparer : ce sont les joueurs qui l'écrivent.
const { shuffle } = require('../content');
const { scheduleTimer, clearTimer } = require('../timerUtil');
const { endMiniGame } = require('../hub');

const clampInt = (v, min, max, def) => {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
};
const nameOf = (room, id) => { const p = room.players.get(id); return p ? p.name : '?'; };
const clean = (t) => String(t || '').replace(/\s+/g, ' ').trim().slice(0, 140);
const FOUND = 100, FOOLED = 50;

function start(room, io, config = {}) {
  const gs = room.gameState = {
    writeMs: clampInt(config.writeSeconds, 30, 300, 150) * 1000,
    voteMs: clampInt(config.voteSeconds, 10, 90, 30) * 1000,
    revealMs: clampInt(config.revealSeconds, 4, 30, 9) * 1000,
    playerIds: room.connectedPlayerIds(),
    sheets: {}, // id -> { items: [3], lie }
    totals: {},
    order: [],
    turn: -1,
    phase: 'write',
    current: null,
    timer: null,
  };
  gs.playerIds.forEach(id => { gs.totals[id] = { points: 0, found: 0, guessed: 0, fooled: 0 }; });
  gs.deadline = Date.now() + gs.writeMs;
  room.activate(io, writePayload(room, gs));
  gs.playerIds.forEach(id => room.sendPrivate(io, id, { type: 'verites', phase: 'write', submitted: false }));
  scheduleTimer(gs, gs.writeMs, () => startVotes(room, io));
}

function writePayload(room, gs) {
  return {
    type: 'verites', phase: 'write', deadline: gs.deadline, writeMs: gs.writeMs,
    done: Object.keys(gs.sheets).map(id => nameOf(room, id)), waiting: gs.playerIds.filter(id => !gs.sheets[id]).map(id => nameOf(room, id)),
  };
}

function submit(room, io, id, payload) {
  const gs = room.gameState;
  if (gs.phase !== 'write' || !gs.totals[id]) return;
  const items = (Array.isArray(payload.items) ? payload.items : []).map(clean);
  const lie = parseInt(payload.lie, 10);
  if (items.length !== 3 || items.some(t => t.length < 3) || new Set(items.map(t => t.toLowerCase())).size !== 3 || !(lie >= 0 && lie < 3)) {
    return room.sendPrivate(io, id, { type: 'verites', phase: 'write', submitted: false, error: 'Écris trois affirmations différentes et choisis le mensonge.' });
  }
  gs.sheets[id] = { items, lie };
  room.sendPrivate(io, id, { type: 'verites', phase: 'write', submitted: true, items, lie });
  io.to(room.code).emit('game:update', { type: 'verites', kind: 'written', ...writePayload(room, gs) });
  const connected = room.connectedPlayerIds().filter(x => gs.totals[x]);
  if (connected.every(x => gs.sheets[x])) startVotes(room, io);
}

function startVotes(room, io) {
  const gs = room.gameState;
  if (gs.phase !== 'write') return;
  clearTimer(gs);
  gs.order = shuffle(Object.keys(gs.sheets));
  if (!gs.order.length || gs.playerIds.length < 2) return finish(room, io, 'Pas assez d\'affirmations pour jouer.');
  nextTurn(room, io);
}

function nextTurn(room, io) {
  const gs = room.gameState;
  clearTimer(gs);
  gs.turn++;
  if (gs.turn >= gs.order.length) return finish(room, io);
  const authorId = gs.order[gs.turn];
  const sheet = gs.sheets[authorId];
  const perm = shuffle([0, 1, 2]);
  gs.phase = 'vote';
  const startAt = Date.now();
  gs.current = { authorId, items: perm.map(i => sheet.items[i]), lie: perm.indexOf(sheet.lie), votes: {}, startAt, deadline: startAt + gs.voteMs };
  const voters = gs.playerIds.filter(id => id !== authorId);
  room.activate(io, {
    type: 'verites', phase: 'vote', turn: gs.turn + 1, turns: gs.order.length, authorId, authorName: nameOf(room, authorId),
    items: gs.current.items, deadline: gs.current.deadline, voteMs: gs.voteMs, received: 0, expected: voters.filter(id => room.players.get(id) && room.players.get(id).connected).length,
  });
  gs.playerIds.forEach(id => room.sendPrivate(io, id, { type: 'verites', phase: 'vote', turn: gs.turn + 1, vote: null }));
  scheduleTimer(gs, gs.voteMs, () => resolve(room, io));
}

function vote(room, io, id, choice) {
  const gs = room.gameState;
  const c = gs.current;
  const idx = parseInt(choice, 10);
  if (gs.phase !== 'vote' || !gs.totals[id] || id === c.authorId || c.votes[id] !== undefined || !(idx >= 0 && idx < 3)) return;
  c.votes[id] = idx;
  room.sendPrivate(io, id, { type: 'verites', phase: 'vote', turn: gs.turn + 1, vote: idx });
  const expected = room.connectedPlayerIds().filter(x => gs.totals[x] && x !== c.authorId);
  const received = Object.keys(c.votes).length;
  io.to(room.code).emit('game:update', { type: 'verites', kind: 'progress', received, expected: expected.length });
  if (expected.every(x => c.votes[x] !== undefined)) resolve(room, io);
}

function resolve(room, io) {
  const gs = room.gameState;
  const c = gs.current;
  if (gs.phase !== 'vote') return;
  clearTimer(gs);
  gs.phase = 'reveal';
  const voters = Object.entries(c.votes);
  const found = voters.filter(([, v]) => v === c.lie).map(([id]) => id);
  const fooled = voters.filter(([, v]) => v !== c.lie).map(([id]) => id);
  found.forEach(id => { gs.totals[id].points += FOUND; gs.totals[id].found++; room.addScore(id, FOUND); });
  voters.forEach(([id]) => { gs.totals[id].guessed++; });
  const a = gs.totals[c.authorId];
  if (fooled.length) { a.points += FOOLED * fooled.length; a.fooled += fooled.length; room.addScore(c.authorId, FOOLED * fooled.length); }
  const isLast = gs.turn + 1 >= gs.order.length;
  room.activate(io, {
    type: 'verites', phase: 'reveal', turn: gs.turn + 1, turns: gs.order.length, authorId: c.authorId, authorName: nameOf(room, c.authorId),
    items: c.items.map((text, i) => ({ text, lie: i === c.lie, voters: voters.filter(([, v]) => v === i).map(([id]) => nameOf(room, id)) })),
    found: found.map(id => nameOf(room, id)), fooledCount: fooled.length, authorPoints: FOOLED * fooled.length, isLast, nextAt: Date.now() + gs.revealMs,
  });
  scheduleTimer(gs, gs.revealMs, () => nextTurn(room, io));
}

function finish(room, io, error) {
  const gs = room.gameState;
  clearTimer(gs);
  gs.phase = 'end';
  const ranking = Object.entries(gs.totals).map(([id, t]) => ({ id, name: nameOf(room, id), points: t.points, found: t.found, guessed: t.guessed, fooled: t.fooled }))
    .sort((a, b) => b.points - a.points || b.fooled - a.fooled);
  const liar = ranking.slice().sort((a, b) => b.fooled - a.fooled)[0];
  const detective = ranking.slice().sort((a, b) => b.found - a.found)[0];
  room.reveal(io, {
    type: 'verites', phase: 'end', error: error || null, ranking,
    liar: liar && liar.fooled ? { name: liar.name, n: liar.fooled } : null,
    detective: detective && detective.found ? { name: detective.name, n: detective.found } : null,
    scores: room.leaderboard(),
  });
}

function onPlayerAction(room, io, playerId, action, payload = {}) {
  const gs = room.gameState;
  if (!gs || gs.phase === 'end') return;
  if (action === 'submit') submit(room, io, playerId, payload);
  if (action === 'vote') vote(room, io, playerId, payload.choice);
}
function onHostAction(room, io, socket, action) {
  const gs = room.gameState;
  if (!gs) return;
  if (action === 'skipPhase') {
    if (gs.phase === 'write') return startVotes(room, io);
    if (gs.phase === 'vote') return resolve(room, io);
    if (gs.phase === 'reveal') return nextTurn(room, io);
  }
  if (action === 'finish') { clearTimer(gs); endMiniGame(room, io); }
}

module.exports = { start, onPlayerAction, onHostAction };
