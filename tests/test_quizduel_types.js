// Quiz Duel multi-types : moteur de questions partagé, option "points selon la rapidité",
// crédit partiel, réponse jamais envoyée avant la révélation, égalités et podium ex aequo.
const fs = require('fs');
const path = require('path');
const scoring = require('../server/shared/scoring');
const { connectHost, connectPlayer, URL } = require('./helpers');

let failures = 0;
function check(cond, label) {
  if (cond) console.log(`  ✅ ${label}`);
  else { failures++; console.log(`  ❌ ${label}`); }
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
function nextEvent(socket, event, pred = () => true, timeout = 4000) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => { socket.off(event, h); reject(new Error(`timeout ${event}`)); }, timeout);
    function h(d) { if (pred(d)) { clearTimeout(t); socket.off(event, h); resolve(d); } }
    socket.on(event, h);
  });
}

const PACK_NAME = 'Méli-mélo (tous les types)';
const pack = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'server', 'content', 'quizduel', 'meli-melo-tous-les-types.json'), 'utf8'));
const byText = new Map(pack.questions.map((q) => [q.q, scoring.normalizeQuestion(q)]));

// ---------------------------------------------------------------------------
// 1) Moteur de notation (fonctions pures)
// ---------------------------------------------------------------------------
function unitTests() {
  console.log('▶ Moteur de questions partagé');
  const legacy = scoring.normalizeQuestion({ q: 'Q', choices: ['a', 'b', 'c', 'd'], correct: 2 });
  check(legacy.type === 'qcm' && legacy.correct[0] === 2, 'ancien format sans "type" = QCM');
  check(JSON.stringify(scoring.toStoredQuestion(legacy)) === JSON.stringify({ q: 'Q', choices: ['a', 'b', 'c', 'd'], correct: 2 }),
    'un QCM simple est réenregistré à l\'identique (paquets existants inchangés)');
  let threw = false;
  try { scoring.normalizeQuestion({ type: 'curseur', q: 'Q', min: 10, max: 5, correct: 7 }); } catch { threw = true; }
  check(threw, 'question invalide refusée (curseur min > max)');

  const multi = scoring.normalizeQuestion({ type: 'qcm', q: 'Q', choices: ['a', 'b', 'c'], correct: [0, 2] });
  check(scoring.checkAnswer(multi, {}, { choices: [2, 0] }).isCorrect, 'QCM multiple : toutes les bonnes réponses = correct');
  check(!scoring.checkAnswer(multi, {}, { choices: [0] }).isCorrect, 'QCM multiple : réponse incomplète = faux');

  const txt = scoring.normalizeQuestion({ type: 'texte_libre', q: 'Q', answers: ['Éléphant'] });
  check(scoring.checkAnswer(txt, {}, { text: '  ELEPHANT ' }).isCorrect, 'texte libre insensible à la casse, aux accents et aux espaces');

  const cur = scoring.normalizeQuestion({ type: 'curseur', q: 'Q', min: 0, max: 100, correct: 50, tolerance: 2 });
  check(scoring.checkAnswer(cur, {}, { value: 52 }).ratio === 1, 'curseur : dans la tolérance = points complets');
  const half = scoring.checkAnswer(cur, {}, { value: 59.5 }).ratio;
  check(Math.abs(half - 0.5) < 1e-9, 'curseur : crédit dégressif hors tolérance (50 %)');
  check(scoring.checkAnswer(cur, {}, { value: 90 }).ratio === 0, 'curseur : trop loin = 0');

  const pz = scoring.normalizeQuestion({ type: 'puzzle', q: 'Q', items: ['a', 'b', 'c', 'd'] });
  const pzp = scoring.prepareQuestion(pz);
  check(!JSON.stringify(pzp.view).includes('"order"'), 'puzzle : l\'ordre correct n\'est pas dans la vue envoyée');
  const ids = pzp.secret.order;
  check(scoring.checkAnswer(pz, pzp.secret, { order: [ids[1], ids[0], ids[2], ids[3]] }).ratio === 0.5, 'puzzle : 2 éléments sur 4 bien placés = 50 %');

  check(scoring.computePoints(1, 0, { speed: true }) === 200 && scoring.computePoints(1, 3000, { speed: true }) === 170,
    'avec rapidité : barème historique (200 pts immédiat, 170 pts à 3 s)');
  check(scoring.computePoints(1, 0, { speed: false }) === 100 && scoring.computePoints(1, 9000, { speed: false }) === 100,
    'sans rapidité : 100 pts quelle que soit la vitesse');
  check(scoring.computePoints(0.5, 9000, { speed: false }) === 50, 'sans rapidité : crédit partiel au prorata');
}

