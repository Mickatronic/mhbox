// 🔀 Anagrammes Express — les lettres d'un mot sont mélangées (avec le thème en indice) : le premier
// qui tape le bon mot marque le plus. Points selon l'ordre d'arrivée : 150, 120, 90, puis 60 pour
// tous les suivants. Une lettre de plus se dévoile à sa place à chaque quart du temps. Essais
// illimités (10 au plus), pas de pénalité. Contenu : packs « anagram » { words: [...] }.
// Niveau selon la longueur : 4-6 lettres facile, 7-8 moyen, 9 et plus difficile.
const { loadPacks, shuffle } = require('../content');
const { scheduleTimer, clearTimer } = require('../timerUtil');
const { endMiniGame } = require('../hub');

const clampInt = (v, min, max, def) => {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
};
const LEVELS = { facile: [1], moyen: [1, 2], difficile: [2, 3], expert: [3] };
const MAX_TRIES = 10;
const letters = (w) => String(w || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/œ/gi, 'OE').replace(/æ/gi, 'AE').toUpperCase().replace(/[^A-Z]/g, '');
const sorted = (w) => letters(w).split('').sort().join('');
const levelOf = (n) => (n <= 6 ? 1 : n <= 8 ? 2 : 3);
const nameOf = (room, id) => { const p = room.players.get(id); return p ? p.name : '?'; };

function loadWords(packNames) {
  const out = [];
  const seen = new Set();
  for (const p of loadPacks('anagram')) {
    const use = !packNames || !packNames.length || packNames.includes(p.name);
    for (const w of (p.data.words || [])) {
      const word = String(w || '').trim();
      const L = letters(word);
      if (L.length < 4 || L.length > 14 || seen.has(L)) continue;
      seen.add(L);
      out.push({ word, letters: L, level: levelOf(L.length), theme: p.name, icon: p.data.icon || '🔀', use });
    }
  }
  return out;
}
// Mélange garanti différent du mot (et de tout autre mot valide de mêmes lettres).
function scramble(L, valid) {
  if (new Set(L).size === 1) return L;
  for (let k = 0; k < 30; k++) {
    const s = shuffle(L.split('')).join('');
    if (!valid.has(s)) return s;
  }
  return L.split('').reverse().join('');
}

function start(room, io, config = {}) {
  const all = loadWords(config.packNames);
  const pool = all.filter(w => w.use);
  const allowed = LEVELS[config.difficulty];
  const filtered = allowed ? pool.filter(w => allowed.includes(w.level)) : pool;
  const words = shuffle(filtered.length ? filtered : pool.length ? pool : all);
  const bySorted = new Map();
  all.forEach(w => { const k = sorted(w.letters); if (!bySorted.has(k)) bySorted.set(k, new Set()); bySorted.get(k).add(w.letters); });
  const gs = room.gameState = {
    words, bySorted,
    total: Math.min(words.length, clampInt(config.rounds, 3, 30, 10)),
    answerMs: clampInt(config.answerSeconds, 10, 90, 40) * 1000,
    revealMs: clampInt(config.revealSeconds, 4, 30, 6) * 1000,
    playerIds: room.connectedPlayerIds(),
    totals: {},
    index: -1,
    phase: 'idle',
    current: null,
    timer: null,
    hintTimers: [],
  };
  gs.playerIds.forEach(id => { gs.totals[id] = { points: 0, found: 0, firsts: 0, fastest: null }; });
  if (!gs.total) return finish(room, io, 'Aucun mot disponible.');
  next(room, io);
}
const clearHints = (gs) => { gs.hintTimers.forEach(clearTimeout); gs.hintTimers = []; };
const maskOf = (L, n) => L.split('').map((ch, i) => (i < n ? ch : '_')).join('');

