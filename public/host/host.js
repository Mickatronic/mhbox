const socket = io();
const app = document.getElementById('app');
let roomCode = null;
let hostToken = null;
let players = [];
let availableGames = [];
let activeGameType = null;

const DRAFT_KEY = 'partyclash_host_draft';   // sélections en cours (avant le lancement)
const SESSION_KEY = 'partyclash_host_session'; // {code, hostToken} une fois le salon créé

// Wizard : 1 = choix des jeux, 2 = paramètres/filtres, 3 = salon (code + joueurs)
let wizard = { step: 1, selectedGames: [], selectedPacks: {}, packsCache: {}, tagFilters: {}, rounds: {}, answerSecondsPerQuestion: 60, voteSecondsPerQuestion: 20, gameParams: {} };

function hostAction(action, payload) {
  socket.emit('host:action', { code: roomCode, action, payload: payload || {} });
}

function confetti(n = 60) {
  const colors = ['#ff2d78', '#ffd23f', '#06d6a0', '#3a86ff'];
  for (let i = 0; i < n; i++) {
    const el = document.createElement('div');
    el.className = 'confetti';
    el.style.left = Math.random() * 100 + 'vw';
    el.style.background = colors[Math.floor(Math.random() * colors.length)];
    el.style.animationDuration = (2 + Math.random() * 1.5) + 's';
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 3600);
  }
}