// Construit une bonne réponse (ou une réponse volontairement partielle) à partir de la vue reçue.
function buildSubmission(q, view, quality) {
  const good = quality === 'good';
  if (q.type === 'qcm') {
    // Le jeu mélange l'ordre des réponses : on retrouve les bonnes par leur texte.
    const choices = (view && view.choices) || q.choices;
    const goodIdx = q.correct.map((i) => choices.indexOf(q.choices[i])).sort((a, b) => a - b);
    if (!good) return { choice: choices.findIndex((c, i) => !goodIdx.includes(i)) };
    return goodIdx.length === 1 ? { choice: goodIdx[0] } : { choices: goodIdx };
  }
  if (q.type === 'vrai_faux') return { choice: (q.correct ? 0 : 1) ^ (good ? 0 : 1) };
  if (q.type === 'texte_libre') return { text: good ? `  ${q.answers[0].toUpperCase()} ` : 'zzz' };
  if (q.type === 'curseur') {
    // partiel : à mi-chemin de la zone dégressive → 50 %
    return { value: good ? q.correct : q.correct + q.tolerance + (q.max - q.min) * 0.075 };
  }
  if (q.type === 'puzzle') {
    const order = q.items.map((t) => view.items.find((it) => it.text === t).id);
    if (!good) [order[0], order[1]] = [order[1], order[0]]; // 2 éléments sur 4 mal placés → 50 %
    return { order };
  }
  // association
  const pairs = q.pairs.map((p) => ({
    leftId: view.lefts.find((l) => l.text === p.left).id,
    rightId: view.rights.find((r) => r.text === p.right).id,
  }));
  if (!good) [pairs[0].rightId, pairs[1].rightId] = [pairs[1].rightId, pairs[0].rightId]; // 1 paire sur 3 → 33 %
  return { pairs };
}
const EXPECTED_PARTIAL = { qcm: 0, vrai_faux: 0, texte_libre: 0, curseur: 50, puzzle: 50, association: 33 };

async function setupParty(config, names) {
  const host = await connectHost();
  const { code } = await new Promise((r) => host.emit('host:create', r));
  const players = names.map(() => connectPlayer());
  await Promise.all(players.map((p) => new Promise((r) => p.on('connect', r))));
  const ids = [];
  for (let i = 0; i < players.length; i++) {
    const res = await new Promise((r) => players[i].emit('player:join', { code, name: names[i] }, r));
    ids.push(res.playerId);
  }
  const firstActivate = nextEvent(host, 'game:activate', (d) => d.type === 'quizduel');
  host.emit('host:startParty', { code, playlist: ['quizduel'], config: { quizduel: config } });
  return { host, code, players, ids, firstActivate: await firstActivate };
}

// ---------------------------------------------------------------------------
// 2) Partie complète SANS rapidité : tous les types, crédit partiel, égalité exacte
// ---------------------------------------------------------------------------
// Paquet temporaire de 12 questions (2 de chaque type) tirées du Méli-mélo : les 4 manches
// de 3 questions passent forcément par les 6 types, quel que soit le volume du vrai paquet.
const TYPES_PACK_NAME = 'Test — tous les types';
const TYPES_PACK_FILE = path.join(__dirname, '..', 'server', 'content', 'quizduel', 'zz-test-tous-les-types.json');
function writeTypesPack() {
  const picked = [];
  for (const type of scoring.QUESTION_TYPES) {
    picked.push(...pack.questions.filter((q) => !q.niveau && byText.get(q.q).type === type).slice(0, 2));
  }
  fs.writeFileSync(TYPES_PACK_FILE, JSON.stringify({ name: TYPES_PACK_NAME, questions: picked }));
  return picked.length;
}
function removeTypesPack() { try { fs.unlinkSync(TYPES_PACK_FILE); } catch { /* déjà supprimé */ } }
process.on('exit', removeTypesPack);