function next(room, io) {
  const gs = room.gameState;
  clearTimer(gs);
  clearHints(gs);
  gs.index++;
  if (gs.index >= gs.total) return finish(room, io);
  gs.phase = 'answer';
  const w = gs.words[gs.index];
  const valid = gs.bySorted.get(sorted(w.letters)) || new Set([w.letters]);
  const startAt = Date.now();
  gs.current = { ...w, valid, mixed: scramble(w.letters, valid), found: [], tries: {}, startAt, deadline: startAt + gs.answerMs, shown: 0 };
  room.activate(io, {
    type: 'anagram', phase: 'answer', index: gs.index + 1, total: gs.total, mixed: gs.current.mixed, theme: w.theme, icon: w.icon, level: w.level,
    deadline: gs.current.deadline, answerMs: gs.answerMs, found: [], expected: room.connectedPlayerIds().length,
  });
  gs.playerIds.forEach(id => room.sendPrivate(io, id, { type: 'anagram', index: gs.index + 1, found: false, tries: 0, last: null }));
  // Indices : une lettre de plus à chaque quart du temps (jamais plus de la moitié du mot).
  const maxShown = Math.floor(w.letters.length / 2);
  [1, 2, 3].forEach(k => {
    gs.hintTimers.push(setTimeout(() => {
      if (gs.phase !== 'answer' || room.gameState !== gs || gs.current.shown >= maxShown) return;
      gs.current.shown++;
      io.to(room.code).emit('game:update', { type: 'anagram', kind: 'hint', index: gs.index + 1, mask: maskOf(w.letters, gs.current.shown) });
    }, Math.round((gs.answerMs * k) / 4)));
  });
  scheduleTimer(gs, gs.answerMs, () => resolve(room, io));
}

function answer(room, io, id, text) {
  const gs = room.gameState;
  const c = gs.current;
  if (gs.phase !== 'answer' || !gs.totals[id] || c.found.some(f => f.id === id)) return;
  const now = Date.now();
  if (now > c.deadline + 250) return;
  c.tries[id] = (c.tries[id] || 0) + 1;
  if (c.tries[id] > MAX_TRIES) return;
  const L = letters(text);
  const ok = c.valid.has(L);
  if (ok) {
    const rank = c.found.length;
    const points = [150, 120, 90][rank] || 60;
    const ms = now - c.startAt;
    c.found.push({ id, name: nameOf(room, id), ms, points });
    const t = gs.totals[id];
    t.points += points; t.found++; if (!rank) t.firsts++;
    t.fastest = t.fastest === null ? ms : Math.min(t.fastest, ms);
    room.addScore(id, points);
  }
  room.sendPrivate(io, id, { type: 'anagram', index: gs.index + 1, found: ok, tries: c.tries[id], last: String(text || '').slice(0, 30), rank: ok ? c.found.length : null, left: MAX_TRIES - c.tries[id] });
  if (ok) {
    io.to(room.code).emit('game:update', { type: 'anagram', kind: 'found', found: c.found.map(f => ({ name: f.name, points: f.points })), expected: room.connectedPlayerIds().length });
    if (room.connectedPlayerIds().every(x => !gs.totals[x] || c.found.some(f => f.id === x))) resolve(room, io);
  }
}

function resolve(room, io) {
  const gs = room.gameState;
  const c = gs.current;
  if (gs.phase !== 'answer') return;
  clearTimer(gs);
  clearHints(gs);
  gs.phase = 'reveal';
  room.activate(io, {
    type: 'anagram', phase: 'reveal', index: gs.index + 1, total: gs.total, mixed: c.mixed, word: c.word, letters: c.letters, theme: c.theme, icon: c.icon, level: c.level,
    found: c.found.map(f => ({ id: f.id, name: f.name, ms: f.ms, points: f.points })), isLast: gs.index + 1 >= gs.total, nextAt: Date.now() + gs.revealMs,
  });
  scheduleTimer(gs, gs.revealMs, () => next(room, io));
}

function finish(room, io, error) {
  const gs = room.gameState;
  clearTimer(gs);
  clearHints(gs);
  gs.phase = 'end';
  const ranking = Object.entries(gs.totals).map(([id, t]) => ({ id, name: nameOf(room, id), points: t.points, found: t.found, firsts: t.firsts, fastest: t.fastest }))
    .sort((a, b) => b.points - a.points || b.firsts - a.firsts);
  room.reveal(io, { type: 'anagram', phase: 'end', error: error || null, total: Math.min(gs.total, gs.index + 1), ranking, scores: room.leaderboard() });
}

function onPlayerAction(room, io, playerId, action, payload = {}) {
  const gs = room.gameState;
  if (!gs || gs.phase === 'end') return;
  if (action === 'answer') answer(room, io, playerId, payload.text);
}
function onHostAction(room, io, socket, action) {
  const gs = room.gameState;
  if (!gs) return;
  if (action === 'skipPhase') {
    if (gs.phase === 'answer') return resolve(room, io);
    if (gs.phase === 'reveal') return next(room, io);
  }
  if (action === 'finish') { clearTimer(gs); clearHints(gs); endMiniGame(room, io); }
}

module.exports = { start, onPlayerAction, onHostAction, loadWords, letters };
