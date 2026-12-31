// 🎭 Faux-Semblant : le jeu du bluff sur les définitions.
// Un mot rare s'affiche. Chaque joueur invente sur son téléphone une fausse définition
// crédible. Toutes les définitions (celles des joueurs, des fausses définitions fournies par le
// jeu et la vraie) sont ensuite mélangées et chacun vote pour celle qu'il croit vraie. Points :
// trouver la vraie définition, et surtout piéger les autres avec la sienne (des points pour
// chaque joueur qui a voté pour elle). Option « devinette seule » : pas d'écriture, on cherche la
// vraie parmi les définitions du jeu.
// Contenu : server/content/bluff/*.json →
//   { name, tags, words: [["Mot", "Vraie définition", "Fausse 1", "Fausse 2", "Fausse 3"], …] }
const { loadPacks, shuffle } = require('../content');
const { endMiniGame } = require('../hub');
const { clearTimer, scheduleTimer } = require('../timerUtil');

const MAX_LEN = 140;

function clampInt(v, min, max, def) {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
}

// Comparaison tolérante (casse, accents, ponctuation, espaces) pour fusionner les doublons.
function norm(t) {
  return String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
}

function loadWords(packNames) {
  const packs = loadPacks('bluff');
  const chosen = packNames && packNames.length ? packs.filter(p => packNames.includes(p.name)) : packs;
  const source = chosen.length ? chosen : packs;
  const seen = new Set();
  const out = [];
  source.forEach(p => (p.data.words || []).forEach(w => {
    if (!Array.isArray(w) || !w[0] || !w[1]) return;
    const key = norm(w[0]);
    if (seen.has(key)) return;
    seen.add(key);
    const fakes = w.slice(2).map(f => String(f || '').trim()).filter(Boolean);
    out.push({ word: String(w[0]).trim(), definition: String(w[1]).trim(), fakes, pack: p.name });
  }));
  return out;
}

const name = (room, id) => room.players.get(id)?.name || '?';
const connectedIds = (room, gs) => gs.playerIds.filter(id => room.players.get(id)?.connected);

function start(room, io, config = {}) {
  const words = shuffle(loadWords(config.packNames));
  const gs = {
    phase: 'intro',
    totalRounds: clampInt(config.rounds, 1, 15, 5),
    writeSeconds: clampInt(config.writeSeconds, 20, 180, 60),
    voteSeconds: clampInt(config.voteSeconds, 10, 120, 40),
    revealSeconds: clampInt(config.revealSeconds, 5, 60, 14),
    // Fausses définitions du jeu ajoutées à celles des joueurs (0 à 3) ; sans écriture, toutes.
    writeFakes: config.writeFakes !== false,
    houseFakes: clampInt(config.houseFakes, 0, 3, 2),
    findPoints: 100,
    fooledPoints: 50,
    deck: words,
    playerIds: room.connectedPlayerIds(),
    totals: {},
    round: 0, timer: null,
  };
  gs.playerIds.forEach(id => { gs.totals[id] = { found: 0, fooled: 0, points: 0 }; });
  room.gameState = gs;
  if (!words.length) return finishGame(room, io);
  startRound(room, io);
}

// État personnel d'un joueur (rejoué à la reconnexion) : sa définition, son option, son vote.
function sendOwn(room, io, gs, id) {
  const own = gs.options ? gs.options.find(o => o.authors.includes(id)) : null;
  room.sendPrivate(io, id, {
    type: 'bluff', round: gs.round, phase: gs.phase,
    myText: gs.fakes[id] || null, ownOption: own ? own.id : null, knewIt: !!(gs.knewIt && gs.knewIt.includes(id)),
    votedOption: gs.votes ? gs.votes[id] || null : null,
  });
}