async function noSpeedParty() {
  console.log('▶ Partie sans rapidité (tous les types de questions)');
  check(writeTypesPack() === 12, 'paquet de test : 2 questions normales de chaque type dans le Méli-mélo');
  const { host, code, players, ids, firstActivate } = await setupParty(
    { packNames: [TYPES_PACK_NAME], themesPerPlayer: 0, questionSeconds: 15, pickSeconds: 8, rounds: 4, speedScoring: false, level: 'facile' },
    ['Alice', 'Bob', 'Chloé'],
  );
  const [alice, bob, chloe] = players;
  const answer = (sock, submission) => sock.emit('player:action', { code, action: 'answer', payload: submission });

  let activate = firstActivate;
  const seenTypes = new Set();
  let leak = false, partialOk = true, fixedOk = true, allAnswersShown = true;
  for (let round = 1; round <= 4; round++) {
    if (activate.phase !== 'pick') throw new Error(`manche ${round} : phase ${activate.phase} au lieu de pick`);
    let qAct = nextEvent(host, 'game:activate', (d) => d.phase === 'question');
    host.emit('host:action', { code, action: 'skipPhase' }); // choix du thème au hasard
    for (let i = 0; i < 3; i++) {
      const act = await qAct;
      const q = byText.get(act.question);
      seenTypes.add(q.type);
      // Rien dans l'écran de question ne doit trahir la réponse.
      const payload = JSON.stringify(act);
      if (/"correct"|"answers"|"pairs"|"secret"/.test(payload)) leak = true;
      if (q.type === 'texte_libre' && q.answers.some((a) => payload.includes(a))) leak = true;
      if (act.speedScoring !== false) fixedOk = false;

      const revealP = nextEvent(host, 'game:reveal', (d) => d.type === 'quizduel');
      answer(alice, buildSubmission(q, act.view, 'good'));
      await wait(150); // Bob répond plus tard qu'Alice : sans rapidité, ça ne doit rien changer
      answer(bob, buildSubmission(q, act.view, 'good'));
      answer(chloe, buildSubmission(q, act.view, 'partial'));
      const rev = await revealP;
      const pts = Object.fromEntries(rev.results.map((r) => [r.name, r.points]));
      if (pts.Alice !== 100 || pts.Bob !== 100) fixedOk = false;
      if (pts['Chloé'] !== EXPECTED_PARTIAL[q.type]) { partialOk = false; console.log(`    (${q.type} : Chloé ${pts['Chloé']} pts, attendu ${EXPECTED_PARTIAL[q.type]})`); }
      if (!rev.answerDisplay) allAnswersShown = false;

      if (i < 2) { qAct = nextEvent(host, 'game:activate', (d) => d.phase === 'question'); host.emit('host:action', { code, action: 'next' }); }
    }
    const resP = nextEvent(host, 'game:activate', (d) => d.phase === 'results');
    host.emit('host:action', { code, action: 'next' });
    const results = await resP;
    if (round === 4) {
      const ranks = Object.fromEntries(results.gains.map((g) => [g.name, g.rank]));
      check(ranks.Alice === 1 && ranks.Bob === 1 && ranks['Chloé'] === 3, 'résultats de manche : Alice et Bob 1ers ex aequo, Chloé 3e');
      const finishedP = nextEvent(host, 'game:finished');
      host.emit('host:action', { code, action: 'nextRound' });
      await finishedP;
    } else {
      const pickP = nextEvent(host, 'game:activate', (d) => d.phase === 'pick');
      host.emit('host:action', { code, action: 'nextRound' });
      activate = await pickP;
    }
  }
  removeTypesPack();
  check([...seenTypes].sort().join() === scoring.QUESTION_TYPES.slice().sort().join(), `les 6 types ont été joués (${[...seenTypes].join(', ')})`);
  check(!leak, 'la bonne réponse n\'est jamais envoyée avec la question');
  check(fixedOk, 'sans rapidité : 100 pts par bonne réponse, même en répondant plus tard');
  check(partialOk, 'crédit partiel : curseur 50, puzzle 50, association 33, autres 0');
  check(allAnswersShown, 'la bonne réponse est affichée à chaque révélation');

  const endP = nextEvent(host, 'party:end');
  const playerEndP = nextEvent(bob, 'party:end');
  host.emit('host:action', { code, action: 'hub:next' });
  const end = await endP;
  const byName = Object.fromEntries(end.scores.map((s) => [s.name, s]));
  check(byName.Alice.score === byName.Bob.score && byName.Alice.score === 1200, 'égalité exacte en fin de partie (1200 pts chacun)');
  check(byName.Alice.rank === 1 && byName.Bob.rank === 1 && byName['Chloé'].rank === 3, 'podium : deux 1ers ex aequo, puis 3e');
  const pEnd = await playerEndP;
  check(pEnd.scores.find((s) => s.id === ids[1]).rank === 1, 'le téléphone de Bob reçoit aussi son rang ex aequo');
  [host, ...players].forEach((s) => s.close());
}

