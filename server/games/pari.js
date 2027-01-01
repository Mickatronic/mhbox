// 🎯 Pari tenu — une catégorie s'affiche (« des marques de voiture »). Chacun annonce en secret
// combien il est capable d'en citer. Le plus gros pari (à égalité : le premier arrivé) doit tenir
// parole : citer ses N réponses À VOIX HAUTE avant la fin du chrono. Les autres jugent ensuite sur
// leur téléphone : pari tenu ou raté ? Tenu : +50 pts + 25 par réponse annoncée. Raté : chacun des
// autres joueurs gagne +50 pts. Contenu : packs « pari » { categories: ["des …", …] }.
const { loadPacks, shuffle } = require('../content');
const { scheduleTimer, clearTimer } = require('../timerUtil');
const { endMiniGame } = require('../hub');

const clampInt = (v, min, max, def) => {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
};
const nameOf = (room, id) => { const p = room.players.get(id); return p ? p.name : '?'; };
const MAX_BID = 30;

function loadCategories(packNames) {
  const out = [];
  const seen = new Set();
  for (const p of loadPacks('pari')) {
    if (packNames && packNames.length && !packNames.includes(p.name)) continue;
    for (const c of (p.data.categories || [])) {
      const t = String(c || '').trim();
      if (!t || seen.has(t.toLowerCase())) continue;
      seen.add(t.toLowerCase());
      out.push({ text: t, icon: p.data.icon || '🎯' });
    }
  }
  return out;
}

function start(room, io, config = {}) {
  const cats = shuffle(loadCategories(config.packNames));
  const gs = room.gameState = {
    cats,
    total: Math.min(cats.length, clampInt(config.rounds, 2, 15, 6)),
    bidMs: clampInt(config.bidSeconds, 8, 60, 20) * 1000,
    challengeMs: clampInt(config.challengeSeconds, 15, 120, 45) * 1000,
    judgeMs: clampInt(config.judgeSeconds, 8, 40, 15) * 1000,
    revealMs: clampInt(config.revealSeconds, 4, 30, 8) * 1000,
    playerIds: room.connectedPlayerIds(),
    totals: {},
    index: -1,
    phase: 'idle',
    current: null,
    timer: null,
  };
  gs.playerIds.forEach(id => { gs.totals[id] = { points: 0, won: 0, lost: 0, bestBid: 0 }; });
  if (!gs.total) return finish(room, io, 'Aucune catégorie disponible.');
  next(room, io);
}

function next(room, io) {
  const gs = room.gameState;
  clearTimer(gs);
  gs.index++;
  if (gs.index >= gs.total) return finish(room, io);
  gs.phase = 'bid';
  const cat = gs.cats[gs.index];
  gs.current = { cat: cat.text, icon: cat.icon, bids: {}, order: [], deadline: Date.now() + gs.bidMs };
  room.activate(io, {
    type: 'pari', phase: 'bid', index: gs.index + 1, total: gs.total, cat: cat.text, icon: cat.icon, maxBid: MAX_BID,
    deadline: gs.current.deadline, bidMs: gs.bidMs, received: 0, expected: room.connectedPlayerIds().length,
  });
  gs.playerIds.forEach(id => room.sendPrivate(io, id, { type: 'pari', index: gs.index + 1, bid: null }));
  scheduleTimer(gs, gs.bidMs, () => closeBids(room, io));
}

function bid(room, io, id, value) {
  const gs = room.gameState;
  const c = gs.current;
  const n = parseInt(value, 10);
  if (gs.phase !== 'bid' || !gs.totals[id] || c.bids[id] !== undefined || !(n >= 1 && n <= MAX_BID)) return;
  c.bids[id] = n;
  c.order.push(id);
  room.sendPrivate(io, id, { type: 'pari', index: gs.index + 1, bid: n });
  const received = Object.keys(c.bids).length, expected = room.connectedPlayerIds().length;
  io.to(room.code).emit('game:update', { type: 'pari', kind: 'progress', received, expected });
  if (received >= expected) closeBids(room, io);
}

function closeBids(room, io) {
  const gs = room.gameState;
  const c = gs.current;
  if (gs.phase !== 'bid') return;
  clearTimer(gs);
  const ranked = c.order.slice().sort((a, b) => c.bids[b] - c.bids[a] || c.order.indexOf(a) - c.order.indexOf(b));
  if (!ranked.length) {
    gs.phase = 'reveal';
    room.activate(io, { type: 'pari', phase: 'reveal', index: gs.index + 1, total: gs.total, cat: c.cat, icon: c.icon, skipped: true, isLast: gs.index + 1 >= gs.total, nextAt: Date.now() + gs.revealMs });
    return scheduleTimer(gs, gs.revealMs, () => next(room, io));
  }
  c.bidderId = ranked[0];
  c.target = c.bids[c.bidderId];
  gs.totals[c.bidderId].bestBid = Math.max(gs.totals[c.bidderId].bestBid, c.target);
  c.allBids = ranked.map(id => ({ name: nameOf(room, id), bid: c.bids[id] }));
  gs.phase = 'challenge';
  c.deadline = Date.now() + gs.challengeMs;
  room.activate(io, {
    type: 'pari', phase: 'challenge', index: gs.index + 1, total: gs.total, cat: c.cat, icon: c.icon, activeId: c.bidderId, bidderName: nameOf(room, c.bidderId),
    target: c.target, bids: c.allBids, deadline: c.deadline, challengeMs: gs.challengeMs,
  });
  scheduleTimer(gs, gs.challengeMs, () => startJudge(room, io));
}