function saveDraft() { localStorage.setItem(DRAFT_KEY, JSON.stringify(wizard)); }
function loadDraft() { try { return JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null'); } catch { return null; } }
function clearDraft() { localStorage.removeItem(DRAFT_KEY); }
function saveSession() { localStorage.setItem(SESSION_KEY, JSON.stringify({ code: roomCode, hostToken })); }
function loadSession() { try { return JSON.parse(localStorage.getItem(SESSION_KEY) || 'null'); } catch { return null; } }
function clearSession() { localStorage.removeItem(SESSION_KEY); }

function api(path, opts) {
  return fetch('/api/host' + path, { credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, ...(opts || {}) })
    .then(async r => { const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || 'Erreur'); return d; });
}

// ============================================================
// AUTH HÔTE
// ============================================================
function boot() {
  api('/session').then(({ authenticated }) => authenticated ? afterAuth() : renderLogin());
}

function renderLogin(error) {
  app.innerHTML = `
    <div class="logo title-font">PARTY CLASH</div>
    <div class="card">
      <p>Mot de passe pour lancer une soirée :</p>
      <input type="password" id="pwd" placeholder="Mot de passe">
      <button id="loginBtn" class="green">Se connecter</button>
      ${error ? `<p class="error-msg">${error}</p>` : ''}
    </div>`;
  document.getElementById('loginBtn').onclick = () => {
    api('/login', { method: 'POST', body: JSON.stringify({ password: document.getElementById('pwd').value }) })
      .then(() => location.reload()) // recharge pour que le socket reparte avec le bon cookie
      .catch(e => renderLogin(e.message));
  };
  document.getElementById('pwd').addEventListener('keydown', e => { if (e.key === 'Enter') document.getElementById('loginBtn').click(); });
}

// Sur toute (re)connexion du socket (chargement de page, refresh, coupure réseau...),
// on retente de rattacher l'hôte à son salon en cours si on en a un en mémoire.
let authOk = false;
socket.on('connect', () => { if (authOk) attemptResume(); });

function afterAuth() {
  authOk = true;
  fetch('/api/games').then(r => r.json()).then(list => { availableGames = list; attemptResume(); });
}

function attemptResume() {
  const session = loadSession();
  if (!session || !session.code) return startWizard();
  socket.emit('host:reconnect', { code: session.code, hostToken: session.hostToken }, (res) => {
    if (!res || res.error) { clearSession(); return startWizard(); }
    roomCode = session.code;
    hostToken = session.hostToken;
    if (res.phase === 'LOBBY') {
      // La sélection des jeux est un état client ; on la restaure depuis le brouillon local.
      const draft = loadDraft();
      if (draft) wizard = draft;
      wizard.step = 3;
      renderWizard();
    } else if (res.phase === 'PLAYING' || res.phase === 'INTERMISSION') {
      ensureEndPartyButton();
    }
    // Pour PLAYING / INTERMISSION / ENDED, le serveur repousse automatiquement
    // (via resyncTo) l'événement game:activate / game:reveal / game:finished / party:end
    // adéquat à CE socket : les handlers déjà branchés plus bas s'occupent de l'affichage.
  });
}

// ============================================================
// WIZARD : Étape 1 (jeux) → Étape 2 (paramètres/filtres) → Étape 3 (salon)
// ============================================================
function startWizard() {
  wizard = { step: 1, selectedGames: [], selectedPacks: {}, packsCache: {}, tagFilters: {}, rounds: {}, answerSecondsPerQuestion: 60, voteSecondsPerQuestion: 20, gameParams: {} };
  clearDraft();
  renderWizard();
}

function stepIndicator() {
  const labels = ['1. Jeux', '2. Paramètres', '3. Salon'];
  return `<div class="turn-order">${labels.map((l, i) => `<div class="turn-chip ${wizard.step === i + 1 ? 'active' : ''}">${l}</div>`).join('')}</div>`;
}

function renderWizard() {
  if (wizard.step === 1) renderStep1();
  else if (wizard.step === 2) renderStep2();
  else renderStep3();
}

// --- Étape 1 : choix des jeux ---
function renderStep1() {
  const tiles = availableGames.map(g => `
    <div class="game-tile ${wizard.selectedGames.includes(g.type) ? 'selected' : ''}" onclick="toggleGame('${g.type}')">
      <div class="gt-title">${g.label}</div>
      <div class="gt-desc">${g.desc}</div>
    </div>`).join('');

  app.innerHTML = `
    <div class="logo title-font">PARTY CLASH</div>
    ${stepIndicator()}
    <div class="card wide">
      <p><b>Choisis un ou plusieurs mini-jeux (dans l'ordre de clic = ordre de jeu) :</b></p>
      <div class="game-picker">${tiles}</div>
      <div class="toolbar">
        <button class="green" id="toStep2Btn" ${wizard.selectedGames.length ? '' : 'disabled'}>Suivant ➡️</button>
      </div>
    </div>`;
  document.getElementById('toStep2Btn').onclick = () => { wizard.step = 2; saveDraft(); renderWizard(); refreshPacks(); };
}

// Recharge la liste des paquets (un brouillon local pouvait garder une liste périmée
// et masquer les paquets ajoutés depuis /admin). Les nouveaux paquets sont cochés par défaut.
function refreshPacks() {
  const types = wizard.selectedGames.filter(t => t !== 'dixit');
  Promise.all(types.map(t => fetch('/api/packs/' + t).then(r => r.json()).then(packs => {
    const known = new Set((wizard.packsCache[t] || []).map(p => p.name));
    const selected = new Set(wizard.selectedPacks[t] || []);
    packs.forEach(p => { if (!known.has(p.name)) selected.add(p.name); });
    wizard.packsCache[t] = packs;
    wizard.selectedPacks[t] = packs.map(p => p.name).filter(n => selected.has(n));
  }).catch(() => {}))).then(() => { saveDraft(); if (wizard.step === 2) renderWizard(); });
}

function toggleGame(type) {
  const i = wizard.selectedGames.indexOf(type);
  if (i >= 0) wizard.selectedGames.splice(i, 1);
  else wizard.selectedGames.push(type);
  if (wizard.selectedGames.includes(type) && !wizard.packsCache[type] && type !== 'dixit') {
    fetch('/api/packs/' + type).then(r => r.json()).then(packs => {
      wizard.packsCache[type] = packs; // [{name, tags}]
      wizard.selectedPacks[type] = packs.map(p => p.name);
      saveDraft();
      renderWizard();
    });
  } else {
    saveDraft();
    renderWizard();
  }
}

// --- Étape 2 : paramètres de jeu + filtres par thème ---
function allTagsFor(type) {
  const packs = wizard.packsCache[type] || [];
  const tags = new Set();
  packs.forEach(p => (p.tags || []).forEach(t => tags.add(t)));
  return [...tags].sort();
}

function toggleTagFilter(type, tag) {
  wizard.tagFilters[type] = wizard.tagFilters[type] || [];
  const i = wizard.tagFilters[type].indexOf(tag);
  if (i >= 0) wizard.tagFilters[type].splice(i, 1);
  else wizard.tagFilters[type].push(tag);
  saveDraft();
  renderWizard();
}

function togglePack(type, name) {
  wizard.selectedPacks[type] = wizard.selectedPacks[type] || [];
  const i = wizard.selectedPacks[type].indexOf(name);
  if (i >= 0) wizard.selectedPacks[type].splice(i, 1);
  else wizard.selectedPacks[type].push(name);
  saveDraft();
}

function selectAllPacks(type, select) {
  const activeFilters = wizard.tagFilters[type] || [];
  const packs = wizard.packsCache[type] || [];
  const visible = packs.filter(p => !activeFilters.length || (p.tags || []).some(t => activeFilters.includes(t)));
  const current = new Set(wizard.selectedPacks[type] || []);
  visible.forEach(p => { if (select) current.add(p.name); else current.delete(p.name); });
  wizard.selectedPacks[type] = [...current];
  saveDraft();
  renderWizard();
}

function setRounds(type, value) {
  wizard.rounds[type] = Math.max(1, parseInt(value, 10) || 8);
  saveDraft();
}

function setQpTiming(field, value) {
  wizard[field] = Math.max(5, parseInt(value, 10) || (field === 'answerSecondsPerQuestion' ? 60 : 20));
  saveDraft();
}

function gp(type) { wizard.gameParams[type] = wizard.gameParams[type] || {}; return wizard.gameParams[type]; }

function setParam(type, key, value, min) {
  const floor = min === undefined ? 5 : min;
  const parsed = parseInt(value, 10);
  const n = Math.max(floor, isNaN(parsed) ? floor : parsed);
  gp(type)[key] = n;
  saveDraft();
}

function toggleParam(type, key, defaultVal) {
  const params = gp(type);
  params[key] = params[key] === undefined ? !defaultVal : !params[key];
  saveDraft();
  renderWizard();
}

function toggleArrayParam(type, key, value) {
  const params = gp(type);
  params[key] = params[key] || ['describe', 'oneword', 'mime'];
  const i = params[key].indexOf(value);
  if (i >= 0) params[key].splice(i, 1); else params[key].push(value);
  saveDraft();
  renderWizard();
}

function setTextParam(type, key, value) {
  gp(type)[key] = value;
  saveDraft();
  renderWizard();
}

// Time's Up "sur un seul écran" : noms saisis par l'hôte (au moins 2)
function tuLocalNames() {
  const p = wizard.gameParams.timesup || {};
  if (!p.localMode) return null;
  return [...new Set(String(p.localPlayersText || '').split(/[,\n]/).map(n => n.trim()).filter(Boolean))];
}
function tuLocalOk() { return true; } // moins de 2 noms : "Joueur 1", "Joueur 2" sont ajoutés automatiquement
function tuPlainNames() {
  const p = wizard.gameParams.timesup || {};
  return [...new Set(String(p.localPlayersText || '').split(/[,\n]/).map(n => n.trim()).filter(Boolean))];
}

// Nombre de téléphones requis : un Time's Up joué sur un seul écran n'en demande aucun.
function requiredPhones() {
  const mins = wizard.selectedGames.map(t => {
    if (t === 'timesup') return 0; // Time's Up se joue aussi sans aucun téléphone (sur l'écran hôte)
    return (availableGames.find(g => g.type === t) || {}).minPlayers || 2;
  });
  return mins.length ? Math.max(...mins) : 2;
}

function setRadioParam(type, key, value) {
  gp(type)[key] = value;
  saveDraft();
  renderWizard();
}

function renderGameParams(type) {
  const p = gp(type);
  if (type === 'quizduel') {
    const teamMode = !!p.teamMode;
    const method = p.pickerMethod || 'random';
    const methodOption = (val, label) => `<option value="${val}" ${method === val ? 'selected' : ''}>${label}</option>`;
    return `<label class="hint">Nombre de manches (thèmes joués) : <input type="text" style="width:60px;display:inline-block;margin:0 0 0 8px" value="${wizard.rounds.quizduel || ''}" placeholder="1 par joueur" onchange="setRounds('quizduel', this.value)"></label>
      <br><label class="hint">Thèmes choisis par ${teamMode ? 'équipe' : 'joueur'} au tour 1 (0 = tous automatiquement) : <input type="text" style="width:60px;display:inline-block;margin:0 0 0 8px" value="${p.themesPerPlayer === undefined ? 3 : p.themesPerPlayer}" onchange="setParam('quizduel','themesPerPlayer', this.value, 0)"></label>
      <br><label class="hint">Qui choisit le thème : <select onchange="setRadioParam('quizduel','pickerMethod', this.value)" style="margin-left:8px">
        ${methodOption('random', 'Un joueur/équipe au hasard')}
        ${methodOption('roundrobin', 'Chacun son tour')}
        ${methodOption('weakest', 'Le plus faible')}
        ${methodOption('strongest', 'Le plus fort')}
      </select></label>
      <br><label class="hint">Secondes par question : <input type="text" style="width:60px;display:inline-block;margin:0 0 0 8px" value="${p.questionSeconds || 20}" onchange="setParam('quizduel','questionSeconds', this.value, 5)"></label>
      <br><label class="hint" style="margin-top:8px;display:block"><input type="checkbox" ${p.speedScoring !== false ? 'checked' : ''} onchange="toggleParam('quizduel','speedScoring', true)" style="margin-right:6px">Points selon la rapidité</label>
      <span class="hint" style="display:block;font-size:.85rem;opacity:.8">${p.speedScoring !== false ? 'Une bonne réponse rapide rapporte plus (jusqu\'à 200 pts).' : 'Chaque bonne réponse vaut 100 pts, quelle que soit la vitesse : les égalités sont possibles.'}</span>
      <label class="hint" style="margin-top:8px;display:block"><input type="checkbox" ${p.questionVotes ? 'checked' : ''} onchange="toggleParam('quizduel','questionVotes', false)" style="margin-right:6px">Vote 👍 / 👎 sur chaque question</label>
      <span class="hint" style="display:block;font-size:.85rem;opacity:.8">${p.questionVotes ? 'Pendant la correction, chacun peut dire sur son téléphone si la question était bonne ou à revoir. Les avis sont visibles dans /admin.' : 'Désactivé : pas de vote sur les questions.'}</span>
      <br><label class="hint">Secondes pour choisir le thème : <input type="text" style="width:60px;display:inline-block;margin:0 0 0 8px" value="${p.pickSeconds || 15}" onchange="setParam('quizduel','pickSeconds', this.value, 5)"></label>
      <br><label class="hint">Secondes pour choisir ses thèmes préférés (tour 1) : <input type="text" style="width:60px;display:inline-block;margin:0 0 0 8px" value="${p.draftSeconds || 30}" onchange="setParam('quizduel','draftSeconds', this.value, 10)"></label>
      <br><label class="hint" style="margin-top:8px;display:block"><input type="checkbox" ${teamMode ? 'checked' : ''} onchange="toggleParam('quizduel','teamMode', false)" style="margin-right:6px">Jouer par équipes</label>
      ${teamMode ? `<label class="hint">Nombre d'équipes : <input type="text" style="width:60px;display:inline-block;margin:0 0 0 8px" value="${p.teamCount || 2}" onchange="setParam('quizduel','teamCount', this.value, 2)"></label>` : ''}`;
  }
  if (type === 'quiplash') {
    return `<label class="hint">Réponses par joueur (minimum) : <input type="text" style="width:60px;display:inline-block;margin:0 0 0 8px" value="${wizard.rounds.quiplash || 3}" onchange="setRounds('quiplash', this.value)"></label>
      <br><label class="hint">Secondes par question (réponse) : <input type="text" style="width:60px;display:inline-block;margin:0 0 0 8px" value="${wizard.answerSecondsPerQuestion || 60}" onchange="setQpTiming('answerSecondsPerQuestion', this.value)"></label>
      <br><label class="hint">Secondes par duel (vote) : <input type="text" style="width:60px;display:inline-block;margin:0 0 0 8px" value="${wizard.voteSecondsPerQuestion || 20}" onchange="setQpTiming('voteSecondsPerQuestion', this.value)"></label>
      <p class="hint">Le temps total est calculé automatiquement selon le nombre de questions envoyées à chaque joueur.</p>`;
  }
  if (type === 'undercover') {
    return `<label class="hint">Secondes par indice : <input type="text" style="width:60px;display:inline-block;margin:0 0 0 8px" value="${p.turnSeconds || 20}" onchange="setParam('undercover','turnSeconds', this.value, 5)"></label>
      <br><label class="hint">Secondes pour voter : <input type="text" style="width:60px;display:inline-block;margin:0 0 0 8px" value="${p.voteSeconds || 30}" onchange="setParam('undercover','voteSeconds', this.value, 10)"></label>`;
  }
  if (type === 'drawchain') {
    return `<label class="hint">Secondes pour dessiner : <input type="text" style="width:60px;display:inline-block;margin:0 0 0 8px" value="${p.drawSeconds || 60}" onchange="setParam('drawchain','drawSeconds', this.value, 15)"></label>
      <br><label class="hint">Secondes pour deviner : <input type="text" style="width:60px;display:inline-block;margin:0 0 0 8px" value="${p.guessSeconds || 30}" onchange="setParam('drawchain','guessSeconds', this.value, 10)"></label>`;
  }
  if (type === 'dixit') {
    return `<label class="hint">Secondes pour l'indice : <input type="text" style="width:60px;display:inline-block;margin:0 0 0 8px" value="${p.clueSeconds || 60}" onchange="setParam('dixit','clueSeconds', this.value, 15)"></label>
      <br><label class="hint">Secondes pour choisir une carte : <input type="text" style="width:60px;display:inline-block;margin:0 0 0 8px" value="${p.chooseSeconds || 30}" onchange="setParam('dixit','chooseSeconds', this.value, 10)"></label>
      <br><label class="hint">Secondes pour voter : <input type="text" style="width:60px;display:inline-block;margin:0 0 0 8px" value="${p.voteSeconds || 30}" onchange="setParam('dixit','voteSeconds', this.value, 10)"></label>`;
  }
  if (type === 'blancmanger') {
    return `<label class="hint">Nombre de manches : <input type="text" style="width:60px;display:inline-block;margin:0 0 0 8px" value="${p.rounds || ''}" placeholder="1 par joueur" onchange="setParam('blancmanger','rounds', this.value, 1)"></label>
      <br><label class="hint">Secondes pour choisir sa carte : <input type="text" style="width:60px;display:inline-block;margin:0 0 0 8px" value="${p.submitSeconds || 45}" onchange="setParam('blancmanger','submitSeconds', this.value, 15)"></label>
      <br><label class="hint">Secondes pour le juge : <input type="text" style="width:60px;display:inline-block;margin:0 0 0 8px" value="${p.judgeSeconds || 30}" onchange="setParam('blancmanger','judgeSeconds', this.value, 10)"></label>`;
  }
  if (type === 'headsup') {
    const allow = p.allowExtraNames !== false;
    return `<label class="hint"><input type="checkbox" ${allow ? 'checked' : ''} onchange="toggleParam('headsup','allowExtraNames', true)" style="margin-right:6px">Les joueurs peuvent ajouter des noms en plus du paquet</label>
      <br><label class="hint">Secondes par tour : <input type="text" style="width:60px;display:inline-block;margin:0 0 0 8px" value="${p.timerSeconds || 45}" onchange="setParam('headsup','timerSeconds', this.value, 10)"></label>`;
  }
  if (type === 'timesup') {
    const allow = p.allowExtraNames !== false;
    const rounds = p.enabledRounds || ['describe', 'oneword', 'mime'];
    const mode = p.controllerMode || 'perPlayer';
    const roundBox = (val, label) => `<label class="hint" style="display:block"><input type="checkbox" ${rounds.includes(val) ? 'checked' : ''} onchange="toggleArrayParam('timesup','enabledRounds','${val}')" style="margin-right:6px">${label}</label>`;
    const forbidden = p.showForbidden !== false;
    const localNames = tuLocalNames();
    const localBlock = `<label class="hint" style="display:block"><input type="checkbox" ${p.localMode ? 'checked' : ''} onchange="toggleParam('timesup','localMode', false)" style="margin-right:6px">📺 Partie sur un seul écran : je saisis les joueurs moi-même (pas besoin de téléphones)</label>
      ${p.localMode ? `<label class="hint" style="display:block">Joueurs (séparés par des virgules, 2 minimum) :
        <input type="text" value="${String(p.localPlayersText || '').replace(/"/g, '&quot;')}" placeholder="ex : Mickaël, Julie, Tom" onchange="setTextParam('timesup','localPlayersText', this.value)"></label>
        <p class="hint">${localNames.length} joueur(s)${localNames.length < 2 ? ' — vide : « Joueur 1 » et « Joueur 2 » seront utilisés' : (localNames.length < 4 || p.coop) ? ' — tout le monde joue ensemble (coopératif)' : ' — 2 équipes formées au hasard'}. La carte et les mots interdits s'affichent sur cet écran.</p>` : ''}
      <label class="hint" style="display:block"><input type="checkbox" ${p.coop ? 'checked' : ''} onchange="toggleParam('timesup','coop', false)" style="margin-right:6px">🤝 Coopération : tout le monde joue ensemble, sans équipes (chacun fait deviner à son tour)</label>
      <label class="hint" style="display:block"><input type="checkbox" ${p.forFun ? 'checked' : ''} onchange="toggleParam('timesup','forFun', false)" style="margin-right:6px">🧈 Pour du beurre : pas de points, on compte juste les mots trouvés</label>`;
    if (p.localMode) {
      return `${localBlock}
      <br><label class="hint"><input type="checkbox" ${forbidden ? 'checked' : ''} onchange="toggleParam('timesup','showForbidden', true)" style="margin-right:6px">🚫 Mode difficile : afficher les mots interdits (manches 1 et 2)</label>
      <br><label class="hint">Secondes par tour : <input type="text" style="width:60px;display:inline-block;margin:0 0 0 8px" value="${p.timerSeconds || 120}" onchange="setParam('timesup','timerSeconds', this.value, 15)"></label>
      <br><label class="hint">Taille du paquet de mots : <input type="text" style="width:60px;display:inline-block;margin:0 0 0 8px" value="${p.wordCount || 16}" onchange="setParam('timesup','wordCount', this.value, 6)"></label>
      <p class="hint" style="margin-top:8px">Manches activées :</p>
      ${roundBox('describe', 'Manche 1 — Décris librement')}
      ${roundBox('oneword', 'Manche 2 — Un seul mot')}
      ${roundBox('mime', 'Manche 3 — Mime uniquement')}`;
    }
    return `${localBlock}
      <label class="hint"><input type="checkbox" ${allow ? 'checked' : ''} onchange="toggleParam('timesup','allowExtraNames', true)" style="margin-right:6px">Les joueurs peuvent ajouter des mots en plus du paquet</label>
      <br><label class="hint"><input type="checkbox" ${forbidden ? 'checked' : ''} onchange="toggleParam('timesup','showForbidden', true)" style="margin-right:6px">🚫 Mode difficile : afficher les mots interdits (manches 1 et 2, −5 pts si prononcé)</label>
      <br><label class="hint">Secondes par tour : <input type="text" style="width:60px;display:inline-block;margin:0 0 0 8px" value="${p.timerSeconds || 120}" onchange="setParam('timesup','timerSeconds', this.value, 15)"></label>
      <br><label class="hint">Taille du paquet de mots : <input type="text" style="width:60px;display:inline-block;margin:0 0 0 8px" value="${p.wordCount || 16}" onchange="setParam('timesup','wordCount', this.value, 6)"></label>
      <p class="hint" style="margin-top:8px">Manches activées :</p>
      ${roundBox('describe', 'Manche 1 — Décris librement')}
      ${roundBox('oneword', 'Manche 2 — Un seul mot')}
      ${roundBox('mime', 'Manche 3 — Mime uniquement')}
      <p class="hint" style="margin-top:8px">Manette :</p>
      <label class="hint" style="display:block"><input type="radio" name="tuMode" ${mode === 'perPlayer' ? 'checked' : ''} onchange="setRadioParam('timesup','controllerMode','perPlayer')" style="margin-right:6px">Chaque joueur utilise son téléphone à son tour</label>
      <label class="hint" style="display:block"><input type="radio" name="tuMode" ${mode === 'single' ? 'checked' : ''} onchange="setRadioParam('timesup','controllerMode','single')" style="margin-right:6px">Une seule manette/écran partagé — la carte s'affiche aussi sur l'écran hôte</label>`;
  }
  return '';
}

function renderStep2() {
  const sections = wizard.selectedGames.map(type => {
    const game = availableGames.find(g => g.type === type);
    const packs = wizard.packsCache[type] || [];
    const needsPacks = ['quiplash', 'undercover', 'quizduel', 'headsup', 'drawchain', 'timesup', 'blancmanger'].includes(type);
    let packSection = '';
    if (needsPacks) {
      const activeFilters = wizard.tagFilters[type] || [];
      const tags = allTagsFor(type);
      const tagChips = tags.map(t => `<span class="pill" style="cursor:pointer;${activeFilters.includes(t) ? 'background:var(--teal);color:#063a2b' : ''}" onclick="toggleTagFilter('${type}','${t}')">${t}</span>`).join('');
      const visiblePacks = packs.filter(p => !activeFilters.length || (p.tags || []).some(t => activeFilters.includes(t)));
      const packBoxes = visiblePacks.map(p => {
        const checked = (wizard.selectedPacks[type] || []).includes(p.name) ? 'checked' : '';
        const cid = 'pk_' + type + '_' + p.name.replace(/\W/g, '_');
        return `<label class="pill" style="display:block;cursor:pointer;text-align:left">
          <input type="checkbox" id="${cid}" ${checked} onchange="togglePack('${type}','${p.name.replace(/'/g, "\\'")}')" style="margin-right:8px">${p.name}
          ${p.tags && p.tags.length ? `<span class="hint"> (${p.tags.join(', ')})</span>` : ''}
        </label>`;
      }).join('') || '<p class="hint">Aucun paquet pour ce filtre.</p>';
      packSection = `${tags.length ? `<p class="hint">Filtrer par thème :</p><div style="margin-bottom:8px">${tagChips}</div>` : ''}
        <div class="toolbar" style="margin:0 0 8px">
          <button class="secondary" style="padding:8px 14px;font-size:.85rem" onclick="selectAllPacks('${type}', true)">☑️ Tout cocher</button>
          <button class="secondary" style="padding:8px 14px;font-size:.85rem" onclick="selectAllPacks('${type}', false)">☐ Tout décocher</button>
        </div>
        ${packBoxes}`;
    } else if (type === 'dixit') {
      packSection = '<p class="hint">Aucun paquet de contenu : les cartes sont générées automatiquement.</p>';
    }

    return `
      <div class="admin-section">
        <h2>${game.label}</h2>
        ${packSection}
        <div style="margin-top:10px">${renderGameParams(type)}</div>
      </div>`;
  }).join('');

  app.innerHTML = `
    <div class="logo title-font">PARTY CLASH</div>
    ${stepIndicator()}
    <div class="card wide">
      ${sections || '<p class="hint">Aucun jeu sélectionné.</p>'}
      <div class="toolbar">
        <button class="secondary" id="backBtn">⬅️ Retour</button>
        <button class="green" id="toStep3Btn">Suivant ➡️</button>
      </div>
    </div>`;
  document.getElementById('backBtn').onclick = () => { wizard.step = 1; saveDraft(); renderWizard(); };
  document.getElementById('toStep3Btn').onclick = () => {
    wizard.step = 3;
    saveDraft();
    if (!roomCode) {
      socket.emit('host:create', (res) => {
        if (res.error) return alert(res.error);
        roomCode = res.code; hostToken = res.hostToken;
        saveSession();
        renderWizard();
      });
    } else {
      renderWizard();
    }
  };
}

// --- Étape 3 : salon (code + joueurs) ---
function renderStep3() {
  if (!roomCode) {
    socket.emit('host:create', (res) => {
      if (res.error) return alert(res.error);
      roomCode = res.code; hostToken = res.hostToken;
      saveSession();
      renderStep3();
    });
    return;
  }
  const gamesSummary = wizard.selectedGames.map(t => availableGames.find(g => g.type === t)?.label).join(' · ');
  app.innerHTML = `
    <div class="logo title-font">PARTY CLASH</div>
    ${stepIndicator()}
    <div class="card wide">
      <p>Rejoignez sur votre téléphone :</p>
      <p style="font-size:1.2rem"><b>${location.origin}</b></p>
      <div class="code-box">${roomCode}</div>
      <p class="hint">Lien direct : ${location.origin}/?code=${roomCode}</p>
      <p class="hint">Playlist : ${gamesSummary}</p>
      <div class="player-grid" id="players"></div>
      ${wizard.selectedGames.includes('timesup') ? `
        <div class="admin-section" style="text-align:left;margin-top:12px">
          <h2>📺 Time's Up sans téléphones ?</h2>
          <p class="hint">Pas besoin d'attendre que les joueurs rejoignent : s'il y a moins de 2 téléphones connectés, la partie se joue sur cet écran. Tape les prénoms (facultatif) :</p>
          <input type="text" id="tuNamesStep3" placeholder="ex : Mickaël, Julie, Tom" value="${String((wizard.gameParams.timesup || {}).localPlayersText || '').replace(/"/g, '&quot;')}">
        </div>` : ''}
      <div class="toolbar">
        <button class="secondary" id="backBtn">⬅️ Modifier les jeux</button>
        <button id="startBtn" class="green">Lancer la soirée 🎉</button>
      </div>
    </div>`;
  document.getElementById('backBtn').onclick = () => { wizard.step = 2; saveDraft(); renderWizard(); };
  document.getElementById('startBtn').onclick = startParty;
  const tuNames = document.getElementById('tuNamesStep3');
  if (tuNames) tuNames.oninput = () => { gp('timesup').localPlayersText = tuNames.value; saveDraft(); };
  renderPlayers();
}

function renderPlayers() {
  const el = document.getElementById('players');
  if (!el) return;
  el.innerHTML = players.map(p => `<div class="player-chip">${p.name}${p.connected ? '' : ' 💤'}</div>`).join('');
  const btn = document.getElementById('startBtn');
  if (btn) {
    const minRequired = requiredPhones();
    const connected = players.filter(p => p.connected).length; // les joueurs partis (💤) ne comptent pas
    const ok = connected >= minRequired && wizard.selectedGames.length > 0 && tuLocalOk();
    btn.disabled = !ok;
    btn.textContent = !ok ? `Il faut au moins ${minRequired} joueurs`
      : tuWillBeLocal() ? 'Lancer la partie sur cet écran 🎉' : `Lancer la soirée (${connected} joueurs)`;
  }
}

function tuWillBeLocal() {
  if (!wizard.selectedGames.includes('timesup')) return false;
  const p = wizard.gameParams.timesup || {};
  return !!p.localMode || players.filter(x => x.connected).length < 2;
}

function startParty() {
  const minRequired = requiredPhones();
  if (players.filter(p => p.connected).length < minRequired || wizard.selectedGames.length === 0 || !tuLocalOk()) return;
  const config = {};
  wizard.selectedGames.forEach(t => {
    config[t] = {};
    if (wizard.selectedPacks[t]) config[t].packNames = wizard.selectedPacks[t];
    if (wizard.rounds[t] && t === 'quizduel') config[t].rounds = wizard.rounds[t];
    if (wizard.rounds[t] && t === 'quiplash') config[t].answersPerPlayer = wizard.rounds[t];
    if (t === 'quiplash') {
      config[t].answerSecondsPerQuestion = wizard.answerSecondsPerQuestion || 60;
      config[t].voteSecondsPerQuestion = wizard.voteSecondsPerQuestion || 20;
    }
    if (wizard.gameParams[t]) Object.assign(config[t], wizard.gameParams[t]);
    if (t === 'timesup') {
      // Sans téléphones connectés (ou en mode "un seul écran") : on joue sur l'écran hôte
      if (tuWillBeLocal()) config[t].localPlayers = tuPlainNames();
      delete config[t].localPlayersText;
      delete config[t].localMode;
    }
  });
  clearDraft();
  socket.emit('host:startParty', { code: roomCode, playlist: wizard.selectedGames, config });
  ensureEndPartyButton();
}

socket.on('room:players', (list) => { players = list; renderPlayers(); });

// ============================================================
// TRANSITIONS : fin de mini-jeu / fin de soirée
// ============================================================

function ensureEndPartyButton() {
  if (document.getElementById('endPartyBtn')) return;
  const btn = document.createElement('button');
  btn.id = 'endPartyBtn';
  btn.textContent = '🛑 Terminer la soirée';
  btn.style.cssText = 'position:fixed;bottom:16px;right:16px;z-index:1000;background:#e63946;box-shadow:0 4px 0 #a12630;font-size:.9rem;padding:10px 16px;margin:0';
  btn.onclick = () => {
    if (confirm('Terminer la soirée maintenant et afficher le classement final ?')) hostAction('hub:end');
  };
  document.body.appendChild(btn);
}
function removeEndPartyButton() {
  const btn = document.getElementById('endPartyBtn');
  if (btn) btn.remove();
}

function scorePills(scores) {
  return scores.map(p => `<div class="pill">${p.name}: ${p.score} pts</div>`).join('');
}

socket.on('game:finished', (data) => {
  clearInterval(qpTimerInterval);
  confetti(30);
  const bestJokes = data.recap && data.recap.bestJokes;
  const jokesHtml = bestJokes && bestJokes.length ? `
    <div class="admin-section" style="margin-top:16px;text-align:left">
      <h2>🏅 Les meilleures réponses</h2>
      ${bestJokes.map((j, i) => `
        <div class="pack-row" style="display:block">
          <div class="hint">${j.prompt}</div>
          <div><b>${j.name}</b> — ${j.text} <span class="pr-count">(${j.votes} vote${j.votes > 1 ? 's' : ''})</span></div>
        </div>`).join('')}
    </div>` : '';
  const tuTeams = data.recap && data.recap.teams;
  const teamsHtml = tuTeams && tuTeams.length ? `<div class="player-grid">${tuTeams.map(t => `<div class="pill">${t.name} : ${data.recap.noScore ? `${t.found} mot(s) trouvé(s)` : `${t.score} pts`}</div>`).join('')}</div>` : '';
  const playerScores = data.scores && data.scores.length && !(data.recap && data.recap.noScore) ? `<div class="player-grid">${scorePills(data.scores)}</div>` : '';
  app.innerHTML = `
    <div class="logo small title-font">${data.recap && data.recap.noScore ? 'BRAVO !' : 'SCORES'}</div>
    <div class="card wide">
      ${teamsHtml}
      ${playerScores}
      ${jokesHtml}
      <button id="nextGameBtn" class="yellow" style="margin-top:20px">Jeu suivant ▶</button>
    </div>`;
  document.getElementById('nextGameBtn').onclick = () => hostAction('hub:next');
  ensureEndPartyButton();
});

socket.on('party:end', ({ scores }) => {
  confetti(120);
  clearSession();
  removeEndPartyButton();
  // Ex aequo : tous les joueurs d'un même rang partagent la marche (2 médailles d'or → pas d'argent).
  const atRank = (r) => scores.filter((p, i) => (p.rank || i + 1) === r);
  const step = (r, cls, medal) => {
    const group = atRank(r);
    return group.length ? `<div class="podium-step ${cls}">${medal}<br>${group.map(p => p.name).join('<br>')}<br>${group[0].score}${group.length > 1 ? '<br><small>ex aequo</small>' : ''}</div>` : '';
  };
  app.innerHTML = `
    <div class="logo title-font">🏆 RÉSULTATS 🏆</div>
    <div class="card wide">
      <div class="podium">
        ${step(2, 'p2', '🥈')}
        ${step(1, 'p1', '🥇')}
        ${step(3, 'p3', '🥉')}
      </div>
      <div class="player-grid" style="margin-top:24px">${scorePills(scores)}</div>
      <button onclick="location.reload()" class="secondary">🔁 Nouvelle soirée</button>
    </div>`;
});

boot();

// ============================================================
// DISPATCH générique
// ============================================================

socket.on('game:activate', (data) => {
  activeGameType = data.type;
  ({
    quiplash: renderQuiplash,
    undercover: renderUndercover,
    quizduel: renderQuizduel,
    headsup: renderHeadsup,
    drawchain: renderDrawchain,
    dixit: renderDixit,
    timesup: renderTimesup,
    blancmanger: renderBlancmanger
  }[data.type] || (() => {}))(data);
});

socket.on('game:update', (data) => {
  ({
    quiplash: updateQuiplash,
    undercover: updateUndercover,
    quizduel: updateQuizduel,
    headsup: updateHeadsup,
    drawchain: updateDrawchain,
    dixit: updateDixit,
    timesup: updateTimesup,
    blancmanger: updateBlancmanger
  }[data.type] || (() => {}))(data);
});

socket.on('game:reveal', (data) => {
  ({
    quiplash: revealQuiplash,
    undercover: revealUndercover,
    quizduel: revealQuizduel,
    drawchain: revealDrawchain,
    dixit: revealDixit,
    blancmanger: revealBlancmanger,
    timesup: revealTimesup
  }[data.type] || (() => {}))(data);
});

function roundBadge(text) { return `<div class="round-badge">${text}</div>`; }

// Minuteur visuel générique réutilisé par plusieurs jeux (Undercover, Quiz Duel,
// Dessine & Passe, Conteur, Time's Up, Blanc-Manger Coco). Un seul actif à la fois
// puisqu'un seul jeu tourne en même temps sur l'écran host.
let miscTimerInterval = null;
function startMiscTimer(elementId, deadline) {
  clearInterval(miscTimerInterval);
  if (!deadline) return;
  function tick() {
    const el = document.getElementById(elementId);
    if (!el) { clearInterval(miscTimerInterval); return; }
    const remaining = Math.max(0, Math.round((deadline - Date.now()) / 1000));
    const m = Math.floor(remaining / 60), s = remaining % 60;
    el.textContent = `${m}:${String(s).padStart(2, '0')}`;
    el.classList.toggle('low', remaining <= 10);
  }
  tick();
  miscTimerInterval = setInterval(tick, 1000);
}

// ============================================================
// QUIPLASH
// ============================================================
let qpTimerInterval = null;

function startQpTimer(deadline) {
  clearInterval(qpTimerInterval);
  function tick() {
    const el = document.getElementById('qpTimer');
    if (!el) { clearInterval(qpTimerInterval); return; }
    const remaining = Math.max(0, Math.round((deadline - Date.now()) / 1000));
    const m = Math.floor(remaining / 60), s = remaining % 60;
    el.textContent = `${m}:${String(s).padStart(2, '0')}`;
    el.classList.toggle('low', remaining <= 15);
  }
  tick();
  qpTimerInterval = setInterval(tick, 1000);
}

function progressTableHtml(table, label) {
  return `<div class="player-grid">${table.map(p => `<div class="player-chip">${p.name} — ${p.done}/${p.total} ${label}${p.done >= p.total ? ' ✅' : ''}</div>`).join('')}</div>`;
}

function renderQuiplash(data) {
  if (data.phase === 'answering') {
    app.innerHTML = `
      <div class="logo small title-font">PARTY CLASH</div>
      ${roundBadge('Quiplash — Réponses en cours')}
      <div class="card wide">
        <p style="font-size:1.2rem">✍️ Chacun répond à ses propres duels, à son rythme, sur son téléphone…</p>
        <div class="timer-ring" id="qpTimer">--:--</div>
        <div id="qpTable">${progressTableHtml([], 'réponses')}</div>
        <button class="secondary" id="qpSkipBtn" style="margin-top:16px">⏭️ Passer au vote maintenant</button>
      </div>`;
    startQpTimer(data.deadline);
    document.getElementById('qpSkipBtn').onclick = () => hostAction('skipPhase');
  } else if (data.phase === 'voting') {
    app.innerHTML = `
      <div class="logo small title-font">PARTY CLASH</div>
      ${roundBadge(`Quiplash — Question ${data.index + 1} / ${data.total}`)}
      <div class="card wide">
        <div class="timer-ring" id="qpTimer">--:--</div>
        <div class="prompt-box">${data.prompt}</div>
        <div class="matchup">
          <div class="answer-card" data-i="0">${data.options[0].text}<div class="votes-bar" id="bar0"></div></div>
          <div class="vs">VS</div>
          <div class="answer-card" data-i="1">${data.options[1].text}<div class="votes-bar" id="bar1"></div></div>
        </div>
        <p class="hint">📱 Tout le monde vote en même temps, sauf les 2 auteurs de cette question !</p>
        <div id="qpVoteTxt" class="hint"></div>
        <button class="secondary" id="qpSkipBtn" style="margin-top:10px">⏭️ Résultats maintenant</button>
      </div>`;
    startQpTimer(data.deadline);
    document.getElementById('qpSkipBtn').onclick = () => hostAction('skipPhase');
  }
}

function updateQuiplash(data) {
  if (data.kind === 'answerProgress') {
    const wrap = document.getElementById('qpTable');
    if (wrap) wrap.innerHTML = progressTableHtml(data.table, 'réponses');
  } else if (data.kind === 'voteProgress') {
    const txt = document.getElementById('qpVoteTxt');
    if (txt) txt.textContent = `${data.received} / ${data.expected} votes reçus`;
  }
}

function revealQuiplash(data) {
  clearInterval(qpTimerInterval);
  const max = Math.max(1, ...data.results.map(r => r.votes));
  data.results.forEach((r, i) => {
    const bar = document.getElementById(`bar${i}`);
    if (bar) setTimeout(() => { bar.style.width = Math.round(r.votes / max * 100) + '%'; }, 200);
  });
  if (data.results.some(r => r.votes > 0)) confetti(30);
  const skipBtn = document.getElementById('qpSkipBtn');
  if (skipBtn) skipBtn.remove();
  const timer = document.getElementById('qpTimer');
  if (timer) timer.outerHTML = '<p class="hint">➡️ Question suivante dans un instant…</p>';
}

function addButton(cls, label, onClick, id) {
  const card = document.querySelector('.card');
  if (!card || (id && document.getElementById(id))) return;
  const btn = document.createElement('button');
  if (id) btn.id = id;
  btn.className = cls;
  btn.textContent = label;
  btn.onclick = onClick;
  card.appendChild(btn);
}

// ============================================================
// UNDERCOVER
// ============================================================
function renderUndercover(data) {
  if (data.phase === 'clues') {
    const chips = data.turnOrder.map(p => `<div class="turn-chip ${p.id === data.currentPlayerId ? 'active' : ''}" id="uc_${p.id}">${p.name}</div>`).join('');
    app.innerHTML = `
      <div class="logo small title-font">PARTY CLASH</div>
      ${roundBadge(`Undercover — Manche ${data.round}`)}
      <div class="card wide">
        <p style="font-size:1.2rem">🗣️ Chacun donne un indice à voix haute, dans l'ordre !</p>
        <div class="timer-ring" id="miscTimer">--:--</div>
        <div class="turn-order">${chips}</div>
        <button id="nextTurnBtn" class="secondary">Joueur suivant ➡️</button>
        <button id="ucSkipBtn" class="secondary" style="margin-left:8px">⏭️ Passer au vote</button>
      </div>`;
    startMiscTimer('miscTimer', data.deadline);
    document.getElementById('nextTurnBtn').onclick = () => hostAction('nextTurn');
    document.getElementById('ucSkipBtn').onclick = () => hostAction('skipPhase');
  } else if (data.phase === 'voting') {
    app.innerHTML = `
      <div class="logo small title-font">PARTY CLASH</div>
      ${roundBadge('Vote — qui est l\'imposteur ?')}
      <div class="card wide">
        <p style="font-size:1.2rem">📱 Chacun vote sur son téléphone pour le suspect !</p>
        <div class="timer-ring" id="miscTimer">--:--</div>
        <div class="turn-order">${data.candidates.map(c => `<div class="turn-chip">${c.name}</div>`).join('')}</div>
        <div class="progress-wrap"><div class="progress-bar" id="ucvprog"></div></div>
        <p class="hint" id="ucvtxt"></p>
        <button id="ucSkipBtn2" class="secondary">⏭️ Résultats maintenant</button>
      </div>`;
    startMiscTimer('miscTimer', data.deadline);
    document.getElementById('ucSkipBtn2').onclick = () => hostAction('skipPhase');
  }
}

function updateUndercover(data) {
  if (data.kind === 'turn') {
    document.querySelectorAll('.turn-chip').forEach(c => c.classList.remove('active'));
    const el = document.getElementById('uc_' + data.currentPlayerId);
    if (el) el.classList.add('active');
  } else if (data.kind === 'voteProgress') {
    const bar = document.getElementById('ucvprog'), txt = document.getElementById('ucvtxt');
    if (bar) { bar.style.width = Math.round(data.received / data.expected * 100) + '%'; txt.textContent = `${data.received} / ${data.expected} votes reçus`; }
  }
}

function revealUndercover(data) {
  confetti(data.gameOver ? 60 : 20);
  const card = document.querySelector('.card');
  card.innerHTML = `
    <p style="font-size:1.3rem">${data.tie ? '🤝 Égalité, personne n\'est éliminé !' : `☠️ <b>${data.eliminatedName}</b> est éliminé(e) — c'était un(e) <b>${data.eliminatedRole === 'civilian' ? 'civil(e)' : data.eliminatedRole === 'mrwhite' ? 'Mr. White' : 'undercover'}</b> !`}</p>
    <p class="hint">Mot des civils : <b>${data.civilianWord}</b> — Mot de l'imposteur : <b>${data.undercoverWord}</b></p>
    ${data.gameOver ? `<h2 class="title-font" style="color:var(--yellow)">${data.winner === 'civilians' ? '🏆 Les civils gagnent !' : '🕵️ Les imposteurs gagnent !'}</h2>` : ''}
    <div style="margin-top:14px"><div class="player-grid">${scorePills(data.scores)}</div></div>
  `;
  addButton(data.gameOver ? 'secondary' : 'yellow', data.gameOver ? '🏁 Terminer' : '➡️ Manche suivante', () => hostAction(data.gameOver ? 'finish' : 'continue'));
}

// ============================================================
// QUIZ DUEL
// ============================================================
function renderQuizduel(data) {
  if (data.phase === 'teams') {
    const teamsHtml = data.teams.map(t => `
      <div class="admin-section" style="text-align:left">
        <h2>${t.name}</h2>
        <div class="player-grid">${t.members.map(m => `<div class="player-chip">${m}</div>`).join('')}</div>
      </div>`).join('');
    app.innerHTML = `
      <div class="logo small title-font">PARTY CLASH</div>
      ${roundBadge('Quiz Duel — équipes')}
      <div class="card wide">
        ${teamsHtml}
        <div class="toolbar">
          <button class="secondary" id="qzReshuffleBtn">🔀 Mélanger les équipes</button>
          <button class="green" id="qzConfirmBtn">Lancer la partie 🎉</button>
        </div>
      </div>`;
    document.getElementById('qzReshuffleBtn').onclick = () => hostAction('reshuffleTeams');
    document.getElementById('qzConfirmBtn').onclick = () => hostAction('confirmTeams');
  } else if (data.phase === 'draft') {
    app.innerHTML = `
      <div class="logo small title-font">PARTY CLASH</div>
      ${roundBadge('Quiz Duel — choix des thèmes')}
      <div class="card wide">
        <div class="timer-ring" id="miscTimer">--:--</div>
        <p style="font-size:1.2rem">📱 ${data.teamMode ? 'Chaque équipe choisit' : 'Chaque joueur choisit'} ${data.themesPerPlayer} thème(s) préféré(s) sur son téléphone…</p>
        <div class="progress-wrap"><div class="progress-bar" id="qzdprog"></div></div>
        <p class="hint" id="qzdtxt"></p>
        <button id="qzSkipBtn" class="secondary">⏭️ Passer maintenant</button>
      </div>`;
    startMiscTimer('miscTimer', data.deadline);
    document.getElementById('qzSkipBtn').onclick = () => hostAction('skipPhase');
  } else if (data.phase === 'pick') {
    const who = data.teamMode ? data.pickerTeamName : data.pickerName;
    app.innerHTML = `
      <div class="logo small title-font">PARTY CLASH</div>
      ${roundBadge(`Quiz Duel — Manche ${data.round} / ${data.totalRounds}`)}
      <div class="card wide">
        <div class="timer-ring" id="miscTimer">--:--</div>
        <p style="font-size:1.2rem">🎯 <b>${who}</b> choisit le thème parmi :</p>
        <div class="matchup" style="flex-wrap:wrap">
          ${data.options.map(t => `<div class="answer-card" style="width:220px">${t}</div>`).join('')}
        </div>
        <button id="qzSkipBtn" class="secondary">⏭️ Choisir au hasard maintenant</button>
      </div>`;
    startMiscTimer('miscTimer', data.deadline);
    document.getElementById('qzSkipBtn').onclick = () => hostAction('skipPhase');
  } else if (data.phase === 'question') {
    app.innerHTML = `
      <div class="logo small title-font">PARTY CLASH</div>
      ${roundBadge(`${data.themeName} — Question ${data.questionIndex + 1} / ${data.totalQuestions}`)}
      <div class="card wide">
        <div class="timer-ring" id="miscTimer">--:--</div>
        ${qzTypeHint(data)}
        <div class="prompt-box">${data.question}</div>
        ${qzQuestionBody(data)}
        <div class="progress-wrap"><div class="progress-bar" id="qzprog"></div></div>
        <p class="hint" id="qztxt">0 / 0 réponses reçues</p>
        <button id="qzSkipBtn" class="secondary">⏭️ Révéler maintenant</button>
      </div>`;
    startMiscTimer('miscTimer', data.deadline);
    document.getElementById('qzSkipBtn').onclick = () => hostAction('skipPhase');
  } else if (data.phase === 'results') {
    const teamsHtml = data.teams ? `<div class="admin-section"><h2>Classement équipes</h2><div class="player-grid">${data.teams.map(t => `<div class="player-chip">${t.rank ? rankLabel(t.rank, data.teams) + ' · ' : ''}${t.name} : ${t.score} pts</div>`).join('')}</div></div>` : '';
    app.innerHTML = `
      <div class="logo small title-font">PARTY CLASH</div>
      ${roundBadge(`Résultats — ${data.themeName}`)}
      <div class="card wide">
        <p class="hint">Manche ${data.round} / ${data.totalRounds}</p>
        ${teamsHtml}
        <div class="admin-section"><h2>Classement général</h2>
          <div class="player-grid">${data.gains.map(g => `<div class="player-chip">${g.rank ? rankLabel(g.rank, data.gains) + ' · ' : ''}${g.name} : ${g.total} pts ${g.gained ? `(+${g.gained})` : ''}</div>`).join('')}</div>
        </div>
        <button id="qzNextRoundBtn" class="green">➡️ Manche suivante</button>
      </div>`;
    document.getElementById('qzNextRoundBtn').onclick = () => hostAction('nextRound');
  }
}

// Bandeau sous le minuteur : type de question (hors QCM classique) et mode de points.
function qzTypeHint(data) {
  const v = data.view || { type: 'qcm' };
  const parts = [];
  if (v.type !== 'qcm' || v.multiple) parts.push(v.multiple ? 'QCM — plusieurs bonnes réponses' : v.typeLabel);
  if (data.speedScoring === false) parts.push('⚖️ Points fixes (sans rapidité)');
  return parts.length ? `<p class="hint">${parts.join(' · ')}</p>` : '';
}

// Corps de la question sur l'écran projeté, selon le type (jamais la réponse).
function qzQuestionBody(data) {
  const v = data.view || { type: 'qcm', choices: data.choices };
  const cards = (list, idPrefix) => `<div class="matchup" style="flex-wrap:wrap">${list}</div>`;
  if (v.type === 'qcm' || v.type === 'vrai_faux') {
    return cards(v.choices.map((c, i) => `<div class="answer-card" id="qzc${i}" style="width:220px">${v.type === 'qcm' ? String.fromCharCode(65 + i) + '. ' : ''}${c}</div>`).join(''));
  }
  if (v.type === 'texte_libre') return `<p style="font-size:1.2rem">✍️ Écrivez votre réponse sur votre téléphone</p>`;
  if (v.type === 'curseur') return `<p style="font-size:1.2rem">🎚️ Placez le curseur entre <b>${v.min}</b> et <b>${v.max}</b>${v.unit ? ' ' + v.unit : ''}</p>`;
  if (v.type === 'puzzle') {
    return `<p class="hint">Remettez dans l'ordre :</p>` + cards(v.items.map(it => `<div class="answer-card" style="width:220px">${it.text}</div>`).join(''));
  }
  if (v.type === 'association') {
    return `<p class="hint">Associez chaque élément :</p>
      <div class="matchup" style="align-items:flex-start;gap:24px">
        <div>${v.lefts.map(l => `<div class="answer-card" style="width:220px;margin:6px 0">${l.text}</div>`).join('')}</div>
        <div>${v.rights.map(r => `<div class="answer-card" style="width:220px;margin:6px 0">${r.text}</div>`).join('')}</div>
      </div>`;
  }
  return '';
}

