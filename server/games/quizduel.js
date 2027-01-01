const { loadPacks, shuffle } = require('../content');
const { endMiniGame } = require('../hub');
const { clearTimer, scheduleTimer } = require('../timerUtil');
const { withRanks } = require('../room');
const scoring = require('../shared/scoring');
const seen = require('../seenHistory'); // questions déjà posées (en base, toutes parties confondues)
const seenKey = (theme, q) => `${theme.file}|${q.q}`;

// Une question mal formée dans un paquet est ignorée (avec un avertissement) au lieu de bloquer la partie.
function validQuestions(pack) {
  const out = [];
  (pack.data.questions || []).forEach((raw, i) => {
    try { out.push(scoring.normalizeQuestion(raw)); } catch (e) {
      console.warn(`⚠️  Quiz Duel : question ${i + 1} du paquet "${pack.name}" ignorée (${e.message})`);
    }
  });
  return out;
}

// Ordre des réponses d'un QCM : mélangé à chaque tirage (sinon la bonne réponse est souvent au
// même endroit dans un paquet), sauf pour des réponses chiffrées, triées dans l'ordre croissant.
function arrangeChoices(q) {
  if (q.type !== 'qcm' || !Array.isArray(q.choices)) return q;
  const idx = q.choices.map((c, i) => i);
  const num = (c) => Number(String(c).replace(/\s/g, '').replace(',', '.').replace(/[^\d.-].*$/, ''));
  const numeric = q.choices.every((c) => /^-?[\d\s]+([.,]\d+)?(\s?\S{0,12})?$/.test(String(c).trim()) && Number.isFinite(num(c)));
  const order = numeric ? idx.sort((a, b) => num(q.choices[a]) - num(q.choices[b])) : shuffle(idx);
  return { ...q, choices: order.map((i) => q.choices[i]), correct: q.correct.map((c) => order.indexOf(c)).sort((a, b) => a - b) };
}

// Icône d'un thème : champ "icon" du paquet, sinon devinée d'après le nom.
const ICON_GUESSES = [
  [/oc[ée]an|mer\b|mers\b/i, '🌊'], [/espace|ciel|astro/i, '🪐'], [/cin[ée]ma|film|7e art/i, '🎬'],
  [/manga|animation/i, '🍙'], [/bd|cartoon/i, '💬'], [/jeu.?vid[ée]o|console/i, '🎮'],
  [/soci[ée]t[ée]|casse/i, '🎲'], [/histoire|si[èe]cle/i, '🏛️'], [/g[ée]o|voyage|destination|monde/i, '🧭'],
  [/sport/i, '🏅'], [/musique/i, '🎵'], [/cuisine|gastro|table/i, '🍽️'], [/faune|flore|nature|environnement/i, '🌿'],
  [/science|labo/i, '🧪'], [/techno|futur/i, '🤖'], [/art/i, '🎨'], [/litt[ée]rature|lettres/i, '📚'],
  [/langue|expression/i, '🗣️'], [/mythe|l[ée]gende/i, '🐉'], [/droit|justice/i, '⚖️'], [/[ée]conomie|entreprise/i, '💼'],
  [/politique/i, '🏛️'], [/tv|s[ée]rie|m[ée]dia/i, '📺'], [/corps|[âa]me|sant[ée]/i, '🫀'], [/cerveau|intelligence/i, '🧠'],
  [/croyance|superstition/i, '🔮'], [/insolite|humour/i, '🤪'], [/actualit[ée]|21e/i, '📰'],
];
function themeIcon(pack) {
  if (pack.data && typeof pack.data.icon === 'string' && pack.data.icon.trim()) return pack.data.icon.trim().slice(0, 8);
  const hit = ICON_GUESSES.find(([re]) => re.test(pack.name));
  return hit ? hit[1] : '❓';
}

// Chaque paquet de contenu Quiz Duel = un THÈME jouable.
function loadThemes(packNames) {
  const packs = loadPacks('quizduel');
  const filtered = packNames && packNames.length ? packs.filter(p => packNames.includes(p.name)) : packs;
  const source = filtered.length ? filtered : packs;
  return source.map(p => ({ name: p.name, file: p.file, icon: themeIcon(p), questions: validQuestions(p) })).filter(t => t.questions.length);
}

