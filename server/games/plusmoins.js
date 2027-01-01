// ⚖️ Plus ou moins — deux éléments côte à côte : « Lequel est le plus haut ? », « Lequel est sorti
// en premier ? ». Chacun choisit sur son téléphone. Bonne réponse : 100 + jusqu'à 50 de rapidité
// + bonus de série (+10 par bonne réponse d'affilée, jusqu'à +50).
// Contenu : packs « plusmoins » { question, unit, more (true : le plus grand gagne ; false : le
// plus petit), kind ('number' | 'year'), minRatio | minGap, note, items: [{ name, value, note? }] }.
const { loadPacks, shuffle } = require('../content');
const { scheduleTimer, clearTimer } = require('../timerUtil');
const { endMiniGame } = require('../hub');

const clampInt = (v, min, max, def) => {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
};
const nameOf = (room, id) => { const p = room.players.get(id); return p ? p.name : '?'; };

function loadPacksPM(packNames) {
  return loadPacks('plusmoins')
    .filter(p => !packNames || !packNames.length || packNames.includes(p.name))
    .map(p => {
      const d = p.data;
      const items = (d.items || []).filter(i => i && i.name && Number.isFinite(Number(i.value))).map(i => ({ name: String(i.name), value: Number(i.value), note: i.note ? String(i.note) : '' }));
      return {
        name: p.name, icon: d.icon || '⚖️', question: d.question || 'Lequel est le plus grand ?', unit: d.unit || '', more: d.more !== false,
        kind: d.kind === 'year' ? 'year' : 'number', minRatio: Number(d.minRatio) || 1.12, minGap: Number(d.minGap) || 3, note: d.note || '', items,
      };
    })
    .filter(p => p.items.length >= 4);
}
function distinct(pack, a, b) {
  if (pack.kind === 'year') return Math.abs(a.value - b.value) >= pack.minGap;
  const lo = Math.min(Math.abs(a.value), Math.abs(b.value)), hi = Math.max(Math.abs(a.value), Math.abs(b.value));
  return lo > 0 ? hi / lo >= pack.minRatio : hi > 0;
}
// Construit n duels, en répartissant les paquets et sans réutiliser un élément trop tôt
function buildDuels(packs, n) {
  const out = [];
  const used = new Set();
  const order = [];
  while (order.length < n && packs.length) order.push(...shuffle(packs.slice()));
  for (const pack of order.slice(0, n)) {
    const pool = shuffle(pack.items.filter(i => !used.has(pack.name + i.name)));
    const src = pool.length >= 2 ? pool : shuffle(pack.items.slice());
    let pair = null;
    for (let i = 0; i < src.length && !pair; i++) for (let j = i + 1; j < src.length && !pair; j++) if (distinct(pack, src[i], src[j])) pair = [src[i], src[j]];
    if (!pair) continue;
    pair.forEach(i => used.add(pack.name + i.name));
    const winner = (pack.more ? pair[0].value > pair[1].value : pair[0].value < pair[1].value) ? 0 : 1;
    out.push({ pack, a: pair[0], b: pair[1], winner });
  }
  return out;
}

function start(room, io, config = {}) {
  const packs = loadPacksPM(config.packNames);
  const rounds = clampInt(config.rounds, 5, 30, 12);
  const duels = buildDuels(packs, rounds);
  const gs = room.gameState = {
    duels, total: duels.length,
    answerMs: clampInt(config.answerSeconds, 5, 30, 12) * 1000,
    revealMs: clampInt(config.revealSeconds, 3, 20, 7) * 1000,
    playerIds: room.connectedPlayerIds(),
    totals: {}, index: -1, phase: 'idle', current: null, timer: null,
  };
  gs.playerIds.forEach(id => { gs.totals[id] = { points: 0, correct: 0, streak: 0, best: 0 }; });
  if (!gs.total) return finish(room, io, 'Aucun duel disponible.');
  next(room, io);
}

function side(d, k) { const it = k === 0 ? d.a : d.b; return { name: it.name }; }

