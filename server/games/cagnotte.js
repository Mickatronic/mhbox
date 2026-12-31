// 💰 La Cagnotte : quiz à élimination.
// Chaque manche est chronométrée : les joueurs encore en lice répondent chacun leur tour à une
// question à choix. Chaque bonne réponse fait grimper la chaîne de gains ; une erreur la remet à
// zéro. Avant de répondre, le joueur dont c'est le tour peut « mettre à l'abri » la chaîne dans la
// cagnotte de la manche. À la fin du chrono, ce qui n'est pas à l'abri est perdu, puis tout le
// monde vote pour écarter un joueur. Quand il n'en reste que deux, duel final : le vainqueur
// remporte toute la cagnotte de la soirée.
// Questions : celles des paquets Quiz Duel (QCM à une bonne réponse et vrai/faux).
const { loadPacks, shuffle } = require('../content');
const { endMiniGame } = require('../hub');
const { clearTimer, scheduleTimer } = require('../timerUtil');
const scoring = require('../shared/scoring');
const { arrangeChoices, themeIcon } = require('./quizduel');

const LADDER = [20, 50, 100, 200, 300, 450, 600, 800, 1000];
const FEEDBACK_MS = 1600;

function clampInt(v, min, max, def) {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
}

// Questions jouables : QCM à une seule bonne réponse et vrai/faux, ramenés à { q, choices, correct }.
function loadQuestions(packNames, level) {
  const packs = loadPacks('quizduel');
  const filtered = packNames && packNames.length ? packs.filter(p => packNames.includes(p.name)) : packs;
  const out = [];
  (filtered.length ? filtered : packs).forEach(pack => {
    const icon = themeIcon(pack);
    (pack.data.questions || []).forEach(raw => {
      let q;
      try { q = scoring.normalizeQuestion(raw); } catch { return; }
      const hard = q.niveau === 'difficile';
      if (q.type === 'qcm' && q.correct.length === 1) {
        out.push({ q: q.q, choices: q.choices, correct: q.correct[0], explication: q.explication || '', hard, theme: pack.name, icon });
      } else if (q.type === 'vrai_faux') {
        out.push({ q: q.q, choices: ['Vrai', 'Faux'], correct: q.correct ? 0 : 1, explication: q.explication || '', hard, theme: pack.name, icon });
      }
    });
  });
  const fits = level === 'mixte' ? () => true : (q) => q.hard === (level === 'difficile');
  const pool = out.filter(fits);
  return shuffle(pool.length >= 30 ? pool : out);
}

function name(room, id) { return room.players.get(id)?.name || '?'; }
function isConnected(room, id) { return !!room.players.get(id)?.connected; }

function nextQuestion(gs) {
  if (!gs.deck.length) gs.deck = shuffle(gs.allQuestions);
  const q = gs.deck.pop();
  // Ordre des réponses d'un QCM : mélangé à chaque tirage (trié si les réponses sont des nombres).
  if (q.choices.length > 2) {
    const a = arrangeChoices({ type: 'qcm', choices: q.choices, correct: [q.correct] });
    return { ...q, choices: a.choices, correct: a.correct[0] };
  }
  return q;
}

function start(room, io, config = {}) {
  const level = ['facile', 'mixte', 'difficile'].includes(config.level) ? config.level : 'mixte';
  const allQuestions = loadQuestions(config.packNames, level);
  const gs = {
    phase: 'intro', level,
    roundSeconds: clampInt(config.roundSeconds, 30, 300, 120),
    answerSeconds: clampInt(config.answerSeconds, 5, 60, 15),
    voteSeconds: clampInt(config.voteSeconds, 10, 120, 30),
    finalQuestions: clampInt(config.finalQuestions, 1, 10, 5),
    revealSeconds: clampInt(config.revealSeconds, 3, 60, 8),
    allQuestions, deck: [...allQuestions],
    alive: shuffle(room.connectedPlayerIds()),
    eliminated: [], // [{ id, name, round }]
    round: 0, pot: 0, timer: null,
    lastRoundBest: null,
  };
  room.gameState = gs;
  if (gs.alive.length <= 2) startFinal(room, io);
  else startRound(room, io);
}