// Parmi plusieurs candidats ex aequo, on tire au sort (sinon c'est toujours le même qui est désigné).
function pickAmongTied(items, scoreOf, lowest) {
  const target = lowest ? Math.min(...items.map(scoreOf)) : Math.max(...items.map(scoreOf));
  const tied = items.filter(x => scoreOf(x) === target);
  return tied[Math.floor(Math.random() * tied.length)];
}

function formTeams(room, teamCount) {
  const ids = shuffle(room.connectedPlayerIds());
  const n = Math.max(2, Math.min(teamCount, ids.length || 2));
  const teams = Array.from({ length: n }, (_, i) => ({ id: 'T' + i, name: `Équipe ${i + 1}`, memberIds: [], score: 0 }));
  ids.forEach((id, i) => teams[i % n].memberIds.push(id));
  return teams;
}

function start(room, io, config = {}) {
  const themesPerPlayer = config.themesPerPlayer === undefined ? 3 : Math.max(0, parseInt(config.themesPerPlayer, 10) || 0);
  const teamMode = !!config.teamMode;
  const gs = {
    themes: loadThemes(config.packNames),
    themesPerPlayer,
    pickerMethod: ['random', 'roundrobin', 'weakest', 'strongest'].includes(config.pickerMethod) ? config.pickerMethod : 'random',
    questionSeconds: Math.max(5, config.questionSeconds || 20),
    // Questions par manche (thème choisi) : 3 par défaut, de 1 à 10.
    questionsPerRound: Math.min(10, Math.max(1, parseInt(config.questionsPerRound, 10) || 3)),
    // Niveau des questions : facile (questions normales), difficile (questions pointues, par
    // défaut) ou mixte. S'il manque des questions du niveau voulu, on complète avec les autres.
    level: ['facile', 'mixte', 'difficile'].includes(config.level) ? config.level : 'difficile',
    // Points selon la rapidité (par défaut, comme avant) ; désactivé : points fixes, égalités possibles.
    speedScoring: config.speedScoring !== false,
    // Vote 👍/👎 des joueurs sur chaque question, pendant la correction (option de l'hôte).
    questionVotes: !!config.questionVotes,
    // Pilotage automatique (par défaut) : correction, podium et manches s'enchaînent sans l'hôte.
    autoMode: config.autoMode !== false,
    revealSeconds: Math.min(60, Math.max(3, parseInt(config.revealSeconds, 10) || 10)),
    podiumSeconds: Math.min(60, Math.max(3, parseInt(config.podiumSeconds, 10) || 10)),
    teamsSeconds: 12,
    paused: false,
    pending: null, // prochaine étape automatique : { fn, ms, at }
    votes: new Map(),
    pickSeconds: Math.max(5, config.pickSeconds || 15),
    draftSeconds: Math.max(10, config.draftSeconds || 30),
    totalRounds: Math.max(1, config.rounds || room.connectedPlayerIds().length),
    round: 0,
    sessionScores: new Map(),
    turnOrder: shuffle(room.connectedPlayerIds()),
    turnIndex: -1,
    themePool: [],
    usedThemes: new Set(),
    usedQuestions: new Map(),
    playerPicks: new Map(),
    submitted: new Set(),
    teamMode,
    teamCount: Math.max(2, config.teamCount || 2),
    teams: [],
    teamTurnIndex: -1,
    teamSubmitted: new Set(),
    teamPicks: new Map(),
    phase: null,
    timer: null
  };
  room.connectedPlayerIds().forEach(id => gs.sessionScores.set(id, 0));
  room.gameState = gs;

  if (!gs.themes.length) { endMiniGame(room, io); return; }

  if (teamMode) {
    gs.teams = formTeams(room, gs.teamCount);
    broadcastTeams(room, io);
  } else if (gs.themesPerPlayer === 0) {
    gs.themePool = gs.themes.map(t => t.name);
    startPickTurn(room, io);
  } else {
    startDraft(room, io);
  }
}

