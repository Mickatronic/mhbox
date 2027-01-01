// 🕵️ L'Intrus caché — tout le monde connaît le lieu secret (« une piscine »)… sauf l'intrus, qui
// ne sait rien. Chacun à son tour pose UNE question (à l'oral) à un joueur qu'il choisit sur son
// téléphone ; celui qui répond interroge ensuite quelqu'un d'autre. Puis vote. Si l'intrus est
// démasqué, il a encore une chance : deviner le lieu parmi une liste.
// Points : civil qui vote pour l'intrus +100 ; intrus non démasqué +200 ; lieu deviné +150.
// Contenu : packs « intrus » { places: [{ name, icon }] }.
const { loadPacks, shuffle } = require('../content');
const { scheduleTimer, clearTimer } = require('../timerUtil');
const { endMiniGame } = require('../hub');

const clampInt = (v, min, max, def) => {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
};
const nameOf = (room, id) => { const p = room.players.get(id); return p ? p.name : '?'; };

function loadPlaces(packNames) {
  const out = [], seen = new Set();
  for (const p of loadPacks('intrus')) {
    if (packNames && packNames.length && !packNames.includes(p.name)) continue;
    for (const it of (p.data.places || [])) {
      const name = String(typeof it === 'string' ? it : (it && it.name) || '').trim();
      if (!name || seen.has(name.toLowerCase())) continue;
      seen.add(name.toLowerCase());
      out.push({ name, icon: (it && it.icon) || p.data.icon || '📍', pack: p.name });
    }
  }
  return out;
}

function start(room, io, config = {}) {
  const ids = room.connectedPlayerIds();
  const places = shuffle(loadPlaces(config.packNames));
  const gs = room.gameState = {
    places,
    total: Math.min(places.length, clampInt(config.rounds, 1, 10, 3)),
    discussMs: clampInt(config.discussSeconds, 60, 600, 180) * 1000,
    voteMs: clampInt(config.voteSeconds, 15, 90, 40) * 1000,
    guessMs: 30000,
    revealMs: clampInt(config.revealSeconds, 5, 30, 12) * 1000,
    choices: clampInt(config.choices, 8, 24, 16),
    playerIds: ids,
    totals: {},
    lastIntrus: null,
    index: -1, phase: 'idle', current: null, timer: null,
  };
  ids.forEach(id => { gs.totals[id] = { points: 0, caught: 0, escaped: 0, found: 0 }; });
  if (ids.length < 3) return finish(room, io, 'Il faut au moins 3 joueurs.');
  if (places.length < 8) return finish(room, io, 'Pas assez de lieux.');
  next(room, io);
}

function next(room, io) {
  const gs = room.gameState;
  clearTimer(gs);
  gs.index++;
  if (gs.index >= gs.total) return finish(room, io);
  const place = gs.places[gs.index];
  const pool = gs.playerIds.filter(id => id !== gs.lastIntrus && room.players.get(id) && room.players.get(id).connected);
  const intrus = pool[Math.floor(Math.random() * pool.length)] || gs.playerIds[0];
  gs.lastIntrus = intrus;
  const others = shuffle(gs.places.filter(p => p.name !== place.name)).slice(0, gs.choices - 1);
  const choices = shuffle([place, ...others]).map(p => ({ name: p.name, icon: p.icon }));
  const order = shuffle(gs.playerIds.slice());
  gs.phase = 'discuss';
  gs.current = { place, intrus, choices, asker: order[0], lastAsker: null, target: null, asks: 0, wantVote: new Set(), votes: {}, guess: null, deadline: Date.now() + gs.discussMs };
  gs.playerIds.forEach(id => room.sendPrivate(io, id, id === intrus
    ? { type: 'intrus', index: gs.index + 1, intrus: true, choices }
    : { type: 'intrus', index: gs.index + 1, intrus: false, place: { name: place.name, icon: place.icon } }));
  emitDiscuss(room, io);
  scheduleTimer(gs, gs.discussMs, () => startVote(room, io));
}

function emitDiscuss(room, io) {
  const gs = room.gameState, c = gs.current;
  room.activate(io, {
    type: 'intrus', phase: 'discuss', index: gs.index + 1, total: gs.total, deadline: c.deadline, discussMs: gs.discussMs,
    activeId: c.asker, askerName: nameOf(room, c.asker), lastAskerId: c.lastAsker, lastAskerName: c.lastAsker ? nameOf(room, c.lastAsker) : null, targetName: c.target ? nameOf(room, c.target) : null, asks: c.asks,
    players: gs.playerIds.map(id => ({ id, name: nameOf(room, id) })), wantVote: c.wantVote.size, expected: room.connectedPlayerIds().length,
  });
}

function ask(room, io, id, target) {
  const gs = room.gameState, c = gs.current;
  if (gs.phase !== 'discuss' || id !== c.asker || target === id || target === c.lastAsker || !gs.totals[target]) return;
  c.target = target; c.asks++;
  c.lastAsker = id; c.asker = target;
  emitDiscuss(room, io);
}

function wantVote(room, io, id) {
  const gs = room.gameState, c = gs.current;
  if (gs.phase !== 'discuss' || !gs.totals[id]) return;
  c.wantVote.add(id);
  const expected = room.connectedPlayerIds().length;
  io.to(room.code).emit('game:update', { type: 'intrus', kind: 'wantVote', wantVote: c.wantVote.size, expected });
  if (c.wantVote.size * 2 > expected) startVote(room, io);
}

