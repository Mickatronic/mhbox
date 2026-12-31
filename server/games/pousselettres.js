// 🔤 Pousse-Lettres — deux équipes, une piste de lettres, une catégorie par tour.
// L'équipe au tour trouve UN mot de la catégorie : chaque lettre du mot présente sur la piste
// avance d'une case vers le camp adverse (autant de fois qu'elle apparaît dans le mot). Une
// lettre poussée au-delà de la dernière case sort et compte pour l'équipe qui l'a poussée.
// L'équipe adverse peut contester un mot (orthographe, catégorie) : tout le monde vote.
// Fin : dès qu'une équipe a sorti l'objectif de lettres ET que les deux équipes ont joué autant
// de tours ; égalité → l'équipe qui a joué en second l'emporte.
const { loadPacks, shuffle } = require('../content');
const { scheduleTimer, clearTimer } = require('../timerUtil');

// Lettres de la piste : ni les plus fréquentes (A, E…) ni les plus rares (K, W, X, Y, Z, J, Q).
const LETTERS = ['B', 'C', 'D', 'F', 'G', 'H', 'I', 'L', 'M', 'N', 'O', 'P', 'R', 'S', 'T', 'U', 'V'];
const TEAM_NAMES = ['Équipe Soleil', 'Équipe Lune'];
const TEAM_ICONS = ['☀️', '🌙'];