// --- Pilotage automatique : la prochaine étape est programmée, l'hôte peut mettre en pause ---
function autoNext(room, io, seconds, fn) {
  const gs = room.gameState;
  gs.pending = null;
  if (!gs.autoMode) return null;
  const ms = seconds * 1000;
  gs.pending = { fn, ms };
  if (gs.paused) return null;
  gs.pending.at = Date.now() + ms;
  scheduleTimer(gs, ms, () => { gs.pending = null; fn(); });
  return gs.pending.at;
}

function setPaused(room, io, paused) {
  const gs = room.gameState;
  if (!gs.autoMode || gs.paused === paused) return;
  gs.paused = paused;
  let at = null;
  // La pause ne fige que l'enchaînement automatique, pas le chrono d'une question en cours.
  if (paused) { if (gs.pending) clearTimer(gs); }
  else if (gs.pending) {
    const { fn, ms } = gs.pending;
    gs.pending.at = at = Date.now() + ms;
    scheduleTimer(gs, ms, () => { gs.pending = null; fn(); });
  }
  io.to(room.hostRoom()).emit('game:update', { type: 'quizduel', kind: 'paused', paused, nextAt: at });
}

function themeIcons(gs) {
  return Object.fromEntries(gs.themes.map(t => [t.name, t.icon]));
}

// --- Formation des équipes (mode équipe uniquement) ---
function broadcastTeams(room, io) {
  const gs = room.gameState;
  gs.phase = 'teams';
  const nextAt = autoNext(room, io, gs.teamsSeconds, () => { if (gs.phase === 'teams') startDraft(room, io); });
  room.activate(io, {
    type: 'quizduel', phase: 'teams', autoMode: gs.autoMode, nextAt, paused: gs.paused,
    teams: gs.teams.map(t => ({ id: t.id, name: t.name, members: t.memberIds.map(id => room.players.get(id)?.name), memberIds: t.memberIds.slice() }))
  });
}

function teamOf(gs, playerId) {
  return gs.teams.find(t => t.memberIds.includes(playerId));
}

// --- Tour 1 : chaque joueur (ou équipe) choisit ses thèmes préférés ---
function startDraft(room, io) {
  const gs = room.gameState;
  if (gs.themesPerPlayer === 0) {
    gs.themePool = gs.themes.map(t => t.name);
    startPickTurn(room, io);
    return;
  }
  gs.phase = 'draft';
  gs.pending = null;
  gs.deadline = Date.now() + gs.draftSeconds * 1000;
  room.activate(io, {
    type: 'quizduel', phase: 'draft', themesPerPlayer: gs.themesPerPlayer, totalMs: gs.draftSeconds * 1000,
    allThemes: gs.themes.map(t => t.name), icons: themeIcons(gs), deadline: gs.deadline,
    teamMode: gs.teamMode
  });
  scheduleTimer(gs, gs.draftSeconds * 1000, () => finishDraft(room, io));
}

function onDraftPick(room, io, playerId, payload) {
  const gs = room.gameState;
  const picks = Array.isArray(payload.themes)
    ? payload.themes.filter(t => gs.themes.some(th => th.name === t)).slice(0, gs.themesPerPlayer)
    : [];

  if (gs.teamMode) {
    const team = teamOf(gs, playerId);
    if (!team || gs.teamSubmitted.has(team.id)) return;
    gs.teamSubmitted.add(team.id);
    gs.teamPicks.set(team.id, picks);
    const received = gs.teamSubmitted.size, expected = gs.teams.length;
    io.to(room.hostRoom()).emit('game:update', { type: 'quizduel', kind: 'draftProgress', received, expected });
    if (received >= expected) finishDraft(room, io);
  } else {
    if (gs.submitted.has(playerId)) return;
    gs.submitted.add(playerId);
    gs.playerPicks.set(playerId, picks);
    const received = gs.submitted.size, expected = room.connectedPlayerIds().length;
    io.to(room.hostRoom()).emit('game:update', { type: 'quizduel', kind: 'draftProgress', received, expected });
    if (received >= expected) finishDraft(room, io);
  }
}