// ---------------------------------------------------------------------------
// 3) Avec rapidité (par défaut) : répondre vite rapporte plus
// ---------------------------------------------------------------------------
async function speedParty() {
  console.log('▶ Partie avec rapidité (comportement par défaut)');
  const { host, code, players } = await setupParty(
    { packNames: [PACK_NAME], themesPerPlayer: 0, questionSeconds: 15, pickSeconds: 8, rounds: 1 },
    ['Alice', 'Bob', 'Chloé'],
  );
  const qAct = nextEvent(host, 'game:activate', (d) => d.phase === 'question');
  host.emit('host:action', { code, action: 'skipPhase' });
  const act = await qAct;
  check(act.speedScoring === true, 'option rapidité active par défaut');
  const q = byText.get(act.question);
  const revealP = nextEvent(host, 'game:reveal', (d) => d.type === 'quizduel');
  players[0].emit('player:action', { code, action: 'answer', payload: buildSubmission(q, act.view, 'good') });
  await wait(1200);
  players[1].emit('player:action', { code, action: 'answer', payload: buildSubmission(q, act.view, 'good') });
  players[2].emit('player:action', { code, action: 'answer', payload: { choice: 99 } });
  const rev = await revealP;
  const pts = Object.fromEntries(rev.results.map((r) => [r.name, r.points]));
  check(pts.Alice > pts.Bob && pts.Alice <= 200 && pts.Bob >= 100, `réponse plus rapide = plus de points (Alice ${pts.Alice}, Bob ${pts.Bob})`);
  check(rev.questionVotes === false, 'vote sur les questions désactivé par défaut');
  let voteUpdate = false;
  host.on('game:update', (d) => { if (d.kind === 'votes') voteUpdate = true; });
  players[0].emit('player:action', { code, action: 'rateQuestion', payload: { value: 1 } });
  await wait(300);
  check(!voteUpdate, 'sans l\'option, un vote est ignoré');
  [host, ...players].forEach((s) => s.close());
}