const clampInt = (v, min, max, def) => {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
};
// Majuscules sans accents ni trait d'union : « Crème-brûlée » → « CREMEBRULEE ».
function normWord(t) {
  return String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/œ/gi, 'OE').replace(/æ/gi, 'AE').toUpperCase();
}
// Un seul mot : lettres, éventuellement reliées par des traits d'union ou une apostrophe.
function validShape(raw) {
  const t = String(raw || '').trim();
  return /^[\p{L}]+(?:[-'’][\p{L}]+)*$/u.test(t) && normWord(t).replace(/[^A-Z]/g, '').length >= 2;
}

function loadCategories(packNames) {
  const packs = loadPacks('pousselettres').filter(p => !packNames || !packNames.length || packNames.includes(p.name));
  const seen = new Set();
  const out = [];
  for (const p of packs) for (const c of (p.data.categories || [])) {
    const k = String(c).trim().toLowerCase();
    if (k && !seen.has(k)) { seen.add(k); out.push(String(c).trim()); }
  }
  return out;
}

// Applique un mot à la piste. pos : -depth..+depth (0 = milieu) ; l'équipe 0 pousse vers +.
// Renvoie la liste des mouvements, dans l'ordre du mot (pour l'animation).
function applyWord(board, word, team, depth) {
  const dir = team === 0 ? 1 : -1;
  const moves = [];
  for (const ch of normWord(word).replace(/[^A-Z]/g, '')) {
    const tile = board[ch];
    if (!tile || tile.out !== null) continue;
    tile.pos += dir;
    if (Math.abs(tile.pos) > depth) { tile.out = team; tile.pos = dir * (depth + 1); }
    moves.push({ letter: ch, pos: tile.pos, out: tile.out });
  }
  return moves;
}
const outsOf = (board, team) => Object.values(board).filter(t => t.out === team).length;
const cloneBoard = (b) => JSON.parse(JSON.stringify(b));
const boardList = (b) => LETTERS.map(l => ({ letter: l, pos: b[l].pos, out: b[l].out }));

function start(room, io, config = {}) {
  const ids = shuffle(room.connectedPlayerIds());
  const teams = [[], []];
  ids.forEach((id, i) => teams[i % 2].push(id));
  const board = {};
  LETTERS.forEach(l => { board[l] = { pos: 0, out: null }; });
  const deck = shuffle(loadCategories(config.packNames));
  const gs = room.gameState = {
    teams,
    captainIdx: [0, 0],
    board,
    depth: clampInt(config.depth, 2, 4, 3),
    target: clampInt(config.target, 1, 8, 5),
    turnSeconds: clampInt(config.turnSeconds, 15, 90, 30),
    contest: config.contest !== false,
    contestSeconds: 7,
    voteSeconds: 12,
    maxTurns: 40,
    deck,
    deckIdx: 0,
    first: Math.random() < 0.5 ? 0 : 1,
    turnsPlayed: [0, 0],
    team: null,
    used: [],          // mots déjà joués (forme normalisée)
    history: [],       // { team, word, letters }
    phase: 'idle',
    current: null,
    timer: null,
  };
  gs.team = gs.first;
  if (!deck.length || !teams[1].length) return finish(room, io, !deck.length ? 'Aucune catégorie disponible.' : 'Il faut au moins 2 joueurs.');
  startTurn(room, io);
}

function name(room, id) { const p = room.players.get(id); return p ? p.name : '?'; }
function teamsPayload(room, gs) {
  return gs.teams.map((ids, i) => ({ name: TEAM_NAMES[i], icon: TEAM_ICONS[i], outs: outsOf(gs.board, i), players: ids.map(id => ({ id, name: name(room, id) })) }));
}
function base(room, gs) {
  return {
    type: 'pousselettres', team: gs.team, teams: teamsPayload(room, gs), board: boardList(gs.board),
    depth: gs.depth, target: gs.target, turn: gs.turnsPlayed[0] + gs.turnsPlayed[1] + 1, first: gs.first,
    history: gs.history.slice(-6),
  };
}
// Capitaine du tour : chacun son tour dans l'équipe (en sautant les déconnectés).
function captainOf(room, gs, team) {
  const ids = gs.teams[team];
  for (let k = 0; k < ids.length; k++) {
    const id = ids[(gs.captainIdx[team] + k) % ids.length];
    const p = room.players.get(id);
    if (p && p.connected) { gs.captainIdx[team] = (gs.captainIdx[team] + k) % ids.length; return id; }
  }
  return ids[gs.captainIdx[team] % ids.length];
}

function startTurn(room, io, replay = false) {
  const gs = room.gameState;
  clearTimer(gs);
  if (gs.deckIdx >= gs.deck.length) { gs.deck = shuffle(gs.deck); gs.deckIdx = 0; }
  const category = gs.deck[gs.deckIdx++];
  const captain = captainOf(room, gs, gs.team);
  gs.phase = 'turn';
  gs.current = { category, captain, deadline: Date.now() + gs.turnSeconds * 1000, replay };
  room.activate(io, { ...base(room, gs), phase: 'turn', category, captainId: captain, captainName: name(room, captain), deadline: gs.current.deadline, replay });
  scheduleTimer(gs, gs.turnSeconds * 1000, () => endTurn(room, io, { timeout: true }));
}

// Le capitaine propose un mot.
function submitWord(room, io, playerId, raw) {
  const gs = room.gameState;
  if (gs.phase !== 'turn' || playerId !== gs.current.captain) return;
  const word = String(raw || '').trim().slice(0, 30);
  const err = (msg) => room.sendPrivate(io, playerId, { type: 'pousselettres', error: msg, turn: base(room, gs).turn });
  if (!validShape(word)) return err('Un seul mot, en lettres (un trait d\'union est accepté).');
  const key = normWord(word).replace(/[^A-Z]/g, '');
  if (gs.used.includes(key)) return err(`« ${word} » a déjà été joué dans cette partie.`);
  clearTimer(gs);
  const before = cloneBoard(gs.board);
  const moves = applyWord(gs.board, word, gs.team, gs.depth);
  gs.used.push(key);
  gs.current.word = word;
  gs.current.before = before;
  gs.current.moves = moves;
  if (!gs.contest) return afterWord(room, io);
  gs.phase = 'check';
  gs.current.deadline = Date.now() + gs.contestSeconds * 1000;
  room.activate(io, { ...base(room, gs), phase: 'check', category: gs.current.category, word, moves, captainName: name(room, gs.current.captain), deadline: gs.current.deadline });
  scheduleTimer(gs, gs.contestSeconds * 1000, () => afterWord(room, io));
}

// Le mot est accepté : on note le tour et on passe à la suite.
function afterWord(room, io) {
  const gs = room.gameState;
  if (gs.phase !== 'check' && gs.phase !== 'turn' && gs.phase !== 'vote') return;
  gs.history.push({ team: gs.team, word: gs.current.word, letters: gs.current.moves.length });
  endTurn(room, io, {});
}

function contest(room, io, playerId) {
  const gs = room.gameState;
  if (gs.phase !== 'check' || !gs.teams[1 - gs.team].includes(playerId)) return;
  clearTimer(gs);
  gs.phase = 'vote';
  gs.current.contester = playerId;
  gs.current.votes = {};
  gs.current.deadline = Date.now() + gs.voteSeconds * 1000;
  room.activate(io, { ...base(room, gs), phase: 'vote', category: gs.current.category, word: gs.current.word, contesterName: name(room, playerId), deadline: gs.current.deadline, received: 0, expected: room.connectedPlayerIds().length });
  scheduleTimer(gs, gs.voteSeconds * 1000, () => resolveVote(room, io));
}

function vote(room, io, playerId, ok) {
  const gs = room.gameState;
  if (gs.phase !== 'vote' || !gs.teams.flat().includes(playerId) || gs.current.votes[playerId] !== undefined) return;
  gs.current.votes[playerId] = !!ok;
  const received = Object.keys(gs.current.votes).length;
  const expected = room.connectedPlayerIds().length;
  io.to(room.code).emit('game:update', { type: 'pousselettres', kind: 'progress', received, expected });
  if (received >= expected) resolveVote(room, io);
}

// Majorité stricte de « refusé » → le mot est annulé (lettres remises) et l'équipe perd son tour.
// Sinon le mot reste et, contestation rejetée, l'équipe active rejoue aussitôt.
function resolveVote(room, io) {
  const gs = room.gameState;
  if (gs.phase !== 'vote') return;
  clearTimer(gs);
  const v = Object.values(gs.current.votes);
  const no = v.filter(x => !x).length, yes = v.length - no;
  const refused = no > yes;
  const word = gs.current.word;
  if (refused) {
    gs.board = gs.current.before;
    gs.used = gs.used.filter(k => k !== normWord(word).replace(/[^A-Z]/g, ''));
    gs.history.push({ team: gs.team, word, letters: 0, refused: true });
  } else {
    gs.history.push({ team: gs.team, word, letters: gs.current.moves.length });
  }
  gs.phase = 'verdict';
  const nextAt = Date.now() + 3500;
  room.activate(io, { ...base(room, gs), phase: 'verdict', word, refused, yes, no, nextAt });
  scheduleTimer(gs, 3500, () => endTurn(room, io, { replay: !refused, skipHistory: true }));
}

function endTurn(room, io, { timeout, replay } = {}) {
  const gs = room.gameState;
  clearTimer(gs);
  if (timeout && gs.phase === 'turn') {
    gs.history.push({ team: gs.team, word: null, letters: 0 });
    gs.turnsPlayed[gs.team]++;
    gs.phase = 'timeout';
    const nextAt = Date.now() + 2500;
    room.activate(io, { ...base(room, gs), phase: 'timeout', nextAt });
    return scheduleTimer(gs, 2500, () => nextTurn(room, io, false));
  }
  gs.turnsPlayed[gs.team]++;
  nextTurn(room, io, !!replay);
}

function nextTurn(room, io, replay) {
  const gs = room.gameState;
  const [a, b] = [outsOf(gs.board, 0), outsOf(gs.board, 1)];
  const even = gs.turnsPlayed[0] === gs.turnsPlayed[1];
  const total = gs.turnsPlayed[0] + gs.turnsPlayed[1];
  if (((a >= gs.target || b >= gs.target) && even) || total >= gs.maxTurns * 2 || Object.values(gs.board).every(t => t.out !== null)) {
    return finish(room, io);
  }
  // L'équipe qui a joué passe la main au capitaine suivant ; si elle rejoue, elle garde le tour.
  // (Une équipe qui rejoue après une contestation rejetée compte ce tour bonus comme un vrai tour :
  //  l'autre équipe passe le sien, comme dans le jeu de plateau.)
  if (replay) { gs.turnsPlayed[1 - gs.team]++; }
  else { gs.captainIdx[gs.team]++; gs.team = 1 - gs.team; }
  startTurn(room, io, replay);
}

function finish(room, io, error) {
  const gs = room.gameState;
  clearTimer(gs);
  gs.phase = 'end';
  const outs = [outsOf(gs.board, 0), outsOf(gs.board, 1)];
  const winner = outs[0] === outs[1] ? 1 - gs.first : (outs[0] > outs[1] ? 0 : 1);
  if (!error) {
    gs.teams.forEach((ids, t) => ids.forEach(id => room.addScore(id, outs[t] * 100 + (t === winner ? 200 : 0))));
  }
  room.reveal(io, {
    type: 'pousselettres', phase: 'end', error: error || null, outs, winner, tie: outs[0] === outs[1],
    teams: teamsPayload(room, gs), board: boardList(gs.board), depth: gs.depth,
    words: gs.history.filter(h => h.word && !h.refused).length, scores: room.leaderboard(),
  });
}

function onPlayerAction(room, io, id, action, payload = {}) {
  const gs = room.gameState;
  if (!gs || !id) return;
  if (action === 'word') submitWord(room, io, id, payload.word);
  else if (action === 'pass' && gs.phase === 'turn' && id === gs.current.captain) endTurn(room, io, { timeout: true });
  else if (action === 'contest') contest(room, io, id);
  else if (action === 'vote') vote(room, io, id, payload.ok);
}

function onHostAction(room, io, socket, action) {
  const gs = room.gameState;
  if (!gs) return;
  if (action === 'skipPhase') {
    if (gs.phase === 'turn') endTurn(room, io, { timeout: true });
    else if (gs.phase === 'check') afterWord(room, io);
    else if (gs.phase === 'vote') resolveVote(room, io);
  } else if (action === 'finishNow' && gs.phase !== 'end') finish(room, io);
  else if (action === 'finish') {
    clearTimer(gs);
    require('../hub').endMiniGame(room, io);
  }
}

module.exports = { start, onPlayerAction, onHostAction, applyWord, normWord, validShape, loadCategories, LETTERS };