function finishDraft(room, io) {
  const gs = room.gameState;
  if (gs.phase !== 'draft') return;
  clearTimer(gs);
  const union = new Set();
  if (gs.teamMode) gs.teamPicks.forEach(list => list.forEach(t => union.add(t)));
  else gs.playerPicks.forEach(list => list.forEach(t => union.add(t)));
  gs.themePool = union.size ? [...union] : gs.themes.map(t => t.name);
  startPickTurn(room, io);
}

// --- Tour 2 / 5 : désignation de qui (joueur ou équipe) choisit le thème ---
function pickerFor(room, gs) {
  if (gs.teamMode) {
    const teams = gs.teams;
    if (!teams.length) return null;
    if (gs.pickerMethod === 'roundrobin') {
      gs.teamTurnIndex = (gs.teamTurnIndex + 1) % teams.length;
      return teams[gs.teamTurnIndex].id;
    }
    if (gs.pickerMethod === 'weakest' || gs.pickerMethod === 'strongest') {
      return pickAmongTied(teams, t => t.score, gs.pickerMethod === 'weakest').id;
    }
    return teams[Math.floor(Math.random() * teams.length)].id;
  }
  const ids = room.connectedPlayerIds();
  if (!ids.length) return null;
  if (gs.pickerMethod === 'roundrobin') {
    let guard = 0;
    do {
      gs.turnIndex = (gs.turnIndex + 1) % gs.turnOrder.length;
      guard++;
    } while (!ids.includes(gs.turnOrder[gs.turnIndex]) && guard <= gs.turnOrder.length);
    return ids.includes(gs.turnOrder[gs.turnIndex]) ? gs.turnOrder[gs.turnIndex] : ids[0];
  }
  if (gs.pickerMethod === 'weakest' || gs.pickerMethod === 'strongest') {
    return pickAmongTied(ids, id => gs.sessionScores.get(id) || 0, gs.pickerMethod === 'weakest');
  }
  return ids[Math.floor(Math.random() * ids.length)];
}

function proposeThemes(gs) {
  let available = gs.themePool.filter(t => !gs.usedThemes.has(t));
  if (available.length < 3) { gs.usedThemes.clear(); available = [...gs.themePool]; }
  return shuffle(available).slice(0, Math.min(3, available.length));
}

function startPickTurn(room, io) {
  const gs = room.gameState;
  gs.round++;
  if (gs.round > gs.totalRounds) { endMiniGame(room, io); return; }
  gs.phase = 'pick';
  gs.pending = null;
  gs.proposedThemes = proposeThemes(gs);
  gs.deadline = Date.now() + gs.pickSeconds * 1000;

  const picker = pickerFor(room, gs);
  const payload = {
    type: 'quizduel', phase: 'pick', round: gs.round, totalRounds: gs.totalRounds,
    pickerMethod: gs.pickerMethod, totalMs: gs.pickSeconds * 1000, options: gs.proposedThemes, icons: themeIcons(gs), deadline: gs.deadline, teamMode: gs.teamMode
  };
  if (gs.teamMode) {
    gs.pickerTeamId = picker;
    const team = gs.teams.find(t => t.id === picker);
    payload.pickerTeamId = picker;
    payload.pickerTeamName = team?.name;
    payload.pickerMemberIds = team ? team.memberIds.slice() : []; // le téléphone se reconnaît même s'il a raté l'écran des équipes
  } else {
    gs.pickerId = picker;
    payload.pickerId = picker;
    payload.pickerName = room.players.get(picker)?.name;
  }
  room.activate(io, payload);

  scheduleTimer(gs, gs.pickSeconds * 1000, () => {
    if (gs.phase === 'pick' && gs.proposedThemes.length) {
      chooseTheme(room, io, gs.proposedThemes[Math.floor(Math.random() * gs.proposedThemes.length)]);
    }
  });
}