// Pilotage automatique (par défaut) : correction → question suivante → podium → manche suivante,
// sans aucune action de l'hôte ; pause / reprise ; explication et icône transmises.
async function autoParty() {
  console.log('▶ Partie en pilotage automatique');
  const { host, code, players, firstActivate } = await setupParty(
    { packNames: [PACK_NAME], themesPerPlayer: 0, questionSeconds: 5, pickSeconds: 5, rounds: 2, revealSeconds: 3, podiumSeconds: 3 },
    ['Alice', 'Bob'],
  );
  const [alice, bob] = players;
  check(firstActivate.phase === 'pick' && firstActivate.icons && firstActivate.icons[PACK_NAME], 'icône du thème envoyée au choix du thème');
  // Le thème est choisi au hasard à la fin du temps imparti (5 s) : aucune action de l'hôte ensuite.
  let act = await nextEvent(host, 'game:activate', (d) => d.phase === 'question', 8000);
  check(act.themeIcon && act.autoMode === true, 'question : icône du thème et mode automatique');
  for (let i = 0; i < 3; i++) {
    const q = byText.get(act.question);
    const revealP = nextEvent(host, 'game:reveal', (d) => d.type === 'quizduel', 8000);
    alice.emit('player:action', { code, action: 'answer', payload: buildSubmission(q, act.view, 'good') });
    bob.emit('player:action', { code, action: 'answer', payload: buildSubmission(q, act.view, 'bad') });
    const rev = await revealP;
    if (i === 0) {
      check(rev.autoMode && rev.nextAt > Date.now() && typeof rev.explication === 'string', 'correction : prochaine étape programmée, champ explication présent');
      check(rev.explication === (q.explication || ''), 'correction : explication de la question transmise');
      const al = rev.results.find((r) => r.name === 'Alice');
      check(al && ('choices' in al), 'correction : choix de chaque joueur transmis (cases vertes / rouges)');
    }
    if (i < 2) act = await nextEvent(host, 'game:activate', (d) => d.phase === 'question', 6000);
  }
  const results = await nextEvent(host, 'game:activate', (d) => d.phase === 'results', 6000);
  check(results.isFinal === false && results.nextAt && results.gains[0].rank === 1, 'podium de la manche affiché tout seul, avec les rangs');
  // Pause pendant le podium : rien ne bouge, puis reprise.
  const paused = nextEvent(host, 'game:update', (d) => d.kind === 'paused' && d.paused);
  host.emit('host:action', { code, action: 'pause' });
  await paused;
  let moved = false;
  const watch = (d) => { if (d.phase === 'pick') moved = true; };
  host.on('game:activate', watch);
  await wait(3600);
  check(!moved, 'pause : le podium reste affiché');
  host.off('game:activate', watch);
  const pick2 = nextEvent(host, 'game:activate', (d) => d.phase === 'pick' && d.round === 2, 6000);
  host.emit('host:action', { code, action: 'resume' });
  await pick2;
  check(true, 'reprise : la manche suivante démarre seule');
  // Un double « suivant » (clic de l'hôte + minuteur) ne saute pas de question.
  act = await nextEvent(host, 'game:activate', (d) => d.phase === 'question', 8000);
  host.emit('host:action', { code, action: 'next' }); // ignoré : question pas encore corrigée
  await wait(200);
  const revealP = nextEvent(host, 'game:reveal', (d) => d.type === 'quizduel');
  host.emit('host:action', { code, action: 'skipPhase' });
  const rev = await revealP;
  const nextQ = nextEvent(host, 'game:activate', (d) => d.phase === 'question');
  host.emit('host:action', { code, action: 'next' });
  const q2 = await nextQ;
  check(q2.questionIndex === rev.questionIndex + 1, '« suivant » avant la correction ignoré, pas de question sautée');
  [host, ...players].forEach((sk) => sk.close());
}

// Nombre de questions par manche choisi par l'hôte (3 par défaut, de 1 à 10).
async function questionsPerRoundParty() {
  console.log('▶ Nombre de questions par manche');
  for (const [asked, expected] of [[5, 5], [42, 10], [undefined, 3]]) {
    const { host, players } = await setupParty(
      { packNames: [PACK_NAME], themesPerPlayer: 0, questionSeconds: 15, pickSeconds: 5, rounds: 1, ...(asked === undefined ? {} : { questionsPerRound: asked }) },
      ['Alice', 'Bob'],
    );
    const q = await nextEvent(host, 'game:activate', (d) => d.phase === 'question', 9000);
    check(q.totalQuestions === expected, `${asked === undefined ? 'par défaut' : `demandé ${asked}`} : ${expected} questions dans la manche (reçu ${q.totalQuestions})`);
    [host, ...players].forEach((sk) => sk.close());
  }
}

