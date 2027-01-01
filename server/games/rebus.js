// 🧩 Rébus Emoji — une suite d'emojis s'affiche sur la TV (🦁👑 → « Le Roi lion ») : trouve ce
// qu'elle représente. Deux façons de jouer :
//  · « choix » : 4 propositions sur le téléphone ; 100 pts + jusqu'à 50 pts de rapidité ;
//  · « saisie » : on tape la réponse (accents, majuscules et petites fautes tolérés), 3 essais ;
//    150 pts + jusqu'à 50 pts de rapidité. À mi-temps, un indice (premières lettres) apparaît.
// Pas de pénalité. Contenu : packs « rebus » { hint, items: [{ emoji, answer, alts?, level }] }.
const { loadPacks, shuffle } = require('../content');
const { scheduleTimer, clearTimer } = require('../timerUtil');
const { endMiniGame } = require('../hub');
const { fuzzyMatch } = require('../shared/fuzzy');

const clampInt = (v, min, max, def) => {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
};
const LEVELS = { facile: [1], moyen: [1, 2], difficile: [2, 3], expert: [3] };
const MAX_TRIES = 3;

function loadItems(packNames) {
  const out = [];
  const seen = new Set();
  for (const p of loadPacks('rebus')) {
    if (packNames && packNames.length && !packNames.includes(p.name)) continue;
    for (const it of (p.data.items || [])) {
      const emoji = String((it && it.emoji) || '').trim();
      const answer = String((it && it.answer) || '').trim();
      const key = `${emoji}|${answer.toLowerCase()}`;
      if (!emoji || !answer || seen.has(key)) continue;
      seen.add(key);
      const level = [1, 2, 3].includes(Number(it.level)) ? Number(it.level) : 2;
      const alts = (Array.isArray(it.alts) ? it.alts : []).map(a => String(a || '').trim()).filter(Boolean);
      out.push({ emoji, answer, alts, level, pack: p.name, hint: String(p.data.hint || '').trim(), icon: p.data.icon || '🧩' });
    }
  }
  return out;
}
// Indice : la première lettre de chaque mot, les autres lettres masquées.
function maskOf(answer) {
  return answer.split(/(\s+)/).map(w => /\s/.test(w) ? w : w.replace(/[\p{L}\p{N}]/gu, (ch, i) => (i === 0 ? ch : '_'))).join('');
}
const nameOf = (room, id) => { const p = room.players.get(id); return p ? p.name : '?'; };

function start(room, io, config = {}) {
  const all = loadItems(config.packNames);
  const allowed = LEVELS[config.difficulty];
  const filtered = allowed ? all.filter(q => allowed.includes(q.level)) : all;
  const items = shuffle(filtered.length ? filtered : all);
  const gs = room.gameState = {
    all: all.length >= 4 ? all : loadItems(),
    items,
    mode: config.mode === 'saisie' ? 'saisie' : 'choix',
    total: Math.min(items.length, clampInt(config.rounds, 3, 30, 10)),
    answerMs: clampInt(config.answerSeconds, 8, 60, config.mode === 'saisie' ? 30 : 20) * 1000,
    revealMs: clampInt(config.revealSeconds, 4, 30, 7) * 1000,
    playerIds: room.connectedPlayerIds(),
    totals: {},
    index: -1,
    phase: 'idle',
    current: null,
    timer: null,
    hintTimer: null,
  };
  gs.playerIds.forEach(id => { gs.totals[id] = { points: 0, good: 0, streak: 0, best: 0, fastest: null }; });
  if (!gs.total) return finish(room, io, 'Aucun rébus disponible.');
  next(room, io);
}

function decoysFor(it, all) {
  const same = shuffle(all.filter(x => x.pack === it.pack && x.answer.toLowerCase() !== it.answer.toLowerCase()));
  const other = shuffle(all.filter(x => x.pack !== it.pack));
  const out = [];
  for (const x of [...same, ...other]) {
    if (out.length >= 3) break;
    if (!out.some(o => o.toLowerCase() === x.answer.toLowerCase()) && x.answer.toLowerCase() !== it.answer.toLowerCase()) out.push(x.answer);
  }
  return out;
}

function next(room, io) {
  const gs = room.gameState;
  clearTimer(gs);
  clearTimeout(gs.hintTimer);
  gs.index++;
  if (gs.index >= gs.total) return finish(room, io);
  gs.phase = 'answer';
  const it = gs.items[gs.index];
  const choices = gs.mode === 'choix' ? shuffle([it.answer, ...decoysFor(it, gs.all)]) : null;
  const startAt = Date.now();
  gs.current = { ...it, choices, answers: {}, tries: {}, startAt, deadline: startAt + gs.answerMs, hintShown: false };
  room.activate(io, {
    type: 'rebus', phase: 'answer', mode: gs.mode, index: gs.index + 1, total: gs.total, emoji: it.emoji, hint: it.hint,
    packIcon: it.icon, level: it.level, choices, letters: it.answer.replace(/[^\p{L}\p{N}]/gu, '').length,
    deadline: gs.current.deadline, answerMs: gs.answerMs, received: 0, expected: room.connectedPlayerIds().length,
  });
  gs.playerIds.forEach(id => room.sendPrivate(io, id, { type: 'rebus', index: gs.index + 1, choice: null, found: false, tries: 0, last: null }));
  if (gs.mode === 'saisie') {
    gs.hintTimer = setTimeout(() => {
      if (gs.phase !== 'answer' || room.gameState !== gs) return;
      gs.current.hintShown = true;
      io.to(room.code).emit('game:update', { type: 'rebus', kind: 'hint', index: gs.index + 1, mask: maskOf(it.answer) });
    }, Math.round(gs.answerMs / 2));
  }
  scheduleTimer(gs, gs.answerMs, () => resolve(room, io));
}