// ---------------------------------------------------------------- 1. écriture
function startRound(room, io) {
  const gs = room.gameState;
  gs.round++;
  gs.current = gs.deck[(gs.round - 1) % gs.deck.length];
  gs.phase = 'write';
  gs.fakes = {};
  gs.options = null;
  gs.votes = null;
  if (!gs.writeFakes) return startVote(room, io);
  gs.deadline = Date.now() + gs.writeSeconds * 1000;
  room.activate(io, {
    type: 'bluff', phase: 'write', round: gs.round, totalRounds: gs.totalRounds,
    word: gs.current.word, deadline: gs.deadline, maxLen: MAX_LEN,
    received: 0, expected: connectedIds(room, gs).length,
  });
  gs.playerIds.forEach(id => sendOwn(room, io, gs, id));
  scheduleTimer(gs, gs.writeSeconds * 1000, () => startVote(room, io));
}

function define(room, io, playerId, text) {
  const gs = room.gameState;
  if (gs.phase !== 'write' || !gs.playerIds.includes(playerId)) return;
  const clean = String(text || '').replace(/\s+/g, ' ').trim().slice(0, MAX_LEN);
  if (clean.length < 3) return;
  gs.fakes[playerId] = clean;
  sendOwn(room, io, gs, playerId);
  const expected = connectedIds(room, gs).length;
  const received = connectedIds(room, gs).filter(id => gs.fakes[id]).length;
  io.to(room.code).emit('game:update', { type: 'bluff', kind: 'progress', received, expected });
  if (received >= expected) startVote(room, io);
}

// ---------------------------------------------------------------- 2. vote
function startVote(room, io) {
  const gs = room.gameState;
  if (gs.phase !== 'write') return;
  clearTimer(gs);
  gs.phase = 'vote';
  gs.votes = {};
  // Une option par définition différente (les doublons sont fusionnés). Une fausse définition
  // identique à la vraie n'est pas ajoutée : son auteur la connaissait, il est crédité plus bas.
  const realKey = norm(gs.current.definition);
  const byKey = new Map();
  gs.knewIt = [];
  Object.entries(gs.fakes).forEach(([id, text]) => {
    const key = norm(text);
    if (key === realKey) { gs.knewIt.push(id); return; }
    if (!byKey.has(key)) byKey.set(key, { text, authors: [] });
    byKey.get(key).authors.push(id);
  });
  const opts = [...byKey.values()].map(o => ({ ...o, real: false, house: false }));
  // Fausses définitions du jeu : le nombre réglé, et de quoi avoir au moins 4 choix.
  const pool = shuffle(gs.current.fakes.filter(f => norm(f) !== realKey && !byKey.has(norm(f))));
  const wanted = gs.writeFakes ? Math.max(gs.houseFakes, 3 - opts.length) : pool.length;
  pool.slice(0, Math.max(0, wanted)).forEach(text => opts.push({ text, authors: [], real: false, house: true }));
  opts.push({ text: gs.current.definition, authors: [], real: true, house: false });
  gs.options = shuffle(opts).map((o, i) => ({ ...o, id: 'o' + (i + 1) }));
  gs.deadline = Date.now() + gs.voteSeconds * 1000;
  room.activate(io, {
    type: 'bluff', phase: 'vote', round: gs.round, totalRounds: gs.totalRounds,
    word: gs.current.word, deadline: gs.deadline,
    options: gs.options.map(o => ({ id: o.id, text: o.text })),
    received: 0, expected: voters(room, gs).length,
  });
  gs.playerIds.forEach(id => sendOwn(room, io, gs, id));
  scheduleTimer(gs, gs.voteSeconds * 1000, () => resolveRound(room, io));
}

// Ceux qui connaissaient déjà la vraie définition ne votent pas (ils l'ont écrite).
function voters(room, gs) { return connectedIds(room, gs).filter(id => !gs.knewIt.includes(id)); }

function vote(room, io, playerId, optionId) {
  const gs = room.gameState;
  if (gs.phase !== 'vote' || !gs.playerIds.includes(playerId) || gs.knewIt.includes(playerId)) return;
  if (gs.votes[playerId]) return;
  const opt = gs.options.find(o => o.id === optionId);
  if (!opt || opt.authors.includes(playerId)) return; // pas le droit de voter pour sa propre définition
  gs.votes[playerId] = optionId;
  sendOwn(room, io, gs, playerId);
  const expected = voters(room, gs).length;
  const received = voters(room, gs).filter(id => gs.votes[id]).length;
  io.to(room.code).emit('game:update', { type: 'bluff', kind: 'progress', received, expected });
  if (received >= expected) resolveRound(room, io);
}