// Niveau choisi au lancement : difficile = questions 🔥 seulement, facile = aucune, mixte = mélange.
async function levelParty() {
  console.log('▶ Niveau des questions');
  for (const level of ['difficile', 'facile']) {
    const { host, code, players } = await setupParty(
      { packNames: [PACK_NAME], themesPerPlayer: 0, questionSeconds: 15, pickSeconds: 5, rounds: 1, questionsPerRound: 6, level },
      ['Alice', 'Bob'],
    );
    const flags = [];
    let next = nextEvent(host, 'game:activate', (d) => d.phase === 'question', 9000);
    for (let i = 0; i < 6; i++) {
      const act = await next;
      const q = pack.questions.find((x) => x.q === act.question);
      flags.push(Boolean(act.hard) === (Boolean(q) && q.niveau === 'difficile') ? Boolean(act.hard) : 'incohérent');
      if (i < 5) {
        const r = nextEvent(host, 'game:reveal', (d) => d.type === 'quizduel', 20000);
        host.emit('host:action', { code, action: 'skipPhase' });
        await r;
        next = nextEvent(host, 'game:activate', (d) => d.phase === 'question', 20000);
        host.emit('host:action', { code, action: 'skipPhase' });
      }
    }
    const expected = level === 'difficile';
    check(flags.every((f) => f === expected), `niveau ${level} : ${expected ? 'que des questions difficiles 🔥' : 'aucune question difficile'}`);
    [host, ...players].forEach((sk) => sk.close());
  }
}

// Mode manuel : rien ne s'enchaîne sans l'hôte.
async function manualParty() {
  console.log('▶ Partie en mode manuel');
  const { host, code, players } = await setupParty(
    { packNames: [PACK_NAME], themesPerPlayer: 0, questionSeconds: 15, pickSeconds: 8, rounds: 1, autoMode: false, revealSeconds: 3 },
    ['Alice', 'Bob'],
  );
  const qAct = nextEvent(host, 'game:activate', (d) => d.phase === 'question');
  host.emit('host:action', { code, action: 'skipPhase' });
  await qAct;
  const revealP = nextEvent(host, 'game:reveal', (d) => d.type === 'quizduel');
  host.emit('host:action', { code, action: 'skipPhase' });
  const rev = await revealP;
  check(rev.autoMode === false && !rev.nextAt, 'mode manuel : pas d\'étape programmée');
  let moved = false;
  host.on('game:activate', () => { moved = true; });
  await wait(3600);
  check(!moved, 'mode manuel : la correction reste affichée tant que l\'hôte ne clique pas');
  [host, ...players].forEach((sk) => sk.close());
}

