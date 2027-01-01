// ⚖️ Plaidoirie — deux joueurs, une motion (« Il faut interdire les réunions le lundi »). L'un
// plaide POUR, l'autre CONTRE, chacun à son tour à voix haute, avec un PROCÉDÉ RHÉTORIQUE imposé à
// placer (anaphore, question rhétorique, prétérition…). Le public vote pour la plaidoirie la plus
// convaincante et dit si chaque procédé a bien été placé.
// Points : +50 par vote reçu ; +50 si la majorité juge le procédé réussi.
// Contenu : packs « plaidoirie » { motions: ["...", ...] }.
const { loadPacks, shuffle } = require('../content');
const { scheduleTimer, clearTimer } = require('../timerUtil');
const { endMiniGame } = require('../hub');

const DEVICES = [
  { name: 'Anaphore', def: 'Répéter le même mot ou groupe de mots en début de phrases.', ex: '« Je veux… Je veux… Je veux… »' },
  { name: 'Question rhétorique', def: 'Poser une question dont la réponse est évidente, pour frapper l\'auditoire.', ex: '« Qui peut sérieusement croire que… ? »' },
  { name: 'Métaphore', def: 'Une image, sans mot de comparaison (« comme »).', ex: '« Ce projet est un navire sans capitaine. »' },
  { name: 'Hyperbole', def: 'Exagérer volontairement pour marquer les esprits.', ex: '« On en parle depuis mille ans ! »' },
  { name: 'Gradation', def: 'Enchaîner des termes de plus en plus forts.', ex: '« C\'est une erreur, une faute, une catastrophe ! »' },
  { name: 'Antithèse', def: 'Opposer deux idées contraires dans une même phrase.', ex: '« Un petit geste, un grand effet. »' },
  { name: 'Prétérition', def: 'Dire qu\'on ne va pas parler de quelque chose… tout en en parlant.', ex: '« Je ne parlerai même pas du coût… »' },
  { name: 'Chiasme', def: 'Reprendre deux termes dans l\'ordre inverse (A-B / B-A).', ex: '« Il faut manger pour vivre, et non vivre pour manger. »' },
  { name: 'Rythme ternaire', def: 'Regrouper ses idées par trois.', ex: '« Simple, rapide, efficace. »' },
  { name: 'Concession', def: 'Accorder un point à l\'adversaire pour mieux le contredire.', ex: '« Certes…, mais… »' },
  { name: 'Argument d\'autorité', def: 'S\'appuyer sur un expert, une institution ou une figure reconnue.', ex: '« Comme le disait Einstein… »' },
  { name: 'Appel à l\'émotion', def: 'Toucher les sentiments de l\'auditoire (pathos).', ex: '« Pensez à vos enfants… »' },
  { name: 'Exemple concret', def: 'Illustrer par une anecdote ou un cas précis.', ex: '« Prenez ma voisine : hier encore… »' },
  { name: 'Accumulation', def: 'Énumérer beaucoup d\'éléments pour créer un effet de masse.', ex: '« Le bruit, la foule, la chaleur, les bouchons… »' },
];

const clampInt = (v, min, max, def) => {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
};
const nameOf = (room, id) => { const p = room.players.get(id); return p ? p.name : '?'; };

function loadMotions(packNames) {
  const out = [], seen = new Set();
  for (const p of loadPacks('plaidoirie')) {
    if (packNames && packNames.length && !packNames.includes(p.name)) continue;
    for (const m of (p.data.motions || [])) {
      const t = String(m || '').trim();
      if (!t || seen.has(t.toLowerCase())) continue;
      seen.add(t.toLowerCase());
      out.push({ text: t, icon: p.data.icon || '⚖️', pack: p.name });
    }
  }
  return out;
}

function start(room, io, config = {}) {
  const ids = shuffle(room.connectedPlayerIds());
  const motions = shuffle(loadMotions(config.packNames));
  const rounds = clampInt(config.rounds, 1, 10, Math.max(2, Math.ceil(ids.length / 2)));
  const gs = room.gameState = {
    motions, total: Math.min(motions.length, rounds),
    prepMs: clampInt(config.prepSeconds, 10, 90, 30) * 1000,
    pleadMs: clampInt(config.pleadSeconds, 20, 180, 60) * 1000,
    voteMs: clampInt(config.voteSeconds, 15, 90, 30) * 1000,
    revealMs: clampInt(config.revealSeconds, 5, 30, 12) * 1000,
    devices: config.devices !== false,
    order: ids, playerIds: ids, totals: {},
    devDeck: shuffle(DEVICES.slice()),
    index: -1, phase: 'idle', current: null, timer: null,
  };
  ids.forEach(id => { gs.totals[id] = { points: 0, votes: 0, devices: 0, pleas: 0 }; });
  if (ids.length < 3) return finish(room, io, 'Il faut au moins 3 joueurs (deux avocats et un public).');
  if (!gs.total) return finish(room, io, 'Aucune motion disponible.');
  next(room, io);
}

function drawDevice(gs) {
  if (!gs.devDeck.length) gs.devDeck = shuffle(DEVICES.slice());
  return gs.devDeck.shift();
}

function base(room) {
  const gs = room.gameState, c = gs.current;
  return {
    type: 'plaidoirie', index: gs.index + 1, total: gs.total, motion: c.motion.text, icon: c.motion.icon,
    sides: c.speakers.map((id, k) => ({ id, name: nameOf(room, id), side: k === 0 ? 'Pour' : 'Contre', device: gs.devices ? c.devices[k] : null })),
  };
}