function chooseTheme(room, io, themeName) {
  const gs = room.gameState;
  if (gs.phase !== 'pick') return;
  clearTimer(gs);
  gs.chosenTheme = themeName;
  gs.usedThemes.add(themeName);
  const theme = gs.themes.find(t => t.name === themeName);
  const used = gs.usedQuestions.get(themeName) || new Set();
  const N = gs.questionsPerRound;
  const all = theme.questions.map((q, i) => i);
  const fits = (i) => gs.level === 'mixte' || (gs.level === 'difficile') === (theme.questions[i].niveau === 'difficile');
  let pool = all.filter(i => fits(i) && !used.has(i));
  if (pool.length < N) { all.filter(fits).forEach(i => used.delete(i)); pool = all.filter(i => fits(i) && !used.has(i)); }
  // d'abord les questions jamais posées (ou posées il y a le plus longtemps), dans un ordre aléatoire
  const fresh = (list) => seen.freshFirst('quizduel', list, i => seenKey(theme, theme.questions[i]));
  let chosenIdx = fresh(pool).slice(0, N);
  if (chosenIdx.length < N) {
    // Pas assez de questions de ce niveau dans le thème : on complète avec les autres.
    const rest = all.filter(i => !chosenIdx.includes(i));
    chosenIdx = chosenIdx.concat(fresh(rest).slice(0, N - chosenIdx.length));
  }
  chosenIdx.forEach(i => used.add(i));
  seen.mark('quizduel', chosenIdx.map(i => seenKey(theme, theme.questions[i])));
  gs.usedQuestions.set(themeName, used);
  gs.currentQuestions = chosenIdx.map(i => arrangeChoices(theme.questions[i]));
  gs.questionIndex = 0;
  gs.roundStartScores = new Map(gs.sessionScores);
  startQuestion(room, io);
}

// --- Tour 3 : les questions du thème choisi (3 par défaut), tout le monde répond ---
function startQuestion(room, io) {
  const gs = room.gameState;
  gs.phase = 'question';
  gs.pending = null;
  const q = gs.currentQuestions[gs.questionIndex];
  gs.prepared = scoring.prepareQuestion(q); // vue sans la réponse + identifiants opaques (puzzle, paires)
  gs.answers = {};
  gs.votes = new Map();
  gs.roundActive = true;
  gs.startTime = Date.now();
  gs.deadline = gs.startTime + gs.questionSeconds * 1000;
  const view = gs.prepared.view;
  room.activate(io, {
    type: 'quizduel', phase: 'question',
    themeName: gs.chosenTheme, themeIcon: (gs.themes.find(t => t.name === gs.chosenTheme) || {}).icon,
    questionIndex: gs.questionIndex, totalQuestions: gs.currentQuestions.length,
    round: gs.round, totalRounds: gs.totalRounds, speedScoring: gs.speedScoring, autoMode: gs.autoMode,
    // question/choices : champs historiques (QCM) ; view : la question complète selon son type
    question: view.question, choices: view.choices || null, view, deadline: gs.deadline,
    hard: q.niveau === 'difficile', totalMs: gs.questionSeconds * 1000
  });
  scheduleTimer(gs, gs.questionSeconds * 1000, () => revealQuestion(room, io));
}