// Option de l'hôte : vote 👍/👎 sur chaque question pendant la correction, enregistré et visible dans /admin.
async function votesParty() {
  console.log('▶ Partie avec vote sur les questions');
  const { host, code, players } = await setupParty(
    { packNames: [PACK_NAME], themesPerPlayer: 0, questionSeconds: 15, pickSeconds: 8, rounds: 1, questionVotes: true },
    ['Alice', 'Bob'],
  );
  const [alice, bob] = players;
  const rate = (sock, value) => sock.emit('player:action', { code, action: 'rateQuestion', payload: { value } });
  const votes = [];
  host.on('game:update', (d) => { if (d.kind === 'votes') votes.push(d); });
  const qAct = nextEvent(host, 'game:activate', (d) => d.phase === 'question');
  host.emit('host:action', { code, action: 'skipPhase' });
  const act = await qAct;
  rate(alice, 1); // trop tôt : la question n'est pas encore corrigée
  await wait(200);
  check(votes.length === 0, 'pas de vote avant la correction');
  const revealP = nextEvent(host, 'game:reveal', (d) => d.type === 'quizduel');
  host.emit('host:action', { code, action: 'skipPhase' });
  const rev = await revealP;
  check(rev.questionVotes === true, 'la correction annonce le vote aux téléphones et à la TV');
  rate(alice, 1);
  rate(bob, -1);
  rate(bob, -1); // même avis : ignoré
  await wait(250);
  rate(bob, 1); // Bob change d'avis
  rate(alice, 5); // valeur invalide : ignorée
  await wait(400);
  const last = votes[votes.length - 1] || {};
  check(votes.length === 3 && last.up === 2 && last.down === 0, `compteur en direct sur la TV (👍 ${last.up} · 👎 ${last.down})`);

  const login = await fetch(URL + '/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: process.env.ADMIN_PASSWORD || 'changeme123' }) });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const anon = await fetch(URL + '/api/admin/ratings/quizduel');
  check(anon.status === 401, 'avis réservés à l\'admin');
  const list = await (await fetch(URL + '/api/admin/ratings/quizduel?file=meli-melo-tous-les-types.json', { headers: { Cookie: cookie } })).json();
  const row = list.find((r) => r.question === act.question);
  check(row && row.up === 2 && row.down === 0 && row.pack === PACK_NAME, 'avis enregistrés en base et visibles dans /admin');
  [host, ...players].forEach((s) => s.close());
}

// Ordre des réponses et qualité des paquets de questions (server/content/quizduel).
function contentTests() {
  console.log('▶ Quiz Duel : ordre des réponses et qualité des paquets');
  const { arrangeChoices } = require('../server/games/quizduel');
  const base = scoring.normalizeQuestion({ q: 'Capitale ?', choices: ['Paris', 'Lyon', 'Nice', 'Lille'], correct: 2 });
  const firsts = new Set();
  let keeps = true;
  for (let i = 0; i < 60; i++) { const r = arrangeChoices(base); firsts.add(r.choices[0]); keeps = keeps && r.choices[r.correct[0]] === 'Nice'; }
  check(keeps && firsts.size > 1, 'les réponses sont mélangées et la bonne réponse suit');
  const multi = arrangeChoices(scoring.normalizeQuestion({ type: 'qcm', q: 'Géantes ?', choices: ['Jupiter', 'Mars', 'Saturne', 'Vénus'], correct: [0, 2] }));
  check(multi.correct.map((i) => multi.choices[i]).sort().join() === 'Jupiter,Saturne', 'plusieurs bonnes réponses : correspondance gardée');
  const years = arrangeChoices(scoring.normalizeQuestion({ q: 'Année ?', choices: ['1918', '1914', '1939', '1905'], correct: 1 }));
  check(years.choices.join() === '1905,1914,1918,1939' && years.choices[years.correct[0]] === '1914', 'réponses chiffrées triées dans l\'ordre croissant');

  const dir = path.join(__dirname, '..', 'server', 'content', 'quizduel');
  const norm = (t) => String(t).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');
  const problems = [];
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json'))) {
    const pack = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    const qs = pack.questions;
    if (qs.length < 10) problems.push(`${f} : seulement ${qs.length} questions`);
    if (/pack\s+(famille|expert)|\d+\s+questions/i.test(pack.name)) problems.push(`${f} : nom de paquet technique « ${pack.name} »`);
    const keys = qs.map((q) => norm(String(q.q).replace(/^\[[^\]]*\]\s*/, '').replace(/\s*(\(\d+\)|#\d+)\s*$/, '')));
    if (new Set(keys).size !== keys.length) problems.push(`${f} : questions en double`);
    const wrong = {};
    let mcq = 0;
    for (const q of qs) {
      try { scoring.normalizeQuestion(q); } catch (e) { problems.push(`${f} : ${e.message} (${q.q})`); }
      if (!Array.isArray(q.choices)) continue;
      mcq++;
      const ok = [].concat(q.correct);
      q.choices.forEach((c, i) => { if (!ok.includes(i)) wrong[norm(c)] = (wrong[norm(c)] || 0) + 1; });
    }
    const top = Math.max(0, ...Object.values(wrong));
    if (mcq >= 20 && top > mcq * 0.2) problems.push(`${f} : un même leurre revient dans ${top} questions sur ${mcq}`);
  }
  problems.forEach((p) => console.log(`     ⚠ ${p}`));
  check(problems.length === 0, 'paquets Quiz Duel : au moins 10 questions, pas de doublon, leurres variés, noms propres');
}

async function main() {
  unitTests();
  contentTests();
  await noSpeedParty();
  await speedParty();
  await votesParty();
  await autoParty();
  await manualParty();
  await questionsPerRoundParty();
  await levelParty();
  if (failures) { console.log(`\n❌ ${failures} vérification(s) en échec`); process.exit(1); }
  console.log('\n✅ Quiz Duel multi-types : tout est OK');
  process.exit(0);
}

main().catch((e) => { console.error('❌', e); process.exit(1); });