// ---------------------------------------------------------------- manche chronométrée
function startRound(room, io) {
  const gs = room.gameState;
  gs.round++;
  gs.phase = 'chain';
  gs.step = 0;             // nombre de bonnes réponses enchaînées (0 = rien à mettre à l'abri)
  gs.banked = 0;           // cagnotte de la manche
  gs.stats = {};
  gs.alive.forEach(id => { gs.stats[id] = { correct: 0, wrong: 0, banked: 0 }; });
  // Le meilleur de la manche précédente commence ; sinon, au hasard.
  const first = gs.lastRoundBest && gs.alive.includes(gs.lastRoundBest) ? gs.lastRoundBest : gs.alive[0];
  gs.turnIndex = gs.alive.indexOf(first);
  // Chaque manche dure un peu moins que la précédente (10 s de moins, 45 s minimum).
  const seconds = Math.max(45, gs.roundSeconds - (gs.round - 1) * 10);
  gs.roundEndsAt = Date.now() + seconds * 1000;
  gs.roundSecondsNow = seconds;
  askTurn(room, io);
}

function activeId(gs) { return gs.alive[gs.turnIndex % gs.alive.length]; }

function chainPayload(room, gs, extra = {}) {
  const q = gs.question;
  return {
    type: 'cagnotte', phase: 'chain', round: gs.round,
    ladder: LADDER, step: gs.step, banked: gs.banked, pot: gs.pot, max: LADDER[LADDER.length - 1],
    roundEndsAt: gs.roundEndsAt, roundSeconds: gs.roundSecondsNow,
    activeId: gs.current, activeName: name(room, gs.current),
    alive: gs.alive.map(id => ({ id, name: name(room, id) })),
    eliminated: gs.eliminated,
    question: q.q, choices: q.choices, hard: q.hard, theme: q.theme, icon: q.icon,
    turnDeadline: gs.turnDeadline,
    ...extra,
  };
}

// Un seul minuteur : il se déclenche à la fin du temps de réponse ou à la fin de la manche.
function scheduleChainTimer(room, io, untilTurn) {
  const gs = room.gameState;
  const now = Date.now();
  const delay = Math.max(0, Math.min(untilTurn, gs.roundEndsAt) - now);
  scheduleTimer(gs, delay, () => {
    if (Date.now() >= gs.roundEndsAt - 20) endRound(room, io);
    else if (gs.awaiting) answer(room, io, gs.current, null); // temps écoulé = mauvaise réponse
    else askTurn(room, io);
  });
}

function askTurn(room, io) {
  const gs = room.gameState;
  if (Date.now() >= gs.roundEndsAt - 20) return endRound(room, io);
  // On saute les joueurs déconnectés (ils restent en lice, et peuvent revenir).
  let tries = 0;
  while (!isConnected(room, activeId(gs)) && tries++ < gs.alive.length) gs.turnIndex++;
  gs.current = activeId(gs);
  gs.question = nextQuestion(gs);
  gs.awaiting = true;
  gs.turnDeadline = Math.min(Date.now() + gs.answerSeconds * 1000, gs.roundEndsAt);
  room.activate(io, chainPayload(room, gs));
  scheduleChainTimer(room, io, gs.turnDeadline);
}

function bank(room, io, playerId) {
  const gs = room.gameState;
  if (gs.phase !== 'chain' || !gs.awaiting || playerId !== gs.current || gs.step === 0) return;
  const max = LADDER[LADDER.length - 1];
  const amount = Math.min(LADDER[gs.step - 1], max - gs.banked);
  gs.banked += amount;
  gs.stats[playerId].banked += amount;
  room.addScore(playerId, amount);
  gs.step = 0;
  if (gs.banked >= max) return endRound(room, io, { full: true });
  room.activate(io, chainPayload(room, gs, { bankedNow: { id: playerId, name: name(room, playerId), amount } }));
}

