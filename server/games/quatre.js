// 🔗 Quatre à Quatre — 16 mots, 4 groupes cachés de 4.
// Chacun joue sur son téléphone en même temps : il sélectionne 4 mots qu'il pense liés et
// valide. Groupe juste → il se range (et rapporte des points) ; groupe faux → une erreur
// (« presque » si 3 mots sur 4 vont ensemble). La TV affiche la grille et la progression de chacun,
// puis révèle les 4 groupes. Points : 100 par groupe trouvé, +100 si les 4 sont trouvés,
// +50 au premier qui termine la grille.
const { loadPacks, shuffle } = require('../content');
const { scheduleTimer, clearTimer } = require('../timerUtil');
const { endMiniGame } = require('../hub');

const clampInt = (v, min, max, def) => {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
};
const key = (w) => String(w).trim().toLowerCase();

// Une grille valide : 4 groupes de 4 mots, 16 mots tous différents.
function validPuzzle(p) {
  if (!p || !Array.isArray(p.groups) || p.groups.length !== 4) return false;
  const words = [];
  for (const g of p.groups) {
    if (!Array.isArray(g) || g.length !== 5 || !g.every(x => String(x || '').trim())) return false;
    words.push(...g.slice(1).map(key));
  }
  return new Set(words).size === 16;
}
function loadPuzzles(packNames) {
  const out = [];
  for (const p of loadPacks('quatre')) {
    if (packNames && packNames.length && !packNames.includes(p.name)) continue;
    for (const z of (p.data.puzzles || [])) if (validPuzzle(z)) out.push({ groups: z.groups.map((g, level) => ({ label: String(g[0]).trim(), words: g.slice(1).map(w => String(w).trim()), level })), pack: p.name });
  }
  return out;
}

function start(room, io, config = {}) {
  const deck = shuffle(loadPuzzles(config.packNames));
  const gs = room.gameState = {
    deck,
    totalRounds: Math.min(clampInt(config.rounds, 1, 8, 3), deck.length || 1),
    roundSeconds: clampInt(config.roundSeconds, 60, 300, 150),
    maxMistakes: clampInt(config.maxMistakes, 2, 6, 4),
    revealSeconds: clampInt(config.revealSeconds, 5, 60, 15),
    round: 0,
    playerIds: room.connectedPlayerIds(),
    totals: {},
    phase: 'idle',
    current: null,
    timer: null,
  };
  gs.playerIds.forEach(id => { gs.totals[id] = { points: 0, groups: 0, perfect: 0 }; });
  if (!deck.length) return finish(room, io, 'Aucune grille disponible.');
  startRound(room, io);
}

const nameOf = (room, id) => { const p = room.players.get(id); return p ? p.name : '?'; };
function progressList(room, gs) {
  const c = gs.current;
  return gs.playerIds.map(id => {
    const s = c.players[id];
    return { id, name: nameOf(room, id), found: s.found.length, mistakes: s.mistakes, done: s.done, levels: s.found.slice() };
  });
}
function sendOwn(room, io, gs, id, last) {
  const c = gs.current;
  const s = c.players[id];
  room.sendPrivate(io, id, {
    type: 'quatre', round: gs.round, phase: c.phase, remaining: s.remaining, mistakes: s.mistakes, maxMistakes: gs.maxMistakes,
    done: s.done, found: s.found.map(level => c.puzzle.groups[level]), last: last || null,
  });
}

function startRound(room, io) {
  const gs = room.gameState;
  clearTimer(gs);
  gs.round++;
  const puzzle = gs.deck[gs.round - 1];
  const words = shuffle(puzzle.groups.flatMap(g => g.words));
  gs.current = { puzzle, words, phase: 'play', players: {}, firstDone: null, deadline: Date.now() + gs.roundSeconds * 1000 };
  gs.playerIds.forEach(id => { gs.current.players[id] = { remaining: shuffle(words.slice()), found: [], mistakes: 0, done: false, tried: [] }; });
  room.activate(io, { type: 'quatre', phase: 'play', round: gs.round, totalRounds: gs.totalRounds, words, deadline: gs.current.deadline, maxMistakes: gs.maxMistakes, players: progressList(room, gs) });
  gs.playerIds.forEach(id => sendOwn(room, io, gs, id));
  scheduleTimer(gs, gs.roundSeconds * 1000, () => resolveRound(room, io));
}

