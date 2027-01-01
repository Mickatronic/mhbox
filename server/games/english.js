// 🎩 So British ! — une phrase en français s'affiche, quatre versions anglaises sont proposées :
// une seule est correcte, les autres sont des pièges classiques (faux amis, mot-à-mot, fautes de
// grammaire). Bonne réponse : 100 pts + jusqu'à 50 pts de bonus de rapidité. Pas de pénalité.
// Contenu : packs « english » { fr, en, traps: [3], note, level (1 facile · 2 moyen · 3 difficile) }.
const { loadPacks, shuffle } = require('../content');
const { scheduleTimer, clearTimer } = require('../timerUtil');
const { endMiniGame } = require('../hub');

const clampInt = (v, min, max, def) => {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
};
const LEVELS = { facile: [1], moyen: [1, 2], difficile: [2, 3], expert: [3] };

function loadItems(packNames) {
  const out = [];
  const seen = new Set();
  for (const p of loadPacks('english')) {
    if (packNames && packNames.length && !packNames.includes(p.name)) continue;
    for (const it of (p.data.items || [])) {
      const fr = String((it && it.fr) || '').trim();
      const en = String((it && it.en) || '').trim();
      const traps = [...new Set((Array.isArray(it && it.traps) ? it.traps : []).map(t => String(t || '').trim()).filter(t => t && t !== en))];
      if (!fr || !en || traps.length < 3 || seen.has(fr.toLowerCase())) continue;
      seen.add(fr.toLowerCase());
      const level = [1, 2, 3].includes(Number(it.level)) ? Number(it.level) : 2;
      out.push({ fr, en, traps: traps.slice(0, 3), note: String(it.note || '').trim(), level, pack: p.name });
    }
  }
  return out;
}
const nameOf = (room, id) => { const p = room.players.get(id); return p ? p.name : '?'; };

function start(room, io, config = {}) {
  const all = loadItems(config.packNames);
  const allowed = LEVELS[config.difficulty];
  const filtered = allowed ? all.filter(q => allowed.includes(q.level)) : all;
  const items = shuffle(filtered.length ? filtered : all);
  const gs = room.gameState = {
    items,
    total: Math.min(items.length, clampInt(config.rounds, 3, 30, 10)),
    answerMs: clampInt(config.answerSeconds, 6, 40, 15) * 1000,
    revealMs: clampInt(config.revealSeconds, 4, 30, 8) * 1000,
    playerIds: room.connectedPlayerIds(),
    totals: {},
    index: -1,
    phase: 'idle',
    current: null,
    timer: null,
  };
  gs.playerIds.forEach(id => { gs.totals[id] = { points: 0, good: 0, streak: 0, best: 0 }; });
  if (!gs.total) return finish(room, io, 'Aucune phrase disponible.');
  next(room, io);
}

function next(room, io) {
  const gs = room.gameState;
  clearTimer(gs);
  gs.index++;
  if (gs.index >= gs.total) return finish(room, io);
  gs.phase = 'answer';
  const it = gs.items[gs.index];
  const choices = shuffle([it.en, ...it.traps]);
  const startAt = Date.now();
  gs.current = { ...it, choices, answers: {}, startAt, deadline: startAt + gs.answerMs };
  room.activate(io, {
    type: 'english', phase: 'answer', index: gs.index + 1, total: gs.total, fr: it.fr, level: it.level, choices,
    deadline: gs.current.deadline, received: 0, expected: room.connectedPlayerIds().length,
  });
  gs.playerIds.forEach(id => room.sendPrivate(io, id, { type: 'english', index: gs.index + 1, choice: null }));
  scheduleTimer(gs, gs.answerMs, () => resolve(room, io));
}

function answer(room, io, id, choice) {
  const gs = room.gameState;
  const c = gs.current;
  const idx = parseInt(choice, 10);
  if (gs.phase !== 'answer' || !gs.totals[id] || c.answers[id] || !(idx >= 0 && idx < c.choices.length)) return;
  const now = Date.now();
  if (now > c.deadline + 250) return;
  c.answers[id] = { idx, ms: Math.max(0, now - c.startAt) };
  room.sendPrivate(io, id, { type: 'english', index: gs.index + 1, choice: idx });
  const received = Object.keys(c.answers).length, expected = room.connectedPlayerIds().length;
  io.to(room.code).emit('game:update', { type: 'english', kind: 'progress', received, expected });
  if (received >= expected) resolve(room, io);
}

function resolve(room, io) {
  const gs = room.gameState;
  const c = gs.current;
  if (gs.phase !== 'answer') return;
  clearTimer(gs);
  gs.phase = 'reveal';
  const good = c.choices.indexOf(c.en);
  const results = gs.playerIds.map(id => {
    const a = c.answers[id];
    const t = gs.totals[id];
    const ok = !!a && a.idx === good;
    let points = 0;
    if (ok) {
      points = 100 + Math.round(50 * Math.max(0, 1 - a.ms / gs.answerMs));
      t.good++; t.streak++; t.best = Math.max(t.best, t.streak);
      t.points += points;
      room.addScore(id, points);
    } else t.streak = 0;
    return { id, name: nameOf(room, id), answered: !!a, choice: a ? a.idx : null, ok, ms: a ? a.ms : null, points, streak: t.streak };
  });
  const fastest = results.filter(r => r.ok).sort((a, b) => a.ms - b.ms)[0];
  const isLast = gs.index + 1 >= gs.total;
  room.activate(io, {
    type: 'english', phase: 'reveal', index: gs.index + 1, total: gs.total, fr: c.fr, level: c.level, note: c.note,
    choices: c.choices.map((text, i) => ({ text, correct: i === good, voters: results.filter(r => r.choice === i).map(r => r.name) })),
    good, results, fastest: fastest ? { name: fastest.name, ms: fastest.ms } : null,
    nGood: results.filter(r => r.ok).length, isLast, nextAt: Date.now() + gs.revealMs,
  });
  scheduleTimer(gs, gs.revealMs, () => next(room, io));
}

function finish(room, io, error) {
  const gs = room.gameState;
  clearTimer(gs);
  gs.phase = 'end';
  const ranking = Object.entries(gs.totals).map(([id, t]) => ({ id, name: nameOf(room, id), points: t.points, good: t.good, best: t.best }))
    .sort((a, b) => b.points - a.points || b.good - a.good);
  room.reveal(io, { type: 'english', phase: 'end', error: error || null, total: gs.total, ranking, scores: room.leaderboard() });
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

module.exports = { start, onPlayerAction, onHostAction, loadItems };