function startJudge(room, io) {
  const gs = room.gameState;
  const c = gs.current;
  if (gs.phase !== 'challenge') return;
  clearTimer(gs);
  const judges = gs.playerIds.filter(id => id !== c.bidderId);
  if (!judges.length) { c.votes = {}; return resolve(room, io); }
  gs.phase = 'judge';
  c.votes = {};
  c.deadline = Date.now() + gs.judgeMs;
  room.activate(io, {
    type: 'pari', phase: 'judge', index: gs.index + 1, total: gs.total, cat: c.cat, icon: c.icon, bidderId: c.bidderId, bidderName: nameOf(room, c.bidderId),
    target: c.target, deadline: c.deadline, judgeMs: gs.judgeMs, received: 0, expected: judges.filter(id => room.players.get(id) && room.players.get(id).connected).length,
  });
  gs.playerIds.forEach(id => room.sendPrivate(io, id, { type: 'pari', index: gs.index + 1, vote: null }));
  scheduleTimer(gs, gs.judgeMs, () => resolve(room, io));
}

function judge(room, io, id, ok) {
  const gs = room.gameState;
  const c = gs.current;
  if (gs.phase !== 'judge' || !gs.totals[id] || id === c.bidderId || c.votes[id] !== undefined) return;
  c.votes[id] = !!ok;
  room.sendPrivate(io, id, { type: 'pari', index: gs.index + 1, vote: !!ok });
  const judges = room.connectedPlayerIds().filter(x => gs.totals[x] && x !== c.bidderId);
  io.to(room.code).emit('game:update', { type: 'pari', kind: 'progress', received: Object.keys(c.votes).length, expected: judges.length });
  if (judges.every(x => c.votes[x] !== undefined)) resolve(room, io);
}

function resolve(room, io) {
  const gs = room.gameState;
  const c = gs.current;
  if (gs.phase !== 'judge' && gs.phase !== 'challenge') return;
  clearTimer(gs);
  gs.phase = 'reveal';
  const votes = Object.values(c.votes || {});
  const yes = votes.filter(Boolean).length, no = votes.length - yes;
  // Sans vote, ou à égalité : le bénéfice du doute va au parieur.
  const held = yes >= no;
  const gains = [];
  if (held) {
    const pts = 50 + 25 * c.target;
    gs.totals[c.bidderId].points += pts; gs.totals[c.bidderId].won++;
    room.addScore(c.bidderId, pts);
    gains.push({ name: nameOf(room, c.bidderId), points: pts });
  } else {
    gs.totals[c.bidderId].lost++;
    gs.playerIds.filter(id => id !== c.bidderId).forEach(id => { gs.totals[id].points += 50; room.addScore(id, 50); gains.push({ name: nameOf(room, id), points: 50 }); });
  }
  room.activate(io, {
    type: 'pari', phase: 'reveal', index: gs.index + 1, total: gs.total, cat: c.cat, icon: c.icon, bidderId: c.bidderId, bidderName: nameOf(room, c.bidderId),
    target: c.target, held, yes, no, gains, isLast: gs.index + 1 >= gs.total, nextAt: Date.now() + gs.revealMs,
  });
  scheduleTimer(gs, gs.revealMs, () => next(room, io));
}

function finish(room, io, error) {
  const gs = room.gameState;
  clearTimer(gs);
  gs.phase = 'end';
  const ranking = Object.entries(gs.totals).map(([id, t]) => ({ id, name: nameOf(room, id), points: t.points, won: t.won, lost: t.lost, bestBid: t.bestBid }))
    .sort((a, b) => b.points - a.points || b.won - a.won);
  room.reveal(io, { type: 'pari', phase: 'end', error: error || null, total: Math.min(gs.total, gs.index + 1), ranking, scores: room.leaderboard() });
}

function onPlayerAction(room, io, playerId, action, payload = {}) {
  const gs = room.gameState;
  if (!gs || gs.phase === 'end') return;
  if (action === 'bid') bid(room, io, playerId, payload.bid);
  if (action === 'done' && gs.phase === 'challenge' && gs.current.bidderId === playerId) startJudge(room, io);
  if (action === 'judge') judge(room, io, playerId, payload.ok);
}
function onHostAction(room, io, socket, action) {
  const gs = room.gameState;
  if (!gs) return;
  if (action === 'skipPhase') {
    if (gs.phase === 'bid') return closeBids(room, io);
    if (gs.phase === 'challenge') return startJudge(room, io);
    if (gs.phase === 'judge') return resolve(room, io);
    if (gs.phase === 'reveal') return next(room, io);
  }
  if (action === 'finish') { clearTimer(gs); endMiniGame(room, io); }
}

module.exports = { start, onPlayerAction, onHostAction, loadCategories };