function revealQuestion(room, io) {
  const gs = room.gameState;
  if (!gs.roundActive) return;
  clearTimer(gs);
  gs.roundActive = false;
  const q = gs.currentQuestions[gs.questionIndex];
  const { secret } = gs.prepared;
  const results = room.playerList().map(p => {
    const a = gs.answers[p.id];
    const { isCorrect, ratio } = a ? scoring.checkAnswer(q, secret, a.submission) : { isCorrect: false, ratio: 0 };
    const points = a ? scoring.computePoints(ratio, a.time, { speed: gs.speedScoring }) : 0;
    if (points) {
      room.addScore(p.id, points);
      gs.sessionScores.set(p.id, (gs.sessionScores.get(p.id) || 0) + points);
      if (gs.teamMode) { const team = teamOf(gs, p.id); if (team) team.score += points; }
    }
    return {
      id: p.id, name: p.name,
      choice: a && Number.isInteger(a.submission.choice) ? a.submission.choice : null,
      choices: a && Array.isArray(a.submission.choices) ? a.submission.choices : null,
      answered: !!a, answer: a ? scoring.submissionDisplay(q, secret, a.submission) : '',
      correct: isCorrect, partial: !isCorrect && points > 0, ratio, points
    };
  });
  const correctIndexes = scoring.correctChoiceIndexes(q);
  const isLast = gs.questionIndex >= gs.currentQuestions.length - 1;
  const nextAt = autoNext(room, io, gs.revealSeconds, () => advance(room, io));
  room.reveal(io, {
    type: 'quizduel', questionType: q.type,
    correct: correctIndexes.length ? correctIndexes[0] : null, // champ historique (QCM à une réponse)
    correctIndexes, answerDisplay: scoring.correctAnswerDisplay(q),
    explication: q.explication || '',
    results, scores: room.leaderboard(), speedScoring: gs.speedScoring, questionVotes: gs.questionVotes,
    autoMode: gs.autoMode, nextAt, paused: gs.paused, isLast,
    questionIndex: gs.questionIndex, totalQuestions: gs.currentQuestions.length,
    teams: gs.teamMode ? gs.teams.map(t => ({ id: t.id, name: t.name, score: t.score })) : null
  });
}

// --- Tour 4 : résultats globaux de la manche ---
function showRoundResults(room, io) {
  const gs = room.gameState;
  gs.phase = 'results';
  const gains = withRanks(room.playerList()
    .map(p => ({
      id: p.id, name: p.name,
      gained: (gs.sessionScores.get(p.id) || 0) - (gs.roundStartScores.get(p.id) || 0),
      total: p.score
    })), g => g.total);
  const teamStandings = gs.teamMode ? withRanks(gs.teams.map(t => ({ id: t.id, name: t.name, score: t.score })), t => t.score) : null;
  const nextAt = autoNext(room, io, gs.podiumSeconds, () => { if (gs.phase === 'results') startPickTurn(room, io); });
  room.activate(io, {
    type: 'quizduel', phase: 'results', themeName: gs.chosenTheme, round: gs.round, totalRounds: gs.totalRounds,
    gains, teams: teamStandings, speedScoring: gs.speedScoring,
    isFinal: gs.round >= gs.totalRounds, autoMode: gs.autoMode, nextAt, paused: gs.paused
  });
}

// --- Avis sur la question en cours : un vote par joueur, modifiable tant que la correction est affichée ---
async function rateQuestion(room, io, playerId, payload) {
  const gs = room.gameState;
  const value = payload && (payload.value === 1 || payload.value === -1) ? payload.value : 0;
  if (!gs.questionVotes || !value || gs.phase !== 'question' || gs.roundActive || !room.players.has(playerId)) return;
  const prev = gs.votes.get(playerId) || 0;
  if (prev === value) return;
  gs.votes.set(playerId, value);
  const theme = gs.themes.find(t => t.name === gs.chosenTheme);
  const q = gs.currentQuestions[gs.questionIndex];
  const up = (value === 1) - (prev === 1), down = (value === -1) - (prev === -1);
  const tally = { up: 0, down: 0 };
  gs.votes.forEach(v => { if (v === 1) tally.up++; else tally.down++; });
  io.to(room.hostRoom()).emit('game:update', { type: 'quizduel', kind: 'votes', ...tally, voters: gs.votes.size });
  if (!theme || !q) return;
  try {
    await require('../db').query(`INSERT INTO question_ratings (game_type, pack_file, question, pack_name, up, down)
                    VALUES ('quizduel', $1, $2, $3, GREATEST($4, 0), GREATEST($5, 0))
                    ON CONFLICT (game_type, pack_file, question) DO UPDATE SET
                      up = GREATEST(question_ratings.up + $4, 0), down = GREATEST(question_ratings.down + $5, 0),
                      pack_name = EXCLUDED.pack_name, updated_at = now()`,
    [theme.file, q.q, theme.name, up, down]);
  } catch (e) {
    console.error('❌ Quiz Duel : avis non enregistré', e.message);
  }
}