function progress(room, io) {
  const gs = room.gameState;
  const c = gs.current;
  const received = Object.keys(c.answers).length, expected = room.connectedPlayerIds().length;
  io.to(room.code).emit('game:update', { type: 'rebus', kind: 'progress', received, expected });
  if (received >= expected) resolve(room, io);
}

function answer(room, io, id, payload) {
  const gs = room.gameState;
  const c = gs.current;
  if (gs.phase !== 'answer' || !gs.totals[id] || c.answers[id]) return;
  const now = Date.now();
  if (now > c.deadline + 250) return;
  const ms = Math.max(0, now - c.startAt);
  if (gs.mode === 'choix') {
    const idx = parseInt(payload.choice, 10);
    if (!(idx >= 0 && idx < c.choices.length)) return;
    c.answers[id] = { idx, ms, ok: c.choices[idx] === c.answer };
    room.sendPrivate(io, id, { type: 'rebus', index: gs.index + 1, choice: idx });
    return progress(room, io);
  }
  const text = String(payload.text || '').slice(0, 80).trim();
  if (!text) return;
  c.tries[id] = (c.tries[id] || 0) + 1;
  const ok = fuzzyMatch(text, [c.answer, ...c.alts]);
  if (ok || c.tries[id] >= MAX_TRIES) c.answers[id] = { text, ms, ok };
  room.sendPrivate(io, id, { type: 'rebus', index: gs.index + 1, found: ok, tries: c.tries[id], left: MAX_TRIES - c.tries[id], last: text, done: !!c.answers[id] });
  if (c.answers[id]) progress(room, io);
}

function resolve(room, io) {
  const gs = room.gameState;
  const c = gs.current;
  if (gs.phase !== 'answer') return;
  clearTimer(gs);
  clearTimeout(gs.hintTimer);
  gs.phase = 'reveal';
  const base = gs.mode === 'saisie' ? 150 : 100;
  const results = gs.playerIds.map(id => {
    const a = c.answers[id];
    const t = gs.totals[id];
    const ok = !!a && a.ok;
    let points = 0;
    if (ok) {
      points = base + Math.round(50 * Math.max(0, 1 - a.ms / gs.answerMs));
      t.good++; t.streak++; t.best = Math.max(t.best, t.streak);
      t.fastest = t.fastest === null ? a.ms : Math.min(t.fastest, a.ms);
      t.points += points;
      room.addScore(id, points);
    } else t.streak = 0;
    return { id, name: nameOf(room, id), answered: !!a, ok, ms: a ? a.ms : null, text: a && a.text ? a.text : null, choice: a && a.idx !== undefined ? a.idx : null, points, streak: t.streak };
  });
  const fastest = results.filter(r => r.ok).sort((a, b) => a.ms - b.ms)[0];
  const isLast = gs.index + 1 >= gs.total;
  room.activate(io, {
    type: 'rebus', phase: 'reveal', mode: gs.mode, index: gs.index + 1, total: gs.total, emoji: c.emoji, answer: c.answer, hint: c.hint, packIcon: c.icon,
    level: c.level, choices: c.choices ? c.choices.map(text => ({ text, correct: text === c.answer, voters: results.filter(r => r.choice !== null && c.choices[r.choice] === text).map(r => r.name) })) : null,
    results, fastest: fastest ? { name: fastest.name, ms: fastest.ms } : null, nGood: results.filter(r => r.ok).length, isLast, nextAt: Date.now() + gs.revealMs,
  });
  scheduleTimer(gs, gs.revealMs, () => next(room, io));
}

function finish(room, io, error) {
  const gs = room.gameState;
  clearTimer(gs);
  clearTimeout(gs.hintTimer);
  gs.phase = 'end';
  const ranking = Object.entries(gs.totals).map(([id, t]) => ({ id, name: nameOf(room, id), points: t.points, good: t.good, best: t.best, fastest: t.fastest }))
    .sort((a, b) => b.points - a.points || b.good - a.good);
  room.reveal(io, { type: 'rebus', phase: 'end', error: error || null, total: Math.min(gs.total, gs.index + 1), ranking, scores: room.leaderboard() });
}

function onPlayerAction(room, io, playerId, action, payload = {}) {
  const gs = room.gameState;
  if (!gs || gs.phase === 'end') return;
  if (action === 'answer') answer(room, io, playerId, payload);
}
function onHostAction(room, io, socket, action) {
  const gs = room.gameState;
  if (!gs) return;
  if (action === 'skipPhase') {
    if (gs.phase === 'answer') return resolve(room, io);
    if (gs.phase === 'reveal') return next(room, io);
  }
  if (action === 'finish') { clearTimer(gs); clearTimeout(gs.hintTimer); endMiniGame(room, io); }
}

module.exports = { start, onPlayerAction, onHostAction, loadItems, maskOf };
