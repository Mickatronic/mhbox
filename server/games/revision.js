// 🎓 Révisions Flash — un jeu pour mémoriser des fiches (théories économiques, management, SI,
// rhétorique, manipulation…). Chaque question interroge une fiche sous un angle tiré au sort :
// l'idée → la notion, la notion → l'auteur, l'exemple → le procédé, la notion → l'idée.
// La révélation affiche la fiche complète. Une fiche ratée par au moins la moitié des joueurs
// revient quelques questions plus tard sous un autre angle (« 🔁 Rappel ») : c'est la répétition
// qui fait mémoriser. Bonne réponse : 100 pts + jusqu'à 50 pts de rapidité. Pas de pénalité.
// Contenu : packs « revision » { cards: [{ concept, idea, author?, year?, example?, level 1-3 }] }.
const { loadPacks, shuffle } = require('../content');
const { scheduleTimer, clearTimer } = require('../timerUtil');
const { endMiniGame } = require('../hub');

const clampInt = (v, min, max, def) => {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
};
const LEVELS = { facile: [1], moyen: [1, 2], difficile: [2, 3], expert: [3] };
const MODES = ['idea', 'author', 'example', 'concept'];
const normAuthor = (a) => String(a || '').replace(/\s+et al\.?$/i, '').trim().toLowerCase();

function loadCards(packNames) {
  const out = [];
  const seen = new Set();
  for (const p of loadPacks('revision')) {
    if (packNames && packNames.length && !packNames.includes(p.name)) continue;
    for (const c of (p.data.cards || [])) {
      const concept = String((c && c.concept) || '').trim();
      const idea = String((c && c.idea) || '').trim();
      if (!concept || !idea || seen.has(concept.toLowerCase())) continue;
      seen.add(concept.toLowerCase());
      const level = [1, 2, 3].includes(Number(c.level)) ? Number(c.level) : 2;
      out.push({
        concept, idea, level, pack: p.name, icon: p.data.icon || '🎓',
        author: String(c.author || '').trim(), year: String(c.year || '').trim(), example: String(c.example || '').trim(),
      });
    }
  }
  return out;
}

// Trois leurres pris d'abord dans le même paquet, puis dans tout le reste.
function pickDecoys(card, pool, key, n = 3) {
  const right = key === 'author' ? normAuthor(card.author) : String(card[key]).toLowerCase();
  const clash = (v) => {
    const x = key === 'author' ? normAuthor(v) : String(v).toLowerCase();
    return !x || x === right || (key === 'author' && (x.includes(right) || right.includes(x)));
  };
  const out = [];
  const taken = new Set();
  for (const group of [shuffle(pool.filter(c => c.pack === card.pack)), shuffle(pool.filter(c => c.pack !== card.pack))]) {
    for (const c of group) {
      if (out.length >= n) break;
      const v = c[key];
      const k = key === 'author' ? normAuthor(v) : String(v || '').toLowerCase();
      if (!v || clash(v) || taken.has(k)) continue;
      taken.add(k);
      out.push(v);
    }
  }
  return out.length >= n ? out : null;
}

const PROMPTS = {
  idea: 'Quelle notion correspond à cette idée ?',
  author: 'Qui est à l\'origine de…',
  example: 'Quelle notion illustre cet exemple ?',
  concept: 'Que dit…',
};

// Construit la question d'une fiche selon un angle possible (en évitant l'angle déjà vu).
function buildQuestion(card, pool, wanted, avoid) {
  const possible = MODES.filter(m => (m !== 'author' || card.author) && (m !== 'example' || card.example) && m !== avoid);
  const order = wanted && wanted !== 'mix' ? [wanted, ...shuffle(possible.filter(m => m !== wanted))] : shuffle(possible);
  for (const mode of order) {
    if (!possible.includes(mode)) continue;
    const key = mode === 'author' ? 'author' : mode === 'concept' ? 'idea' : 'concept';
    const decoys = pickDecoys(card, pool, key);
    if (!decoys) continue;
    const answer = card[key];
    const prompt = mode === 'idea' ? card.idea : mode === 'example' ? card.example : card.concept;
    return { mode, ask: PROMPTS[mode], prompt, answer, choices: shuffle([answer, ...decoys]) };
  }
  return null;
}

const nameOf = (room, id) => { const p = room.players.get(id); return p ? p.name : '?'; };
const ficheOf = (c) => ({ concept: c.concept, idea: c.idea, author: c.author, year: c.year, example: c.example, pack: c.pack, icon: c.icon, level: c.level });

function start(room, io, config = {}) {
  const pool = loadCards(config.packNames);
  const allowed = LEVELS[config.difficulty];
  const filtered = allowed ? pool.filter(c => allowed.includes(c.level)) : pool;
  const cards = shuffle(filtered.length ? filtered : pool);
  const gs = room.gameState = {
    pool: pool.length >= 4 ? pool : loadCards(),
    queue: cards,
    mode: ['idea', 'author', 'example', 'concept'].includes(config.mode) ? config.mode : 'mix',
    retry: config.retry !== false,
    total: Math.min(cards.length + Math.floor(cards.length / 3), clampInt(config.rounds, 5, 40, 12)),
    answerMs: clampInt(config.answerSeconds, 8, 60, 20) * 1000,
    revealMs: clampInt(config.revealSeconds, 5, 40, 12) * 1000,
    playerIds: room.connectedPlayerIds(),
    totals: {},
    missed: {}, // concept -> Set(ids)
    retried: new Set(),
    index: -1,
    phase: 'idle',
    current: null,
    timer: null,
  };
  gs.playerIds.forEach(id => { gs.totals[id] = { points: 0, good: 0, streak: 0, best: 0, missed: [] }; });
  if (!cards.length) return finish(room, io, 'Aucune fiche disponible.');
  next(room, io);
}

