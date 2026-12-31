// 🗣️ Qui a dit ça ? — chacun répond en secret à des questions sur lui-même, puis la TV affiche
// les réponses une à une, anonymes : tout le monde vote pour deviner qui l'a écrite.
// Points : +100 par bonne devinette ; l'auteur gagne +50 par joueur qu'il a réussi à dérouter.
const { loadPacks, shuffle } = require('../content');
const { scheduleTimer, clearTimer } = require('../timerUtil');
const { endMiniGame } = require('../hub');

const clampInt = (v, min, max, def) => {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
};
function loadPrompts(packNames) {
  const out = [];
  const seen = new Set();
  for (const p of loadPacks('quiadit')) {
    if (packNames && packNames.length && !packNames.includes(p.name)) continue;
    for (const q of (p.data.prompts || [])) {
      const t = String(q || '').trim();
      if (t && !seen.has(t.toLowerCase())) { seen.add(t.toLowerCase()); out.push(t); }
    }
  }
  return out;
}

const nameOf = (room, id) => { const p = room.players.get(id); return p ? p.name : '?'; };

function start(room, io, config = {}) {
  const prompts = shuffle(loadPrompts(config.packNames));
  const playerIds = room.connectedPlayerIds();
  const perPlayer = clampInt(config.questionsPerPlayer, 1, 4, 2);
  const gs = room.gameState = {
    perPlayer,
    writeSeconds: clampInt(config.writeSeconds, 30, 240, 90),
    voteSeconds: clampInt(config.voteSeconds, 10, 60, 20),
    revealSeconds: clampInt(config.revealSeconds, 4, 30, 8),
    playerIds,
    assigned: {},      // id -> [{ id, text }]
    answers: {},       // promptId -> { author, prompt, text }
    items: [],
    index: -1,
    totals: {},
    phase: 'write',
    current: null,
    timer: null,
  };
  playerIds.forEach(id => { gs.totals[id] = { points: 0, found: 0, fooled: 0 }; });
  if (prompts.length < playerIds.length * perPlayer || playerIds.length < 3) {
    return finish(room, io, playerIds.length < 3 ? 'Il faut au moins 3 joueurs.' : 'Pas assez de questions disponibles.');
  }
  let k = 0;
  playerIds.forEach(id => { gs.assigned[id] = Array.from({ length: perPlayer }, () => ({ id: `q${++k}`, text: prompts[k - 1] })); });
  gs.deadline = Date.now() + gs.writeSeconds * 1000;
  room.activate(io, { type: 'quiadit', phase: 'write', deadline: gs.deadline, perPlayer, received: 0, expected: expectedWriters(room, gs) });
  playerIds.forEach(id => sendOwn(room, io, gs, id));
  scheduleTimer(gs, gs.writeSeconds * 1000, () => startVotes(room, io));
}

function expectedWriters(room, gs) { return room.connectedPlayerIds().filter(id => gs.assigned[id]).length; }
function doneWriting(gs, id) { return (gs.assigned[id] || []).every(q => gs.answers[q.id]); }
function sendOwn(room, io, gs, id) {
  const item = gs.current;
  room.sendPrivate(io, id, {
    type: 'quiadit', phase: gs.phase,
    prompts: (gs.assigned[id] || []).map(q => ({ ...q, answer: gs.answers[q.id] ? gs.answers[q.id].text : null })),
    index: gs.index, mine: item ? item.author === id : false, voted: item && item.votes ? item.votes[id] || null : null,
  });
}