// Ne garde que les champs attendus, bornés (un client ne peut pas envoyer n'importe quoi).
function sanitizeSubmission(payload) {
  const p = payload || {};
  const sub = {};
  if (Number.isInteger(p.choice)) sub.choice = p.choice;
  if (Array.isArray(p.choices)) sub.choices = p.choices.filter(Number.isInteger).slice(0, 6);
  if (typeof p.text === 'string') sub.text = p.text.slice(0, 200);
  if ((typeof p.value === 'number' || (typeof p.value === 'string' && p.value.trim())) && Number.isFinite(Number(p.value))) sub.value = Number(p.value);
  if (Array.isArray(p.order)) sub.order = p.order.slice(0, 8).map(String);
  if (Array.isArray(p.pairs)) sub.pairs = p.pairs.slice(0, 8).map(x => ({ leftId: String(x && x.leftId), rightId: String(x && x.rightId) }));
  return sub;
}

function onPlayerAction(room, io, playerId, action, payload) {
  const gs = room.gameState;
  if (!gs) return;
  if (action === 'rateQuestion') {
    rateQuestion(room, io, playerId, payload);
  } else if (action === 'pickThemes' && gs.phase === 'draft') {
    onDraftPick(room, io, playerId, payload);
  } else if (action === 'chooseTheme' && gs.phase === 'pick') {
    if (gs.teamMode) {
      const team = teamOf(gs, playerId);
      if (!team || team.id !== gs.pickerTeamId) return;
    } else if (playerId !== gs.pickerId) return;
    if (!gs.proposedThemes.includes(payload.theme)) return;
    chooseTheme(room, io, payload.theme);
  } else if (action === 'answer' && gs.phase === 'question' && gs.roundActive) {
    if (gs.answers[playerId] !== undefined) return;
    gs.answers[playerId] = { submission: sanitizeSubmission(payload), time: Date.now() - gs.startTime };
    const received = Object.keys(gs.answers).length, expected = room.connectedPlayerIds().length;
    io.to(room.hostRoom()).emit('game:update', { type: 'quizduel', kind: 'progress', received, expected });
    if (received >= expected) revealQuestion(room, io);
  }
}

// Après une correction : question suivante ou podium de la manche.
function advance(room, io) {
  const gs = room.gameState;
  if (gs.phase !== 'question' || gs.roundActive) return;
  clearTimer(gs);
  gs.pending = null;
  gs.questionIndex++;
  if (gs.questionIndex < gs.currentQuestions.length) startQuestion(room, io);
  else showRoundResults(room, io);
}

function onHostAction(room, io, socket, action) {
  const gs = room.gameState;
  if (!gs) return;
  if (action === 'reshuffleTeams' && gs.teamMode && gs.phase === 'teams') {
    gs.teams = formTeams(room, gs.teamCount);
    broadcastTeams(room, io);
  } else if (action === 'confirmTeams' && gs.teamMode && gs.phase === 'teams') {
    clearTimer(gs);
    gs.pending = null;
    startDraft(room, io);
  } else if (action === 'pause') {
    setPaused(room, io, true);
  } else if (action === 'resume') {
    setPaused(room, io, false);
  } else if (action === 'skipPhase') {
    if (gs.phase === 'draft') finishDraft(room, io);
    else if (gs.phase === 'pick' && gs.proposedThemes.length) chooseTheme(room, io, gs.proposedThemes[Math.floor(Math.random() * gs.proposedThemes.length)]);
    else if (gs.phase === 'question') revealQuestion(room, io);
  } else if (action === 'next') {
    advance(room, io);
  } else if (action === 'nextRound' && gs.phase === 'results') {
    clearTimer(gs);
    gs.pending = null;
    startPickTurn(room, io);
  }
}

module.exports = {
  start, onPlayerAction, onHostAction, arrangeChoices, themeIcon };