function next(room, io) {
  const gs = room.gameState;
  clearTimer(gs);
  gs.index++;
  let q = null, item = null;
  while (gs.index < gs.total && gs.queue.length && !q) {
    item = gs.queue.shift();
    const card = item.card || item;
    q = buildQuestion(card, gs.pool, gs.mode, item.avoid);
    if (q) { q.card = card; q.recall = !!item.card; }
  }
  if (!q) return finish(room, io);
  gs.phase = 'answer';
  const startAt = Date.now();
  gs.current = { ...q, answers: {}, startAt, deadline: startAt + gs.answerMs };
  room.activate(io, {
    type: 'revision', phase: 'answer', index: gs.index + 1, total: gs.total, mode: q.mode, ask: q.ask, prompt: q.prompt,
    choices: q.choices, level: q.card.level, pack: q.card.pack, icon: q.card.icon, recall: q.recall,
    deadline: gs.current.deadline, answerMs: gs.answerMs, received: 0, expected: room.connectedPlayerIds().length,
  });
  gs.playerIds.forEach(id => room.sendPrivate(io, id, { type: 'revision', index: gs.index + 1, choice: null }));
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
  room.sendPrivate(io, id, { type: 'revision', index: gs.index + 1, choice: idx });
  const received = Object.keys(c.answers).length, expected = room.connectedPlayerIds().length;
  io.to(room.code).emit('game:update', { type: 'revision', kind: 'progress', received, expected });
  if (received >= expected) resolve(room, io);
}

function resolve(room, io) {
  const gs = room.gameState;
  const c = gs.current;
  if (gs.phase !== 'answer') return;
  clearTimer(gs);
  gs.phase = 'reveal';
  const good = c.choices.indexOf(c.answer);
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
    } else {
      t.streak = 0;
      if (!t.missed.includes(c.card.concept)) t.missed.push(c.card.concept);
    }
    return { id, name: nameOf(room, id), answered: !!a, choice: a ? a.idx : null, ok, ms: a ? a.ms : null, points, streak: t.streak };
  });
  const nGood = results.filter(r => r.ok).length;
  // Fiche ratée par au moins la moitié des joueurs : elle revient 3 questions plus tard, sous un autre angle.
  let willReturn = false;
  if (gs.retry && !c.recall && !gs.retried.has(c.card.concept) && nGood * 2 <= results.length && gs.index + 1 < gs.total - 1) {
    gs.retried.add(c.card.concept);
    gs.queue.splice(Math.min(2, gs.queue.length), 0, { card: c.card, avoid: c.mode });
    willReturn = true;
  }
  const fastest = results.filter(r => r.ok).sort((a, b) => a.ms - b.ms)[0];
  const isLast = gs.index + 1 >= gs.total || !gs.queue.length;
  room.activate(io, {
    type: 'revision', phase: 'reveal', index: gs.index + 1, total: gs.total, mode: c.mode, ask: c.ask, prompt: c.prompt,
    choices: c.choices.map((text, i) => ({ text, correct: i === good, voters: results.filter(r => r.choice === i).map(r => r.name) })),
    good, results, fiche: ficheOf(c.card), recall: c.recall, willReturn,
    fastest: fastest ? { name: fastest.name, ms: fastest.ms } : null, nGood, isLast, nextAt: Date.now() + gs.revealMs,
  });
  scheduleTimer(gs, gs.revealMs, () => next(room, io));
}

function finish(room, io, error) {
  const gs = room.gameState;
  clearTimer(gs);
  gs.phase = 'end';
  const asked = Math.max(0, Math.min(gs.index, gs.total));
  const ranking = Object.entries(gs.totals).map(([id, t]) => ({ id, name: nameOf(room, id), points: t.points, good: t.good, best: t.best, missed: t.missed }))
    .sort((a, b) => b.points - a.points || b.good - a.good);
  // Les fiches à revoir : celles que le plus de joueurs ont ratées.
  const count = {};
  ranking.forEach(r => r.missed.forEach(m => { count[m] = (count[m] || 0) + 1; }));
  const byConcept = new Map(gs.pool.map(c => [c.concept, c]));
  const review = Object.entries(count).sort((a, b) => b[1] - a[1]).slice(0, 8)
    .map(([concept, n]) => { const c = byConcept.get(concept); return { concept, n, author: c ? c.author : '', idea: c ? c.idea : '' }; });
  room.reveal(io, { type: 'revision', phase: 'end', error: error || null, total: asked, ranking, review, scores: room.leaderboard() });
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

module.exports = { start, onPlayerAction, onHostAction, loadCards, buildQuestion };
