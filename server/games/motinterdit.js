// 🚫 Mot interdit — à tour de rôle, un joueur fait deviner un maximum de mots à voix haute sans
// prononcer les 5 mots interdits de la carte. Le joueur suivant est l'ARBITRE : il voit la carte et
// buzze en cas de faute (carte perdue). Les autres devinent à l'oral ; l'orateur touche « Trouvé »
// puis indique qui a trouvé. Points : orateur +100 par mot, devineur +50. Passer = carte perdue.
// Contenu : packs « motinterdit » { cards: [{ word, forbidden: [5 mots] }] }.
const { loadPacks, shuffle } = require('../content');
const { scheduleTimer, clearTimer } = require('../timerUtil');
const { endMiniGame } = require('../hub');

const clampInt = (v, min, max, def) => {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
};
const nameOf = (room, id) => { const p = room.players.get(id); return p ? p.name : '?'; };

function loadCards(packNames) {
  const out = [], seen = new Set();
  for (const p of loadPacks('motinterdit')) {
    if (packNames && packNames.length && !packNames.includes(p.name)) continue;
    for (const c of (p.data.cards || [])) {
      const word = String((c && c.word) || '').trim();
      const forbidden = Array.isArray(c && c.forbidden) ? c.forbidden.map(f => String(f).trim()).filter(Boolean).slice(0, 5) : [];
      if (!word || forbidden.length < 3 || seen.has(word.toLowerCase())) continue;
      seen.add(word.toLowerCase());
      out.push({ word, forbidden, pack: p.name, icon: p.data.icon || '🚫' });
    }
  }
  return out;
}

function start(room, io, config = {}) {
  const ids = shuffle(room.connectedPlayerIds());
  const per = clampInt(config.turnsPerPlayer, 1, 3, 1);
  const turns = [];
  for (let k = 0; k < per; k++) ids.forEach((id, i) => turns.push({ speaker: id, referee: ids[(i + 1) % ids.length] }));
  const gs = room.gameState = {
    deck: shuffle(loadCards(config.packNames)),
    turns,
    turnMs: clampInt(config.turnSeconds, 30, 120, 60) * 1000,
    readyMs: 30000,
    revealMs: clampInt(config.revealSeconds, 5, 30, 8) * 1000,
    playerIds: ids,
    totals: {},
    turnIdx: -1, phase: 'idle', current: null, timer: null,
  };
  ids.forEach(id => { gs.totals[id] = { points: 0, made: 0, guessed: 0 }; });
  if (ids.length < 3) return finish(room, io, 'Il faut au moins 3 joueurs (un orateur, un arbitre, un devineur).');
  if (gs.deck.length < 5) return finish(room, io, 'Pas assez de cartes.');
  nextTurn(room, io);
}

function roleOf(gs, id) {
  const t = gs.turns[gs.turnIdx];
  return id === t.speaker ? 'speaker' : id === t.referee ? 'referee' : 'guesser';
}
function drawCard(gs) { return gs.deck.length ? gs.deck.shift() : null; }

function sendRoles(room, io) {
  const gs = room.gameState, c = gs.current;
  gs.playerIds.forEach(id => {
    const role = roleOf(gs, id);
    room.sendPrivate(io, id, {
      type: 'motinterdit', turn: gs.turnIdx + 1, phase: gs.phase, role,
      card: (role === 'guesser' || gs.phase !== 'play') ? null : c.card,
      guessers: role === 'speaker' ? gs.playerIds.filter(x => roleOf(gs, x) === 'guesser').map(x => ({ id: x, name: nameOf(room, x) })) : undefined,
      found: c.found.length,
    });
  });
}

function basePayload(room) {
  const gs = room.gameState, c = gs.current, t = gs.turns[gs.turnIdx];
  return {
    type: 'motinterdit', index: gs.turnIdx + 1, total: gs.turns.length,
    activeId: t.speaker, speakerName: nameOf(room, t.speaker), refereeName: nameOf(room, t.referee),
    found: c.found.length, passed: c.passed, buzzed: c.buzzed,
  };
}

function nextTurn(room, io) {
  const gs = room.gameState;
  clearTimer(gs);
  gs.turnIdx++;
  if (gs.turnIdx >= gs.turns.length || !gs.deck.length) return finish(room, io);
  gs.phase = 'ready';
  gs.current = { card: null, found: [], passed: 0, buzzed: 0, log: [], deadline: null };
  room.activate(io, { ...basePayload(room), phase: 'ready', turnMs: gs.turnMs });
  sendRoles(room, io);
  scheduleTimer(gs, gs.readyMs, () => startPlay(room, io));
}