function escHtml(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// Libellé de rang avec ex aequo : "1er", "2e ex aequo"…
function rankLabel(rank, list) {
  const tied = list.filter(x => x.rank === rank).length > 1;
  return `${rank === 1 ? '1er' : rank + 'e'}${tied ? ' ex aequo' : ''}`;
}

function updateQuizduel(data) {
  if (data.kind === 'draftProgress') {
    const bar = document.getElementById('qzdprog'), txt = document.getElementById('qzdtxt');
    if (bar) { bar.style.width = Math.round(data.received / data.expected * 100) + '%'; txt.textContent = `${data.received} / ${data.expected} ont choisi`; }
  } else if (data.kind === 'progress') {
    const bar = document.getElementById('qzprog'), txt = document.getElementById('qztxt');
    if (bar) { bar.style.width = Math.round(data.received / data.expected * 100) + '%'; txt.textContent = `${data.received} / ${data.expected} réponses reçues`; }
  } else if (data.kind === 'votes') {
    const el = document.getElementById('qzVotes');
    if (el) el.innerHTML = `Avis sur la question : <b>👍 ${data.up}</b> · <b>👎 ${data.down}</b>`;
  }
}

function revealQuizduel(data) {
  clearInterval(miscTimerInterval);
  const good = data.correctIndexes || (data.correct !== null && data.correct !== undefined ? [data.correct] : []);
  good.forEach(i => {
    const el = document.getElementById('qzc' + i);
    if (el) { el.style.borderColor = 'var(--teal)'; el.style.borderWidth = '4px'; el.style.borderStyle = 'solid'; }
  });
  if (data.results.some(r => r.correct)) confetti(30);
  const card = document.querySelector('.card');
  const skipBtn = document.getElementById('qzSkipBtn');
  if (skipBtn) skipBtn.remove();
  const div = document.createElement('div');
  div.style.marginTop = '16px';
  const teamsHtml = data.teams ? `<p style="margin-top:10px"><b>Équipes :</b></p><div class="player-grid">${data.teams.map(t => `<div class="player-chip">${t.name} : ${t.score} pts</div>`).join('')}</div>` : '';
  // Bonne réponse en clair (indispensable pour texte libre, curseur, puzzle, association) + gains de chacun
  const answerHtml = data.answerDisplay && !(data.questionType === 'qcm' && good.length === 1) && data.questionType !== 'vrai_faux'
    ? `<p style="font-size:1.2rem">✅ <b>Réponse :</b> ${escHtml(data.answerDisplay)}</p>` : '';
  const gainsHtml = `<div class="player-grid">${data.results.filter(r => r.answered).map(r =>
    `<div class="pill">${r.correct ? '✅' : r.partial ? '🟡' : '❌'} ${escHtml(r.name)}${r.answer ? ` — ${escHtml(r.answer)}` : ''} : +${r.points}</div>`).join('')}</div>`;
  const votesHtml = data.questionVotes ? '<p id="qzVotes" class="hint" style="font-size:1.05rem">Votez sur vos téléphones : cette question était-elle bonne ? 👍 / 👎</p>' : '';
  div.innerHTML = `${answerHtml}${gainsHtml}${votesHtml}<p><b>Score général :</b></p><div class="player-grid">${scorePills(data.scores)}</div>${teamsHtml}`;
  card.appendChild(div);
  const isLast = data.questionIndex >= data.totalQuestions - 1;
  addButton('secondary', isLast ? '📊 Voir les résultats de la manche' : '➡️ Question suivante', () => hostAction('next'));
}

// ============================================================
// TÊTE EN L'AIR (Heads Up)
// ============================================================
let huTimerInterval = null;
let huTimeLeft = 0;

function renderHeadsup(data) {
  if (data.phase === 'ready') {
    app.innerHTML = `
      <div class="logo small title-font">PARTY CLASH</div>
      ${roundBadge('Tête en l\'air — préparation')}
      <div class="card wide">
        <p style="font-size:1.2rem">Les noms viennent uniquement du paquet choisi (ajout de noms perso désactivé).</p>
        <button id="startTurnsBtn" class="green">Commencer les tours ▶</button>
      </div>`;
    document.getElementById('startTurnsBtn').onclick = () => hostAction('startTurns');
  } else if (data.phase === 'collect') {
    app.innerHTML = `
      <div class="logo small title-font">PARTY CLASH</div>
      ${roundBadge('Tête en l\'air — préparation')}
      <div class="card wide">
        <p style="font-size:1.2rem">📱 Chaque joueur propose 1 à 2 noms sur son téléphone (perso, ça pimente le jeu !)</p>
        <div class="progress-wrap"><div class="progress-bar" id="hucollectprog"></div></div>
        <p class="hint" id="hucollecttxt">0 / 0 ont proposé des noms</p>
        <button id="startTurnsBtn" class="green">Commencer les tours ▶</button>
      </div>`;
    document.getElementById('startTurnsBtn').onclick = () => hostAction('startTurns');
  } else if (data.phase === 'turn') {
    app.innerHTML = `
      <div class="logo small title-font">PARTY CLASH</div>
      ${roundBadge('Tête en l\'air')}
      <div class="card wide">
        <p style="font-size:1.4rem">🤳 <b>${data.currentPlayerName}</b>, mets ton téléphone sur ton front !</p>
        <div class="timer-ring" id="huTimer">${data.duration}</div>
        <p class="hint">Les autres donnent des indices à l'oral.</p>
        <div id="huScoreFeed" class="hint" style="min-height:24px"></div>
        <div class="matchup">
          <button class="green" id="huCorrect">✅ Trouvé !</button>
          <button class="secondary" id="huSkip">⏭️ Passer</button>
        </div>
      </div>`;
    document.getElementById('huCorrect').onclick = () => hostAction('markResult', { result: 'correct' });
    document.getElementById('huSkip').onclick = () => hostAction('markResult', { result: 'skip' });
    startHuTimer(data.duration);
  }
}

function startHuTimer(duration) {
  clearInterval(huTimerInterval);
  huTimeLeft = duration;
  const ring = document.getElementById('huTimer');
  huTimerInterval = setInterval(() => {
    huTimeLeft--;
    const r = document.getElementById('huTimer');
    if (r) {
      r.textContent = huTimeLeft;
      if (huTimeLeft <= 10) r.classList.add('low');
    }
    if (huTimeLeft <= 0) {
      clearInterval(huTimerInterval);
      hostAction('endTurn');
    }
  }, 1000);
}

function updateHeadsup(data) {
  if (data.kind === 'collectProgress') {
    const bar = document.getElementById('hucollectprog'), txt = document.getElementById('hucollecttxt');
    if (bar) { bar.style.width = Math.round(data.received / data.expected * 100) + '%'; txt.textContent = `${data.received} / ${data.expected} ont proposé des noms`; }
  } else if (data.kind === 'scoreUpdate') {
    const feed = document.getElementById('huScoreFeed');
    if (feed) feed.textContent = `${data.result === 'correct' ? '✅' : '⏭️'} "${data.lastWord}" — ${data.correctCount} trouvé(s) sur ce tour`;
  } else if (data.kind === 'turnEnded') {
    clearInterval(huTimerInterval);
    confetti(20);
    app.innerHTML = `
      <div class="logo small title-font">PARTY CLASH</div>
      <div class="card wide">
        <p style="font-size:1.4rem">🎉 <b>${data.playerName}</b> a trouvé <b>${data.correctCount}</b> mot(s) !</p>
        <div class="player-grid">${scorePills(data.scores)}</div>
        <p class="hint">Tour suivant dans un instant…</p>
      </div>`;
  }
}

// ============================================================
// DESSINE & PASSE (Telestrations)
// ============================================================
function renderDrawchain(data) {
  app.innerHTML = `
    <div class="logo small title-font">PARTY CLASH</div>
    ${roundBadge(`Dessine & Passe — Étape ${data.pass} / ${data.total}`)}
    <div class="card wide">
      <div class="timer-ring" id="miscTimer">--:--</div>
      <p style="font-size:1.3rem">${data.taskType === 'draw' ? '🎨 Tout le monde dessine en secret…' : '🔎 Tout le monde devine en secret…'}</p>
      <div class="progress-wrap"><div class="progress-bar" id="dcprog"></div></div>
      <p class="hint" id="dctxt">0 / 0</p>
      <button id="dcSkipBtn" class="secondary">⏭️ Passer maintenant</button>
    </div>`;
  startMiscTimer('miscTimer', data.deadline);
  document.getElementById('dcSkipBtn').onclick = () => hostAction('skipPhase');
}

function updateDrawchain(data) {
  if (data.kind === 'progress') {
    const bar = document.getElementById('dcprog'), txt = document.getElementById('dctxt');
    if (bar) { bar.style.width = Math.round(data.received / data.expected * 100) + '%'; txt.textContent = `${data.received} / ${data.expected}`; }
  }
}

function revealDrawchain(data) {
  let bookIdx = 0, stepIdx = 0;
  const books = data.books;

  function renderStep() {
    const book = books[bookIdx];
    const entry = book.entries[stepIdx];
    const isLast = bookIdx === books.length - 1 && stepIdx === book.entries.length - 1;
    let content;
    if (entry.type === 'word') content = `<div class="prompt-box">Mot de départ : ${entry.content}</div>`;
    else if (entry.type === 'draw') content = `<img src="${entry.content}" alt="dessin">`;
    else content = `<div class="prompt-box">💬 ${entry.content || '(aucune réponse)'}</div>`;

    app.innerHTML = `
      <div class="logo small title-font">PARTY CLASH</div>
      ${roundBadge(`Chaîne de ${book.ownerName} — étape ${stepIdx + 1}/${book.entries.length}`)}
      <div class="card wide">
        <div class="reveal-strip">${content}</div>
        <p class="hint">par ${entry.by}</p>
        <button id="dcNextBtn" class="secondary">${isLast ? (bookIdx === books.length - 1 ? '🏁 Terminer' : 'Chaîne suivante ➡️') : 'Étape suivante ➡️'}</button>
      </div>`;

    document.getElementById('dcNextBtn').onclick = () => {
      stepIdx++;
      if (stepIdx >= book.entries.length) {
        bookIdx++;
        stepIdx = 0;
        if (bookIdx >= books.length) {
          const card = document.querySelector('.card');
          card.innerHTML = `<div class="player-grid">${scorePills(data.scores)}</div>`;
          addButton('secondary', '🏁 Terminer le jeu', () => hostAction('finish'));
          return;
        }
      }
      renderStep();
    };
  }
  renderStep();
}

// ============================================================
// CONTEUR (Dixit-like)
// ============================================================
function cardHtml(id, extraClass, label) {
  return `<div class="game-card ${extraClass || ''}" data-cid="${id}">${PartyCards.cardSVG(id, 150)}${label ? `<div class="card-owner-tag">${label}</div>` : ''}</div>`;
}

function renderDixit(data) {
  if (data.phase === 'clue') {
    app.innerHTML = `
      <div class="logo small title-font">PARTY CLASH</div>
      ${roundBadge(`Conteur — Manche ${data.round} / ${data.total}`)}
      <div class="card wide">
        <div class="timer-ring" id="miscTimer">--:--</div>
        <p style="font-size:1.3rem">🎙️ <b>${data.storytellerName}</b> choisit une carte et donne un indice mystérieux…</p>
        <button id="dxSkipBtn" class="secondary">⏭️ Passer maintenant</button>
      </div>`;
    startMiscTimer('miscTimer', data.deadline);
    document.getElementById('dxSkipBtn').onclick = () => hostAction('skipPhase');
  } else if (data.phase === 'choose') {
    app.innerHTML = `
      <div class="logo small title-font">PARTY CLASH</div>
      ${roundBadge('Conteur')}
      <div class="card wide">
        <div class="timer-ring" id="miscTimer">--:--</div>
        <div class="prompt-box">💭 Indice : "${data.clue}"</div>
        <p class="hint">📱 Chacun choisit sur son téléphone la carte qui correspond le mieux…</p>
        <div class="progress-wrap"><div class="progress-bar" id="dxprog"></div></div>
        <p class="hint" id="dxtxt"></p>
        <button id="dxSkipBtn" class="secondary">⏭️ Passer maintenant</button>
      </div>`;
    startMiscTimer('miscTimer', data.deadline);
    document.getElementById('dxSkipBtn').onclick = () => hostAction('skipPhase');
  } else if (data.phase === 'vote') {
    app.innerHTML = `
      <div class="logo small title-font">PARTY CLASH</div>
      ${roundBadge('Conteur — vote')}
      <div class="card wide">
        <div class="timer-ring" id="miscTimer">--:--</div>
        <div class="prompt-box">💭 Indice : "${data.clue}"</div>
        <p class="hint">📱 Votez pour la carte du conteur (pas la vôtre) !</p>
        <div class="card-grid">${data.cards.map(id => cardHtml(id, 'large')).join('')}</div>
        <div class="progress-wrap"><div class="progress-bar" id="dxvprog"></div></div>
        <p class="hint" id="dxvtxt"></p>
        <button id="dxSkipBtn" class="secondary">⏭️ Résultats maintenant</button>
      </div>`;
    startMiscTimer('miscTimer', data.deadline);
    document.getElementById('dxSkipBtn').onclick = () => hostAction('skipPhase');
  }
}

function updateDixit(data) {
  if (data.kind === 'chooseProgress') {
    const bar = document.getElementById('dxprog'), txt = document.getElementById('dxtxt');
    if (bar) { bar.style.width = Math.round(data.received / data.expected * 100) + '%'; txt.textContent = `${data.received} / ${data.expected}`; }
  } else if (data.kind === 'voteProgress') {
    const bar = document.getElementById('dxvprog'), txt = document.getElementById('dxvtxt');
    if (bar) { bar.style.width = Math.round(data.received / data.expected * 100) + '%'; txt.textContent = `${data.received} / ${data.expected}`; }
  }
}

function revealDixit(data) {
  confetti(30);
  const grid = data.cards.map(c => cardHtml(c.cardId, c.isStorytellerCard ? 'selected' : '', `${c.ownerName}${c.voters.length ? ' — voté par ' + c.voters.join(', ') : ''}`)).join('');
  app.innerHTML = `
    <div class="logo small title-font">PARTY CLASH</div>
    ${roundBadge('Conteur — révélation')}
    <div class="card wide">
      <div class="prompt-box">💭 Indice : "${data.clue}"</div>
      <div class="card-grid">${grid}</div>
      <div class="player-grid" style="margin-top:16px">${scorePills(data.scores)}</div>
      <button id="dxNextBtn" class="secondary">➡️ Manche suivante</button>
    </div>`;
  document.getElementById('dxNextBtn').onclick = () => hostAction('next');
}

// ============================================================
// TIME'S UP
// ============================================================
function tuEsc(v) {
  return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
let tuNoScore = false;
function tuScores(teams) {
  return `<div class="player-grid">${(teams || []).map(t => `<div class="player-chip">${tuEsc(t.name)} : ${tuNoScore ? `${t.found || 0} trouvé(s)` : `${t.score} pts`}</div>`).join('')}</div>`;
}

function renderTimesup(data) {
  tuNoScore = !!data.noScore;
  if (data.phase === 'collect') {
    app.innerHTML = `
      <div class="logo small title-font">PARTY CLASH</div>
      ${roundBadge('Time\'s Up — préparation')}
      <div class="card wide">
        <p style="font-size:1.2rem">📱 Chaque joueur propose 1 à 2 mots sur son téléphone…</p>
        <p class="hint">Astuce : « Climatisation : refroidir, ventiler » ajoute des mots interdits.</p>
        <div class="progress-wrap"><div class="progress-bar" id="tucollectprog"></div></div>
        <p class="hint" id="tucollecttxt">0 / 0 ont proposé des mots</p>
        <button id="tuTeamsBtn" class="green">Former les équipes ▶</button>
      </div>`;
    document.getElementById('tuTeamsBtn').onclick = () => hostAction('startTeams');
  } else if (data.phase === 'teams') {
    const teamsHtml = data.teams.map(t => `
      <div class="admin-section" style="text-align:left">
        <h2>${tuEsc(t.name)}</h2>
        <div class="player-grid">${t.members.map(m => `<div class="player-chip">${tuEsc(m)}</div>`).join('')}</div>
      </div>`).join('');
    const controllerPicker = data.controllerMode === 'single' && data.players && data.players.length
      ? `<p class="hint">🤳 Manette unique tenue par :
          <select id="tuController" style="margin-left:8px">${data.players.map(p => `<option value="${tuEsc(p.id)}" ${p.name === data.controllerName ? 'selected' : ''}>${tuEsc(p.name)}</option>`).join('')}</select></p>`
      : (data.controllerMode === 'single' ? `<p class="hint">🤳 Manette unique tenue par : <b>${tuEsc(data.controllerName)}</b></p>`
        : data.local ? '<p class="hint">📺 Partie sur cet écran : chacun fait deviner à son tour, la carte s\'affiche ici.</p>'
        : '<p class="hint">Chaque joueur décrit à son tour sur son propre téléphone.</p>');
    app.innerHTML = `
      <div class="logo small title-font">PARTY CLASH</div>
      ${roundBadge('Time\'s Up — équipes')}
      <div class="card wide">
        ${teamsHtml}
        ${controllerPicker}
        <div class="toolbar">
          <button class="secondary" id="tuReshuffleBtn">🔀 Mélanger les équipes</button>
          <button class="green" id="tuStartBtn">Lancer la partie 🎉</button>
        </div>
      </div>`;
    const sel = document.getElementById('tuController');
    if (sel) sel.onchange = () => hostAction('setController', { playerId: sel.value });
    document.getElementById('tuReshuffleBtn').onclick = () => hostAction('reshuffleTeams');
    document.getElementById('tuStartBtn').onclick = () => hostAction('startGame');
  } else if (data.phase === 'roundIntro' || data.phase === 'turnReady') {
    const who = data.controllerMode === 'local' && data.describerName
      ? `<b>${tuEsc(data.describerName)}</b> (${tuEsc(data.teamName)}) fait deviner — les autres, ne regardez pas l'écran !`
      : data.controllerMode === 'perPlayer' && data.describerName
      ? `<b>${tuEsc(data.describerName)}</b> (${tuEsc(data.teamName)}) prend le téléphone`
      : `<b>${tuEsc(data.teamName)}</b> joue (manette unique)`;
    app.innerHTML = `
      ${data.phase === 'roundIntro' ? `<div class="logo title-font">${tuEsc(data.roundLabel)}</div>` : `<div class="logo small title-font">PARTY CLASH</div>${roundBadge(data.roundLabel)}`}
      <div class="card wide">
        <p style="font-size:1.2rem">Manche ${data.roundIndex + 1} / ${data.totalRounds}${data.phase === 'turnReady' ? ` — ${data.remaining} mot(s) restant(s)` : ''}</p>
        ${data.showForbidden ? '<p class="hint">🚫 Mots interdits actifs : les prononcer coûte 5 points et la carte repart dans la pioche.</p>' : ''}
        <p style="font-size:1.3rem">🎯 ${who}</p>
        ${tuScores(data.teams)}
        <button id="tuBeginBtn" class="green" style="margin-top:16px">${data.phase === 'turnReady' ? `🔁 Passer la main à ${tuEsc(data.describerName || data.teamName)} ▶` : 'C\'est parti ▶'}</button>
        ${data.local ? '' : '<p class="hint">Le décrivant peut aussi lancer le chrono depuis son téléphone.</p>'}
      </div>`;
    document.getElementById('tuBeginBtn').onclick = () => hostAction('beginTurn');
  } else if (data.phase === 'turn') {
    app.innerHTML = `
      <div class="logo small title-font">PARTY CLASH</div>
      ${roundBadge(data.roundLabel)}
      <div class="card wide">
        <p style="font-size:1.3rem">🎯 Au tour de <b>${tuEsc(data.teamName)}</b>${data.controllerMode !== 'single' ? ` — <b>${tuEsc(data.describerName)}</b> décrit !` : ' (manette unique)'}</p>
        <div class="timer-ring" id="miscTimer">--:--</div>
        <div class="progress-wrap" style="height:18px"><div class="progress-bar" id="tuTimeBar" style="width:100%;transition:width 1s linear,background .3s"></div></div>
        ${data.hostSeesCard ? '<div id="tuCard"></div>' : ''}
        <p class="hint" id="tuRemaining">Mots restants dans le paquet : ${data.remaining}</p>
        <div id="tuScores">${tuScores(data.teams)}</div>
        <div id="tuFeed" class="hint" style="min-height:24px"></div>
        <button class="secondary" id="tuSkipBtn">⏭️ Fin du tour maintenant</button>
      </div>`;
    startMiscTimer('miscTimer', data.deadline);
    startTuBar('tuTimeBar', data.deadline, data.duration);
    document.getElementById('tuSkipBtn').onclick = () => hostAction('skipPhase');
  }
}

// Barre de chargement du chrono : se vide pendant le tour, passe à l'orange puis au rouge.
let tuBarInterval = null;
function startTuBar(id, deadline, duration) {
  clearInterval(tuBarInterval);
  if (!deadline || !duration) return;
  const tick = () => {
    const el = document.getElementById(id);
    if (!el) { clearInterval(tuBarInterval); return; }
    const ratio = Math.max(0, Math.min(1, (deadline - Date.now()) / (duration * 1000)));
    el.style.width = (ratio * 100) + '%';
    el.style.background = ratio > 0.5 ? '' : ratio > 0.2 ? '#ffb703' : '#e63946';
  };
  tick();
  tuBarInterval = setInterval(tick, 250);
}

// Carte affichée sur l'écran hôte (partie sur un seul écran / manette unique)
function revealTimesup(data) {
  if (data.kind !== 'card') return;
  const el = document.getElementById('tuCard');
  if (!el) return;
  const forbidden = data.forbidden || [];
  const hint = data.roundType === 'oneword' ? '☝️ Un seul mot !' : data.roundType === 'mime' ? '🤫 Mime uniquement !' : '🗣️ Décris librement';
  el.innerHTML = `
    <div style="background:var(--pink);border-radius:18px;padding:18px;margin:12px 0">
      <p class="hint" style="margin:0">${hint}</p>
      <div class="big-word" style="font-size:3rem;word-break:break-word">${tuEsc(data.word)}</div>
      ${forbidden.length ? `<div style="margin-top:8px"><b>🚫 Mots interdits</b><div style="display:flex;flex-wrap:wrap;gap:6px;justify-content:center;margin-top:6px">${forbidden.map(f => `<span class="pill" style="margin:0;text-decoration:line-through">${tuEsc(f)}</span>`).join('')}</div></div>` : ''}
      <div class="toolbar" style="justify-content:center">
        <button class="green" id="tuHCorrect">✅ Trouvé !</button>
        <button class="secondary" id="tuHSkip">⏭️ Passer</button>
        ${forbidden.length ? `<button id="tuHTaboo" style="background:#e63946;box-shadow:0 4px 0 #a12630">🚫 Mot interdit dit</button>` : ''}
      </div>
    </div>`;
  const send = (result) => {
    el.querySelectorAll('button').forEach(b => { b.disabled = true; });
    hostAction('hostMark', { result, cardId: data.cardId });
  };
  document.getElementById('tuHCorrect').onclick = () => send('correct');
  document.getElementById('tuHSkip').onclick = () => send('skip');
  const tb = document.getElementById('tuHTaboo');
  if (tb) tb.onclick = () => send('taboo');
}

function updateTimesup(data) {
  if (data.kind === 'collectProgress') {
    const bar = document.getElementById('tucollectprog'), txt = document.getElementById('tucollecttxt');
    if (bar && data.expected) { bar.style.width = Math.min(100, Math.round(data.received / data.expected * 100)) + '%'; txt.textContent = `${data.received} / ${data.expected} ont proposé des mots`; }
  } else if (data.kind === 'scoreUpdate') {
    const feed = document.getElementById('tuFeed');
    const icon = data.result === 'correct' ? '✅' : data.result === 'taboo' ? (tuNoScore ? '🚫 Mot interdit !' : '🚫 Mot interdit ! −5 pts —') : '⏭️';
    // Le mot n'est affiché qu'une fois trouvé (sinon il resterait visible pour la suite).
    const word = data.result === 'correct' ? `"${tuEsc(data.lastWord)}"` : 'carte remise dans la pioche';
    if (feed) feed.innerHTML = `${icon} ${word} — ${data.turnCorrectCount} trouvé(s) sur ce tour`;
    const rem = document.getElementById('tuRemaining');
    if (rem) rem.textContent = `Mots restants dans le paquet : ${data.remaining}`;
    const sc = document.getElementById('tuScores');
    if (sc && data.teams) sc.innerHTML = tuScores(data.teams);
  } else if (data.kind === 'turnEnded') {
    clearInterval(miscTimerInterval);
    confetti(15);
  }
}

// ============================================================
// BLANC-MANGER COCO
// ============================================================
function renderBlancmanger(data) {
  if (data.phase === 'submit') {
    app.innerHTML = `
      <div class="logo small title-font">PARTY CLASH</div>
      ${roundBadge(`Blanc-Manger Coco — Manche ${data.round} / ${data.total}`)}
      <div class="card wide">
        <p class="hint">🎙️ Juge : <b>${data.judgeName}</b></p>
        <div class="timer-ring" id="miscTimer">--:--</div>
        <div class="prompt-box">${data.blackCard}</div>
        <p class="hint">📱 Tout le monde (sauf le juge) choisit sa meilleure carte…</p>
        <div class="progress-wrap"><div class="progress-bar" id="bmprog"></div></div>
        <p class="hint" id="bmtxt"></p>
        <button id="bmSkipBtn" class="secondary">⏭️ Passer maintenant</button>
      </div>`;
    startMiscTimer('miscTimer', data.deadline);
    document.getElementById('bmSkipBtn').onclick = () => hostAction('skipPhase');
  } else if (data.phase === 'judge') {
    app.innerHTML = `
      <div class="logo small title-font">PARTY CLASH</div>
      ${roundBadge('Blanc-Manger Coco — le juge choisit')}
      <div class="card wide">
        <div class="timer-ring" id="miscTimer">--:--</div>
        <div class="prompt-box">${data.blackCard}</div>
        <p class="hint">🎙️ <b>${data.judgeName}</b> choisit la carte la plus drôle sur son téléphone…</p>
        <div class="card-grid">${data.cards.map(c => `<div class="answer-card" style="width:220px">${c}</div>`).join('')}</div>
      </div>`;
    startMiscTimer('miscTimer', data.deadline);
  }
}

function updateBlancmanger(data) {
  if (data.kind === 'submitProgress') {
    const bar = document.getElementById('bmprog'), txt = document.getElementById('bmtxt');
    if (bar) { bar.style.width = Math.round(data.received / data.expected * 100) + '%'; txt.textContent = `${data.received} / ${data.expected} cartes reçues`; }
  }
}

function revealBlancmanger(data) {
  clearInterval(miscTimerInterval);
  confetti(40);
  const cardsHtml = data.cards.map(c => `
    <div class="answer-card" style="width:220px${c.isWinner ? ';border-color:var(--teal);border-width:4px;border-style:solid' : ''}">
      ${c.text}<div class="card-owner-tag">${c.ownerName}${c.isWinner ? ' 🏆' : ''}</div>
    </div>`).join('');
  app.innerHTML = `
    <div class="logo small title-font">PARTY CLASH</div>
    ${roundBadge('Blanc-Manger Coco — révélation')}
    <div class="card wide">
      <div class="prompt-box">${data.blackCard}</div>
      <p style="font-size:1.2rem">🏆 <b>${data.winnerName}</b> remporte la manche avec :</p>
      <div class="matchup">${cardsHtml}</div>
      <div class="player-grid" style="margin-top:16px">${scorePills(data.scores)}</div>
      <button id="bmNextBtn" class="secondary">➡️ Manche suivante</button>
    </div>`;
  document.getElementById('bmNextBtn').onclick = () => hostAction('next');
}