function guess(room, io, id, words) {
  const gs = room.gameState;
  const c = gs.current;
  const s = c && c.players[id];
  if (!s || c.phase !== 'play' || s.done || !Array.isArray(words)) return;
  const picked = [...new Set(words.map(key))];
  const remaining = new Set(s.remaining.map(key));
  if (picked.length !== 4 || !picked.every(w => remaining.has(w))) return;
  const sig = picked.slice().sort().join('|');
  if (s.tried.includes(sig)) return sendOwn(room, io, gs, id, { result: 'already' });
  s.tried.push(sig);
  const group = c.puzzle.groups.find(g => g.words.every(w => picked.includes(key(w))));
  let last;
  if (group) {
    s.found.push(group.level);
    s.remaining = s.remaining.filter(w => !group.words.some(x => key(x) === key(w)));
    last = { result: 'ok', label: group.label, level: group.level };
    if (s.found.length === 3) {
      // Le dernier groupe se range tout seul.
      const lastGroup = c.puzzle.groups.find(g => !s.found.includes(g.level));
      s.found.push(lastGroup.level);
      s.remaining = [];
    }
  } else {
    s.mistakes++;
    const near = c.puzzle.groups.some(g => g.words.filter(w => picked.includes(key(w))).length === 3);
    last = { result: near ? 'near' : 'ko' };
  }
  if (s.found.length === 4 || s.mistakes >= gs.maxMistakes) {
    s.done = true;
    s.doneAt = Date.now();
    if (s.found.length === 4 && !c.firstDone) c.firstDone = id;
  }
  sendOwn(room, io, gs, id, last);
  io.to(room.code).emit('game:update', { type: 'quatre', kind: 'progress', players: progressList(room, gs) });
  const active = gs.playerIds.filter(pid => room.players.get(pid) && room.players.get(pid).connected);
  if (active.every(pid => c.players[pid].done)) resolveRound(room, io);
}

function resolveRound(room, io) {
  const gs = room.gameState;
  const c = gs.current;
  if (!c || c.phase !== 'play') return;
  clearTimer(gs);
  c.phase = 'reveal';
  const results = gs.playerIds.map(id => {
    const s = c.players[id];
    let points = s.found.length * 100;
    if (s.found.length === 4) points += 100;
    if (c.firstDone === id) points += 50;
    gs.totals[id].points += points;
    gs.totals[id].groups += s.found.length;
    if (s.found.length === 4 && s.mistakes === 0) gs.totals[id].perfect++;
    if (points) room.addScore(id, points);
    return { id, name: nameOf(room, id), found: s.found.length, mistakes: s.mistakes, points, first: c.firstDone === id, levels: s.found.slice() };
  }).sort((a, b) => b.points - a.points);
  const isLast = gs.round >= gs.totalRounds;
  const nextAt = Date.now() + gs.revealSeconds * 1000;
  room.activate(io, { type: 'quatre', phase: 'reveal', round: gs.round, totalRounds: gs.totalRounds, groups: c.puzzle.groups, results, scores: room.leaderboard(), isLast, nextAt });
  gs.playerIds.forEach(id => sendOwn(room, io, gs, id));
  scheduleTimer(gs, gs.revealSeconds * 1000, () => (isLast ? finish(room, io) : startRound(room, io)));
}

function finish(room, io, error) {
  const gs = room.gameState;
  clearTimer(gs);
  gs.phase = 'end';
  const ranking = Object.entries(gs.totals).map(([id, t]) => ({ id, name: nameOf(room, id), ...t })).sort((a, b) => b.points - a.points);
  room.reveal(io, { type: 'quatre', phase: 'end', error: error || null, ranking, scores: room.leaderboard() });
}

function getPrivateResync(room, playerId) {
  const gs = room.gameState;
  const c = gs && gs.current;
  if (!c || !c.players[playerId] || gs.phase === 'end') return null;
  const s = c.players[playerId];
  return { type: 'quatre', round: gs.round, phase: c.phase, remaining: s.remaining, mistakes: s.mistakes, maxMistakes: gs.maxMistakes, done: s.done, found: s.found.map(l => c.puzzle.groups[l]), last: null };
}

function onPlayerAction(room, io, playerId, action, payload = {}) {
  const gs = room.gameState;
  if (!gs || gs.phase === 'end') return;
  if (action === 'guess') guess(room, io, playerId, payload.words);
}
function onHostAction(room, io, socket, action) {
  const gs = room.gameState;
  if (!gs) return;
  if (action === 'skipPhase' && gs.current && gs.phase !== 'end') {
    if (gs.current.phase === 'play') return resolveRound(room, io);
    clearTimer(gs);
    return gs.round >= gs.totalRounds ? finish(room, io) : startRound(room, io);
  }
  if (action === 'finish') { clearTimer(gs); endMiniGame(room, io); }
}

module.exports = { start, onPlayerAction, onHostAction, getPrivateResync, loadPuzzles, validPuzzle };