function startVote(room, io) {
  const gs = room.gameState, c = gs.current;
  if (gs.phase !== 'discuss') return;
  clearTimer(gs);
  gs.phase = 'vote';
  c.deadline = Date.now() + gs.voteMs;
  room.activate(io, {
    type: 'intrus', phase: 'vote', index: gs.index + 1, total: gs.total, deadline: c.deadline, voteMs: gs.voteMs,
    players: gs.playerIds.map(id => ({ id, name: nameOf(room, id) })), received: 0, expected: room.connectedPlayerIds().length,
  });
  scheduleTimer(gs, gs.voteMs, () => closeVote(room, io));
}

function vote(room, io, id, target) {
  const gs = room.gameState, c = gs.current;
  if (gs.phase !== 'vote' || !gs.totals[id] || c.votes[id] || target === id || !gs.totals[target]) return;
  c.votes[id] = target;
  room.sendPrivate(io, id, { type: 'intrus', index: gs.index + 1, voted: target });
  const received = Object.keys(c.votes).length, expected = room.connectedPlayerIds().length;
  io.to(room.code).emit('game:update', { type: 'intrus', kind: 'progress', received, expected });
  if (received >= expected) closeVote(room, io);
}

function closeVote(room, io) {
  const gs = room.gameState, c = gs.current;
  if (gs.phase !== 'vote') return;
  clearTimer(gs);
  const tally = {};
  Object.values(c.votes).forEach(t => { tally[t] = (tally[t] || 0) + 1; });
  const max = Math.max(0, ...Object.values(tally));
  const top = Object.keys(tally).filter(k => tally[k] === max);
  c.accused = top.length === 1 ? top[0] : null; // égalité : personne n'est accusé
  c.caught = c.accused === c.intrus;
  c.tally = tally;
  gs.phase = 'guess';
  c.deadline = Date.now() + gs.guessMs;
  room.activate(io, {
    type: 'intrus', phase: 'guess', index: gs.index + 1, total: gs.total, deadline: c.deadline, guessMs: gs.guessMs,
    activeId: c.intrus, caught: c.caught, accusedName: c.accused ? nameOf(room, c.accused) : null, intrusName: nameOf(room, c.intrus),
  });
  scheduleTimer(gs, gs.guessMs, () => resolve(room, io));
}

function guess(room, io, id, name) {
  const gs = room.gameState, c = gs.current;
  if (gs.phase !== 'guess' || id !== c.intrus || c.guess) return;
  if (!c.choices.some(p => p.name === name)) return;
  c.guess = name;
  resolve(room, io);
}

function resolve(room, io) {
  const gs = room.gameState, c = gs.current;
  if (gs.phase !== 'guess') return;
  clearTimer(gs);
  gs.phase = 'reveal';
  const gains = {};
  const add = (id, pts) => { if (!pts || !gs.totals[id]) return; gs.totals[id].points += pts; room.addScore(id, pts); gains[id] = (gains[id] || 0) + pts; };
  Object.entries(c.votes).forEach(([voter, t]) => { if (voter !== c.intrus && t === c.intrus) add(voter, 100); });
  if (c.caught) gs.playerIds.forEach(id => { if (id !== c.intrus) gs.totals[id].caught++; });
  else { add(c.intrus, 200); gs.totals[c.intrus].escaped++; }
  const found = c.guess === c.place.name;
  if (found) { add(c.intrus, 150); gs.totals[c.intrus].found++; }
  room.activate(io, {
    type: 'intrus', phase: 'reveal', index: gs.index + 1, total: gs.total,
    place: { name: c.place.name, icon: c.place.icon }, intrusId: c.intrus, intrusName: nameOf(room, c.intrus), caught: c.caught,
    accusedName: c.accused ? nameOf(room, c.accused) : null, guess: c.guess, found,
    votes: gs.playerIds.map(id => ({ name: nameOf(room, id), votes: c.tally[id] || 0, intrus: id === c.intrus })).sort((a, b) => b.votes - a.votes),
    gains: Object.entries(gains).map(([id, points]) => ({ name: nameOf(room, id), points })).sort((a, b) => b.points - a.points),
    isLast: gs.index + 1 >= gs.total, nextAt: Date.now() + gs.revealMs,
  });
  scheduleTimer(gs, gs.revealMs, () => next(room, io));
}

function finish(room, io, error) {
  const gs = room.gameState;
  clearTimer(gs);
  gs.phase = 'end';
  const ranking = Object.entries(gs.totals).map(([id, t]) => ({ id, name: nameOf(room, id), ...t })).sort((a, b) => b.points - a.points);
  room.reveal(io, { type: 'intrus', phase: 'end', error: error || null, total: Math.min(gs.total, gs.index + 1), ranking, scores: room.leaderboard() });
}

function onPlayerAction(room, io, playerId, action, payload = {}) {
  const gs = room.gameState;
  if (!gs || gs.phase === 'end') return;
  if (action === 'ask') return ask(room, io, playerId, payload.target);
  if (action === 'wantVote') return wantVote(room, io, playerId);
  if (action === 'vote') return vote(room, io, playerId, payload.target);
  if (action === 'guess') return guess(room, io, playerId, payload.name);
}
function onHostAction(room, io, socket, action) {
  const gs = room.gameState;
  if (!gs) return;
  if (action === 'skipPhase') {
    if (gs.phase === 'discuss') return startVote(room, io);
    if (gs.phase === 'vote') return closeVote(room, io);
    if (gs.phase === 'guess') return resolve(room, io);
    if (gs.phase === 'reveal') return next(room, io);
  }
  if (action === 'finish') { clearTimer(gs); endMiniGame(room, io); }
}

module.exports = { start, onPlayerAction, onHostAction, loadPlaces };