function answer(room, io, playerId, choice) {
  const gs = room.gameState;
  if (gs.phase !== 'chain' || !gs.awaiting || playerId !== gs.current) return;
  gs.awaiting = false;
  const q = gs.question;
  const ok = Number.isInteger(choice) && choice === q.correct;
  const st = gs.stats[playerId];
  const max = LADDER[LADDER.length - 1];
  if (ok) {
    st.correct++;
    gs.step++;
    // Sommet de la chaîne atteint : mis à l'abri automatiquement.
    if (gs.step >= LADDER.length) {
      const amount = Math.min(LADDER[LADDER.length - 1], max - gs.banked);
      gs.banked += amount; st.banked += amount; room.addScore(playerId, amount); gs.step = 0;
    }
  } else {
    st.wrong++;
    gs.step = 0;
  }
  gs.turnIndex++;
  room.activate(io, chainPayload(room, gs, {
    feedback: { id: playerId, name: name(room, playerId), choice: Number.isInteger(choice) ? choice : null, correct: q.correct, ok, timeout: choice === null },
    turnDeadline: null,
  }));
  if (gs.banked >= max) { clearTimer(gs); return setTimeout(() => room.gameState === gs && gs.phase === 'chain' && endRound(room, io, { full: true }), FEEDBACK_MS); }
  scheduleChainTimer(room, io, Date.now() + FEEDBACK_MS);
}

function strongestOf(gs, ids) {
  return [...ids].sort((a, b) => (gs.stats[b].correct - gs.stats[a].correct) || (gs.stats[a].wrong - gs.stats[b].wrong) || (gs.stats[b].banked - gs.stats[a].banked))[0];
}
function weakestOf(gs, ids) {
  return [...ids].sort((a, b) => (gs.stats[a].correct - gs.stats[b].correct) || (gs.stats[b].wrong - gs.stats[a].wrong) || (gs.stats[a].banked - gs.stats[b].banked))[0];
}

function roundStats(room, gs) {
  return gs.alive.map(id => ({ id, name: name(room, id), ...gs.stats[id] }));
}

function endRound(room, io, { full = false } = {}) {
  const gs = room.gameState;
  if (gs.phase !== 'chain') return;
  clearTimer(gs);
  gs.phase = 'roundEnd';
  gs.awaiting = false;
  const lost = gs.step > 0 ? LADDER[gs.step - 1] : 0;
  gs.step = 0;
  gs.pot += gs.banked;
  gs.lastRoundBest = strongestOf(gs, gs.alive);
  const stats = roundStats(room, gs);
  const nextAt = Date.now() + gs.revealSeconds * 1000;
  room.activate(io, {
    type: 'cagnotte', phase: 'roundEnd', round: gs.round, full, lost,
    banked: gs.banked, pot: gs.pot, ladder: LADDER, stats,
    strongest: { id: gs.lastRoundBest, name: name(room, gs.lastRoundBest) },
    weakest: (() => { const w = weakestOf(gs, gs.alive); return { id: w, name: name(room, w) }; })(),
    alive: gs.alive.map(id => ({ id, name: name(room, id) })), eliminated: gs.eliminated, nextAt,
  });
  scheduleTimer(gs, gs.revealSeconds * 1000, () => startVote(room, io));
}

// ---------------------------------------------------------------- vote d'élimination
function startVote(room, io) {
  const gs = room.gameState;
  clearTimer(gs);
  gs.phase = 'vote';
  gs.votes = {};
  gs.voteDeadline = Date.now() + gs.voteSeconds * 1000;
  room.activate(io, {
    type: 'cagnotte', phase: 'vote', round: gs.round, pot: gs.pot,
    candidates: gs.alive.map(id => ({ id, name: name(room, id) })),
    stats: roundStats(room, gs), deadline: gs.voteDeadline, received: 0,
    expected: gs.alive.filter(id => isConnected(room, id)).length,
  });
  scheduleTimer(gs, gs.voteSeconds * 1000, () => resolveVote(room, io));
}