function answer(room, io, id, payload) {
  const gs = room.gameState;
  if (gs.phase !== 'write') return;
  const q = (gs.assigned[id] || []).find(x => x.id === payload.promptId);
  const text = String(payload.text || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  if (!q || !text || gs.answers[q.id]) return;
  gs.answers[q.id] = { author: id, prompt: q.text, text };
  sendOwn(room, io, gs, id);
  const done = room.connectedPlayerIds().filter(pid => gs.assigned[pid] && doneWriting(gs, pid)).length;
  const expected = expectedWriters(room, gs);
  io.to(room.code).emit('game:update', { type: 'quiadit', kind: 'progress', received: done, expected });
  if (done >= expected) startVotes(room, io);
}

function startVotes(room, io) {
  const gs = room.gameState;
  if (gs.phase !== 'write') return;
  clearTimer(gs);
  gs.items = shuffle(Object.values(gs.answers));
  if (!gs.items.length) return finish(room, io, 'Personne n\'a répondu.');
  gs.index = -1;
  nextItem(room, io);
}

function nextItem(room, io) {
  const gs = room.gameState;
  clearTimer(gs);
  gs.index++;
  if (gs.index >= gs.items.length) return finish(room, io);
  gs.phase = 'vote';
  const item = gs.current = { ...gs.items[gs.index], votes: {} };
  const deadline = Date.now() + gs.voteSeconds * 1000;
  item.deadline = deadline;
  room.activate(io, {
    type: 'quiadit', phase: 'vote', index: gs.index + 1, total: gs.items.length, prompt: item.prompt, answer: item.text,
    candidates: gs.playerIds.map(id => ({ id, name: nameOf(room, id) })), deadline, received: 0, expected: voters(room, gs).length,
  });
  gs.playerIds.forEach(id => sendOwn(room, io, gs, id));
  scheduleTimer(gs, gs.voteSeconds * 1000, () => resolveItem(room, io));
}
function voters(room, gs) { return room.connectedPlayerIds().filter(id => gs.totals[id] && id !== gs.current.author); }

function vote(room, io, id, target) {
  const gs = room.gameState;
  const item = gs.current;
  if (gs.phase !== 'vote' || !item || id === item.author || !gs.totals[id] || item.votes[id]) return;
  if (!gs.playerIds.includes(target) || target === id) return;
  item.votes[id] = target;
  sendOwn(room, io, gs, id);
  const received = Object.keys(item.votes).length, expected = voters(room, gs).length;
  io.to(room.code).emit('game:update', { type: 'quiadit', kind: 'progress', received, expected });
  if (received >= expected) resolveItem(room, io);
}

function resolveItem(room, io) {
  const gs = room.gameState;
  const item = gs.current;
  if (gs.phase !== 'vote') return;
  clearTimer(gs);
  gs.phase = 'reveal';
  const gains = {};
  const add = (id, n) => { gains[id] = (gains[id] || 0) + n; };
  const votes = Object.entries(item.votes).map(([voter, target]) => {
    const ok = target === item.author;
    if (ok) { add(voter, 100); gs.totals[voter].found++; } else { add(item.author, 50); gs.totals[item.author].fooled++; }
    return { voter: nameOf(room, voter), target: nameOf(room, target), ok };
  });
  Object.entries(gains).forEach(([id, n]) => { room.addScore(id, n); gs.totals[id].points += n; });
  const isLast = gs.index + 1 >= gs.items.length;
  const nextAt = Date.now() + gs.revealSeconds * 1000;
  room.activate(io, {
    type: 'quiadit', phase: 'reveal', index: gs.index + 1, total: gs.items.length, prompt: item.prompt, answer: item.text,
    authorId: item.author, authorName: nameOf(room, item.author), votes,
    gains: Object.entries(gains).map(([id, points]) => ({ id, name: nameOf(room, id), points })), isLast, nextAt,
  });
  gs.playerIds.forEach(id => sendOwn(room, io, gs, id));
  scheduleTimer(gs, gs.revealSeconds * 1000, () => nextItem(room, io));
}

function finish(room, io, error) {
  const gs = room.gameState;
  clearTimer(gs);
  gs.phase = 'end';
  const ranking = Object.entries(gs.totals).map(([id, t]) => ({ id, name: nameOf(room, id), ...t })).sort((a, b) => b.points - a.points);
  const sphinx = ranking.slice().sort((a, b) => b.fooled - a.fooled)[0];
  room.reveal(io, { type: 'quiadit', phase: 'end', error: error || null, ranking, sphinx: sphinx && sphinx.fooled ? sphinx : null, scores: room.leaderboard() });
}

function onPlayerAction(room, io, playerId, action, payload = {}) {
  const gs = room.gameState;
  if (!gs || gs.phase === 'end') return;
  if (action === 'answer') answer(room, io, playerId, payload);
  else if (action === 'vote') vote(room, io, playerId, payload.target);
}
function onHostAction(room, io, socket, action) {
  const gs = room.gameState;
  if (!gs) return;
  if (action === 'skipPhase') {
    if (gs.phase === 'write') return startVotes(room, io);
    if (gs.phase === 'vote') return resolveItem(room, io);
    if (gs.phase === 'reveal') return nextItem(room, io);
  }
  if (action === 'finish') { clearTimer(gs); endMiniGame(room, io); }
}

module.exports = { start, onPlayerAction, onHostAction, loadPrompts };