function startPlay(room, io) {
  const gs = room.gameState, c = gs.current;
  if (gs.phase !== 'ready') return;
  clearTimer(gs);
  gs.phase = 'play';
  c.card = drawCard(gs);
  c.deadline = Date.now() + gs.turnMs;
  room.activate(io, { ...basePayload(room), phase: 'play', deadline: c.deadline, turnMs: gs.turnMs });
  sendRoles(room, io);
  scheduleTimer(gs, gs.turnMs, () => endTurn(room, io));
}

function nextCard(room, io, event) {
  const gs = room.gameState, c = gs.current;
  c.log.push(event);
  c.card = drawCard(gs);
  io.to(room.code).emit('game:update', { type: 'motinterdit', kind: 'score', found: c.found.length, passed: c.passed, buzzed: c.buzzed, last: event });
  if (!c.card) return endTurn(room, io);
  sendRoles(room, io);
}

function onFound(room, io, id, by) {
  const gs = room.gameState, c = gs.current, t = gs.turns[gs.turnIdx];
  if (gs.phase !== 'play' || id !== t.speaker || !c.card) return;
  const guessers = gs.playerIds.filter(x => roleOf(gs, x) === 'guesser');
  const who = guessers.includes(by) ? by : guessers.length === 1 ? guessers[0] : null;
  gs.totals[t.speaker].points += 100; gs.totals[t.speaker].made++;
  room.addScore(t.speaker, 100);
  if (who) { gs.totals[who].points += 50; gs.totals[who].guessed++; room.addScore(who, 50); }
  c.found.push({ word: c.card.word, by: who ? nameOf(room, who) : null });
  nextCard(room, io, { kind: 'found', word: c.card.word, by: who ? nameOf(room, who) : null });
}
function onPass(room, io, id) {
  const gs = room.gameState, c = gs.current, t = gs.turns[gs.turnIdx];
  if (gs.phase !== 'play' || id !== t.speaker || !c.card) return;
  c.passed++;
  nextCard(room, io, { kind: 'pass', word: c.card.word });
}
function onBuzz(room, io, id) {
  const gs = room.gameState, c = gs.current, t = gs.turns[gs.turnIdx];
  if (gs.phase !== 'play' || id !== t.referee || !c.card) return;
  c.buzzed++;
  nextCard(room, io, { kind: 'buzz', word: c.card.word });
}

function endTurn(room, io) {
  const gs = room.gameState, c = gs.current;
  if (gs.phase !== 'play') return;
  clearTimer(gs);
  gs.phase = 'turnEnd';
  if (c.card) c.log.push({ kind: 'left', word: c.card.word });
  room.activate(io, { ...basePayload(room), phase: 'turnEnd', log: c.log, points: c.found.length * 100, isLast: gs.turnIdx + 1 >= gs.turns.length, nextAt: Date.now() + gs.revealMs });
  sendRoles(room, io);
  scheduleTimer(gs, gs.revealMs, () => nextTurn(room, io));
}

function finish(room, io, error) {
  const gs = room.gameState;
  clearTimer(gs);
  gs.phase = 'end';
  const ranking = Object.entries(gs.totals).map(([id, t]) => ({ id, name: nameOf(room, id), points: t.points, made: t.made, guessed: t.guessed }))
    .sort((a, b) => b.points - a.points);
  room.reveal(io, { type: 'motinterdit', phase: 'end', error: error || null, ranking, scores: room.leaderboard() });
}

function onPlayerAction(room, io, playerId, action, payload = {}) {
  const gs = room.gameState;
  if (!gs || gs.phase === 'end') return;
  if (action === 'ready' && gs.phase === 'ready' && playerId === gs.turns[gs.turnIdx].speaker) return startPlay(room, io);
  if (action === 'found') return onFound(room, io, playerId, payload.by);
  if (action === 'pass') return onPass(room, io, playerId);
  if (action === 'buzz') return onBuzz(room, io, playerId);
}
function onHostAction(room, io, socket, action) {
  const gs = room.gameState;
  if (!gs) return;
  if (action === 'skipPhase') {
    if (gs.phase === 'ready') return startPlay(room, io);
    if (gs.phase === 'play') return endTurn(room, io);
    if (gs.phase === 'turnEnd') return nextTurn(room, io);
  }
  if (action === 'finish') { clearTimer(gs); endMiniGame(room, io); }
}

module.exports = { start, onPlayerAction, onHostAction, loadCards };