function next(room, io) {
  const gs = room.gameState;
  clearTimer(gs);
  gs.index++;
  if (gs.index >= gs.total) return finish(room, io);
  gs.phase = 'answer';
  const d = gs.duels[gs.index];
  gs.current = { ...d, answers: {}, startAt: Date.now(), deadline: Date.now() + gs.answerMs };
  room.activate(io, {
    type: 'plusmoins', phase: 'answer', index: gs.index + 1, total: gs.total, question: d.pack.question, icon: d.pack.icon, pack: d.pack.name,
    items: [side(d, 0), side(d, 1)], deadline: gs.current.deadline, answerMs: gs.answerMs, received: 0, expected: room.connectedPlayerIds().length,
  });
  gs.playerIds.forEach(id => room.sendPrivate(io, id, { type: 'plusmoins', index: gs.index + 1, choice: null }));
  scheduleTimer(gs, gs.answerMs, () => resolve(room, io));
}

function answer(room, io, id, choice) {
  const gs = room.gameState, c = gs.current;
  if (gs.phase !== 'answer' || !gs.totals[id] || c.answers[id] || (choice !== 0 && choice !== 1)) return;
  c.answers[id] = { choice, ms: Date.now() - c.startAt };
  room.sendPrivate(io, id, { type: 'plusmoins', index: gs.index + 1, choice });
  const received = Object.keys(c.answers).length, expected = room.connectedPlayerIds().length;
  io.to(room.code).emit('game:update', { type: 'plusmoins', kind: 'progress', received, expected });
  if (received >= expected) resolve(room, io);
}

function resolve(room, io) {
  const gs = room.gameState, c = gs.current;
  if (gs.phase !== 'answer') return;
  clearTimer(gs);
  gs.phase = 'reveal';
  const results = gs.playerIds.map(id => {
    const a = c.answers[id], t = gs.totals[id];
    const ok = !!a && a.choice === c.winner;
    let points = 0;
    if (ok) {
      t.streak++; t.correct++; t.best = Math.max(t.best, t.streak);
      points = 100 + Math.round(50 * Math.max(0, 1 - a.ms / gs.answerMs)) + Math.min(50, (t.streak - 1) * 10);
      t.points += points; room.addScore(id, points);
    } else t.streak = 0;
    return { id, name: nameOf(room, id), answered: !!a, choice: a ? a.choice : null, ok, points, streak: t.streak };
  });
  const it = (x) => ({ name: x.name, value: x.value, note: x.note });
  room.activate(io, {
    type: 'plusmoins', phase: 'reveal', index: gs.index + 1, total: gs.total, question: c.pack.question, icon: c.pack.icon, pack: c.pack.name,
    unit: c.pack.unit, kind: c.pack.kind, packNote: c.pack.note, items: [it(c.a), it(c.b)], winner: c.winner, results,
    isLast: gs.index + 1 >= gs.total, nextAt: Date.now() + gs.revealMs,
  });
  scheduleTimer(gs, gs.revealMs, () => next(room, io));
}

function finish(room, io, error) {
  const gs = room.gameState;
  clearTimer(gs);
  gs.phase = 'end';
  const ranking = Object.entries(gs.totals).map(([id, t]) => ({ id, name: nameOf(room, id), points: t.points, correct: t.correct, best: t.best }))
    .sort((a, b) => b.points - a.points);
  room.reveal(io, { type: 'plusmoins', phase: 'end', error: error || null, total: Math.min(gs.total, gs.index + 1), ranking, scores: room.leaderboard() });
}

function onPlayerAction(room, io, playerId, action, payload = {}) {
  const gs = room.gameState;
  if (!gs || gs.phase === 'end') return;
  if (action === 'answer') answer(room, io, playerId, payload.choice);
}
function onHostAction(room, io, socket, action) {
  const gs = room.gameState;
  if (!gs) return;
  if (action === 'skipPhase') {
    if (gs.phase === 'answer') return resolve(room, io);
    if (gs.phase === 'reveal') return next(room, io);
  }
  if (action === 'finish') { clearTimer(gs); endMiniGame(room, io); }
}

module.exports = { start, onPlayerAction, onHostAction, loadPacksPM, buildDuels, distinct };