function next(room, io) {
  const gs = room.gameState;
  clearTimer(gs);
  gs.index++;
  if (gs.index >= gs.total) return finish(room, io);
  const n = gs.order.length;
  const speakers = [gs.order[(2 * gs.index) % n], gs.order[(2 * gs.index + 1) % n]];
  if (speakers[0] === speakers[1]) speakers[1] = gs.order[(2 * gs.index + 2) % n];
  gs.current = { motion: gs.motions[gs.index], speakers, devices: [drawDevice(gs), drawDevice(gs)], votes: {}, deadline: Date.now() + gs.prepMs };
  gs.phase = 'prep';
  room.activate(io, { ...base(room), phase: 'prep', deadline: gs.current.deadline, prepMs: gs.prepMs });
  scheduleTimer(gs, gs.prepMs, () => plead(room, io, 0));
}

function plead(room, io, k) {
  const gs = room.gameState, c = gs.current;
  clearTimer(gs);
  gs.phase = 'plead' + k;
  c.deadline = Date.now() + gs.pleadMs;
  gs.totals[c.speakers[k]].pleas++;
  room.activate(io, { ...base(room), phase: 'plead', speaker: k, activeId: c.speakers[k], deadline: c.deadline, pleadMs: gs.pleadMs });
  scheduleTimer(gs, gs.pleadMs, () => (k === 0 ? plead(room, io, 1) : startVote(room, io)));
}

function voters(room) {
  const gs = room.gameState;
  return room.connectedPlayerIds().filter(id => gs.totals[id] && !gs.current.speakers.includes(id));
}

function startVote(room, io) {
  const gs = room.gameState, c = gs.current;
  clearTimer(gs);
  gs.phase = 'vote';
  c.deadline = Date.now() + gs.voteMs;
  room.activate(io, { ...base(room), phase: 'vote', deadline: c.deadline, voteMs: gs.voteMs, received: 0, expected: voters(room).length });
  scheduleTimer(gs, gs.voteMs, () => resolve(room, io));
}

function vote(room, io, id, payload) {
  const gs = room.gameState, c = gs.current;
  if (gs.phase !== 'vote' || !gs.totals[id] || c.speakers.includes(id) || c.votes[id]) return;
  const best = payload.best === 0 || payload.best === 1 ? payload.best : null;
  if (best === null) return;
  const dev = Array.isArray(payload.dev) ? [!!payload.dev[0], !!payload.dev[1]] : [false, false];
  c.votes[id] = { best, dev };
  room.sendPrivate(io, id, { type: 'plaidoirie', index: gs.index + 1, voted: true });
  const received = Object.keys(c.votes).length, expected = voters(room).length;
  io.to(room.code).emit('game:update', { type: 'plaidoirie', kind: 'progress', received, expected });
  if (received >= expected) resolve(room, io);
}

function resolve(room, io) {
  const gs = room.gameState, c = gs.current;
  if (gs.phase !== 'vote') return;
  clearTimer(gs);
  gs.phase = 'reveal';
  const vs = Object.values(c.votes);
  const res = c.speakers.map((id, k) => {
    const votes = vs.filter(v => v.best === k).length;
    const yes = vs.filter(v => v.dev[k]).length;
    const devOk = gs.devices && vs.length > 0 && yes * 2 > vs.length;
    const points = votes * 50 + (devOk ? 50 : 0);
    const t = gs.totals[id];
    t.points += points; t.votes += votes; if (devOk) t.devices++;
    if (points) room.addScore(id, points);
    return { id, name: nameOf(room, id), side: k === 0 ? 'Pour' : 'Contre', votes, devYes: yes, devOk, points, device: gs.devices ? c.devices[k] : null };
  });
  const winner = res[0].votes === res[1].votes ? null : (res[0].votes > res[1].votes ? 0 : 1);
  room.activate(io, { ...base(room), phase: 'reveal', results: res, winner, voters: vs.length, isLast: gs.index + 1 >= gs.total, nextAt: Date.now() + gs.revealMs });
  scheduleTimer(gs, gs.revealMs, () => next(room, io));
}

function finish(room, io, error) {
  const gs = room.gameState;
  clearTimer(gs);
  gs.phase = 'end';
  const ranking = Object.entries(gs.totals).map(([id, t]) => ({ id, name: nameOf(room, id), ...t })).sort((a, b) => b.points - a.points || b.votes - a.votes);
  room.reveal(io, { type: 'plaidoirie', phase: 'end', error: error || null, total: Math.min(gs.total, gs.index + 1), ranking, scores: room.leaderboard() });
}

function onPlayerAction(room, io, playerId, action, payload = {}) {
  const gs = room.gameState;
  if (!gs || gs.phase === 'end') return;
  const c = gs.current;
  if (action === 'done') {
    if (gs.phase === 'plead0' && playerId === c.speakers[0]) return plead(room, io, 1);
    if (gs.phase === 'plead1' && playerId === c.speakers[1]) return startVote(room, io);
    if (gs.phase === 'prep' && c.speakers.includes(playerId)) {
      c.ready = c.ready || new Set(); c.ready.add(playerId);
      if (c.ready.size >= 2) return plead(room, io, 0);
    }
  }
  if (action === 'vote') vote(room, io, playerId, payload);
}
function onHostAction(room, io, socket, action) {
  const gs = room.gameState;
  if (!gs) return;
  if (action === 'skipPhase') {
    if (gs.phase === 'prep') return plead(room, io, 0);
    if (gs.phase === 'plead0') return plead(room, io, 1);
    if (gs.phase === 'plead1') return startVote(room, io);
    if (gs.phase === 'vote') return resolve(room, io);
    if (gs.phase === 'reveal') return next(room, io);
  }
  if (action === 'finish') { clearTimer(gs); endMiniGame(room, io); }
}

module.exports = { start, onPlayerAction, onHostAction, loadMotions, DEVICES };