// ---------------------------------------------------------------- 3. révélation
function resolveRound(room, io) {
  const gs = room.gameState;
  if (gs.phase !== 'vote') return;
  clearTimer(gs);
  gs.phase = 'reveal';
  const gains = {};
  const add = (id, pts) => { gains[id] = (gains[id] || 0) + pts; };
  const real = gs.options.find(o => o.real);
  Object.entries(gs.votes).forEach(([voter, optId]) => {
    const opt = gs.options.find(o => o.id === optId);
    if (!opt) return;
    if (opt.real) { add(voter, gs.findPoints); gs.totals[voter].found++; }
    else opt.authors.forEach(a => { add(a, gs.fooledPoints); gs.totals[a].fooled++; });
  });
  gs.knewIt.forEach(id => { add(id, gs.findPoints); gs.totals[id].found++; });
  Object.entries(gains).forEach(([id, pts]) => { room.addScore(id, pts); if (gs.totals[id]) gs.totals[id].points += pts; });

  const last = gs.round >= gs.totalRounds || gs.round >= gs.deck.length;
  const nextAt = Date.now() + gs.revealSeconds * 1000;
  room.activate(io, {
    type: 'bluff', phase: 'reveal', round: gs.round, totalRounds: gs.totalRounds,
    word: gs.current.word, definition: gs.current.definition, realId: real.id,
    options: gs.options.map(o => ({
      id: o.id, text: o.text, real: o.real, house: o.house,
      authors: o.authors.map(id => name(room, id)),
      voters: Object.entries(gs.votes).filter(([, v]) => v === o.id).map(([id]) => name(room, id)),
    })),
    knewIt: gs.knewIt.map(id => name(room, id)),
    gains: gs.playerIds.map(id => ({ id, name: name(room, id), points: gains[id] || 0 })).sort((a, b) => b.points - a.points),
    scores: room.leaderboard(), isLast: last, nextAt,
  });
  scheduleTimer(gs, gs.revealSeconds * 1000, () => (last ? finishGame(room, io) : startRound(room, io)));
}

function finishGame(room, io) {
  const gs = room.gameState;
  clearTimer(gs);
  gs.phase = 'end';
  const ranking = gs.playerIds
    .map(id => ({ id, name: name(room, id), ...gs.totals[id] }))
    .sort((a, b) => b.points - a.points || b.fooled - a.fooled);
  const bestBluffer = ranking.slice().sort((a, b) => b.fooled - a.fooled)[0];
  room.reveal(io, {
    type: 'bluff', phase: 'end', ranking, scores: room.leaderboard(),
    bestBluffer: bestBluffer && bestBluffer.fooled > 0 ? { name: bestBluffer.name, fooled: bestBluffer.fooled } : null,
  });
}

// ---------------------------------------------------------------- actions
function onPlayerAction(room, io, playerId, action, payload = {}) {
  const gs = room.gameState;
  if (!gs) return;
  if (action === 'define') define(room, io, playerId, payload.text);
  else if (action === 'vote') vote(room, io, playerId, payload.option);
}

function onHostAction(room, io, socket, action) {
  const gs = room.gameState;
  if (!gs) return;
  if (action === 'skipPhase') {
    if (gs.phase === 'write') startVote(room, io);
    else if (gs.phase === 'vote') resolveRound(room, io);
    else if (gs.phase === 'reveal') (gs.round >= gs.totalRounds || gs.round >= gs.deck.length ? finishGame(room, io) : startRound(room, io));
  } else if (action === 'finish') {
    clearTimer(gs);
    endMiniGame(room, io);
  }
}

module.exports = { start, onPlayerAction, onHostAction, loadWords, norm };