function vote(room, io, playerId, target) {
  const gs = room.gameState;
  if (gs.phase !== 'vote' || !gs.alive.includes(playerId) || !gs.alive.includes(target) || target === playerId) return;
  if (gs.votes[playerId] !== undefined) return;
  gs.votes[playerId] = target;
  const expected = gs.alive.filter(id => isConnected(room, id)).length;
  const received = Object.keys(gs.votes).length;
  io.to(room.code).emit('game:update', { type: 'cagnotte', kind: 'voteProgress', received, expected, voterId: playerId });
  if (received >= expected) resolveVote(room, io);
}

function resolveVote(room, io) {
  const gs = room.gameState;
  if (gs.phase !== 'vote') return;
  clearTimer(gs);
  const tally = {};
  gs.alive.forEach(id => { tally[id] = 0; });
  Object.values(gs.votes).forEach(t => { if (tally[t] !== undefined) tally[t]++; });
  const max = Math.max(...Object.values(tally));
  const tied = gs.alive.filter(id => tally[id] === max);
  // Égalité (ou personne n'a voté) : on écarte le moins bon de la manche parmi les ex aequo.
  const out = tied.length === 1 ? tied[0] : weakestOf(gs, tied);
  gs.alive = gs.alive.filter(id => id !== out);
  gs.eliminated.push({ id: out, name: name(room, out), round: gs.round });
  gs.phase = 'eliminated';
  const nextAt = Date.now() + gs.revealSeconds * 1000;
  room.activate(io, {
    type: 'cagnotte', phase: 'eliminated', round: gs.round, pot: gs.pot,
    out: { id: out, name: name(room, out) }, tie: tied.length > 1, votes: tally[out] || 0,
    ballots: Object.entries(gs.votes).map(([from, to]) => ({ from: name(room, from), to: name(room, to) })),
    tally: gs.alive.concat(out).map(id => ({ id, name: name(room, id), votes: tally[id] || 0 })).sort((a, b) => b.votes - a.votes),
    alive: gs.alive.map(id => ({ id, name: name(room, id) })), eliminated: gs.eliminated,
    finalNext: gs.alive.length <= 2, nextAt,
  });
  scheduleTimer(gs, gs.revealSeconds * 1000, () => (gs.alive.length <= 2 ? startFinal(room, io) : startRound(room, io)));
}

// ---------------------------------------------------------------- duel final
function startFinal(room, io) {
  const gs = room.gameState;
  clearTimer(gs);
  gs.phase = 'final';
  gs.finalists = gs.alive.slice(0, 2);
  if (gs.finalists.length < 2) return finishGame(room, io, gs.finalists[0] || null);
  // Le meilleur de la dernière manche commence.
  if (gs.lastRoundBest === gs.finalists[1]) gs.finalists.reverse();
  gs.final = {};
  gs.finalists.forEach(id => { gs.final[id] = []; });
  gs.finalTurn = 0;
  askFinal(room, io);
}

function finalPayload(room, gs, extra = {}) {
  const q = gs.question;
  return {
    type: 'cagnotte', phase: 'final', pot: gs.pot, perPlayer: gs.finalQuestions,
    suddenDeath: gs.finalTurn >= gs.finalQuestions * 2,
    finalists: gs.finalists.map(id => ({ id, name: name(room, id), marks: gs.final[id], score: gs.final[id].filter(Boolean).length })),
    activeId: gs.current, activeName: name(room, gs.current),
    question: q.q, choices: q.choices, hard: q.hard, theme: q.theme, icon: q.icon,
    turnDeadline: gs.turnDeadline, eliminated: gs.eliminated,
    ...extra,
  };
}

function askFinal(room, io) {
  const gs = room.gameState;
  gs.current = gs.finalists[gs.finalTurn % 2];
  gs.question = nextQuestion(gs);
  gs.awaiting = true;
  gs.turnDeadline = Date.now() + gs.answerSeconds * 1000;
  room.activate(io, finalPayload(room, gs));
  scheduleTimer(gs, gs.answerSeconds * 1000, () => finalAnswer(room, io, gs.current, null));
}

// Le duel est joué d'avance dès qu'un finaliste ne peut plus être rattrapé.
function finalWinner(gs) {
  const [a, b] = gs.finalists;
  const sa = gs.final[a].filter(Boolean).length, sb = gs.final[b].filter(Boolean).length;
  const n = gs.finalQuestions;
  if (gs.finalTurn < n * 2) {
    const leftA = n - gs.final[a].length, leftB = n - gs.final[b].length;
    if (sa > sb + leftB) return a;
    if (sb > sa + leftA) return b;
    return null;
  }
  // Mort subite : on compare après chaque paire de questions.
  if (gs.finalTurn % 2 === 0 && sa !== sb) return sa > sb ? a : b;
  return null;
}

function finalAnswer(room, io, playerId, choice) {
  const gs = room.gameState;
  if (gs.phase !== 'final' || !gs.awaiting || playerId !== gs.current) return;
  gs.awaiting = false;
  clearTimer(gs);
  const q = gs.question;
  const ok = Number.isInteger(choice) && choice === q.correct;
  gs.final[playerId].push(ok);
  if (ok) room.addScore(playerId, 100);
  gs.finalTurn++;
  const winner = finalWinner(gs);
  room.activate(io, finalPayload(room, gs, {
    feedback: { id: playerId, name: name(room, playerId), choice: Number.isInteger(choice) ? choice : null, correct: q.correct, ok, timeout: choice === null },
    turnDeadline: null,
  }));
  scheduleTimer(gs, FEEDBACK_MS, () => (winner ? finishGame(room, io, winner) : askFinal(room, io)));
}

function finishGame(room, io, winner) {
  const gs = room.gameState;
  clearTimer(gs);
  gs.phase = 'end';
  if (winner) room.addScore(winner, gs.pot);
  const loser = (gs.finalists || []).find(id => id !== winner);
  const ranking = [winner, loser, ...gs.eliminated.map(e => e.id).reverse()].filter(Boolean)
    .map((id, i) => ({ id, name: name(room, id), place: i + 1 }));
  room.reveal(io, {
    type: 'cagnotte', phase: 'end', winner: winner ? { id: winner, name: name(room, winner) } : null,
    pot: gs.pot, ranking, scores: room.leaderboard(),
    finalists: (gs.finalists || []).map(id => ({ id, name: name(room, id), marks: (gs.final || {})[id] || [] })),
  });
}

// ---------------------------------------------------------------- actions
function onPlayerAction(room, io, playerId, action, payload = {}) {
  const gs = room.gameState;
  if (!gs) return;
  if (action === 'bank') bank(room, io, playerId);
  else if (action === 'answer') {
    const choice = Number.isInteger(payload.choice) ? payload.choice : -1;
    if (gs.phase === 'chain') answer(room, io, playerId, choice);
    else if (gs.phase === 'final') finalAnswer(room, io, playerId, choice);
  } else if (action === 'vote') vote(room, io, playerId, payload.target);
}

function onHostAction(room, io, socket, action) {
  const gs = room.gameState;
  if (!gs) return;
  if (action === 'skipPhase') {
    if (gs.phase === 'chain') { gs.roundEndsAt = Date.now(); endRound(room, io); }
    else if (gs.phase === 'roundEnd') startVote(room, io);
    else if (gs.phase === 'vote') resolveVote(room, io);
    else if (gs.phase === 'eliminated') (gs.alive.length <= 2 ? startFinal(room, io) : startRound(room, io));
  } else if (action === 'finish') {
    clearTimer(gs);
    endMiniGame(room, io);
  }
}

module.exports = { start, onPlayerAction, onHostAction, LADDER, loadQuestions };
