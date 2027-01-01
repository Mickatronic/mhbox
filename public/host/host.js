const socket = io();
// Bruitages discrets de l'écran TV (avancement de la partie) : voir /shared/sfx.js.
if (window.HVSfx) HVSfx.attach(socket);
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

// Écran TV (/tv) : même affichage que l'hôte, en lecture seule (aucune action envoyée).
const TV_MODE = location.pathname.replace(/\/+$/, '') === '/tv';
const TV_KEY = 'hvlt_tv_code';
if (TV_MODE) document.body.classList.add('tv-view');

// ---- Ambiance : bruitages et animations ----
// L'hôte choisit (réglages + boutons en bas à droite) ; le serveur relaie le choix à la TV et
// aux téléphones (événement room:prefs). Mémorisé sur l'appareil de l'hôte.
const PREFS_KEY = 'hvlt_prefs';
let ambiance = (() => { try { return { sound: true, anim: true, confetti: true, ...JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') }; } catch { return { sound: true, anim: true, confetti: true }; } })();
function applyAmbiance() {
  document.body.classList.toggle('no-anim', !ambiance.anim);
  if (window.HVSfx) HVSfx.setEnabled(ambiance.sound);
  const s = document.getElementById('ambSound'), a = document.getElementById('ambAnim'), c = document.getElementById('ambConfetti');
  if (c) { c.textContent = '🎉'; c.title = ambiance.confetti ? 'Couper les confettis' : 'Activer les confettis'; c.classList.toggle('off', !ambiance.confetti); }
  if (!ambiance.anim || !ambiance.confetti) document.querySelectorAll('.confetti').forEach(el => el.remove());
  if (s) { s.textContent = ambiance.sound ? '🔊' : '🔇'; s.title = ambiance.sound ? 'Couper les bruitages' : 'Activer les bruitages'; s.classList.toggle('off', !ambiance.sound); }
  if (a) { a.textContent = '✨'; a.title = ambiance.anim ? 'Couper les animations' : 'Activer les animations'; a.classList.toggle('off', !ambiance.anim); }
  document.querySelectorAll('[data-amb]').forEach(el => { el.checked = !!ambiance[el.dataset.amb]; });
}
function setAmbiance(key, on) {
  ambiance[key] = on;
  localStorage.setItem(PREFS_KEY, JSON.stringify(ambiance));
  applyAmbiance();
  if (key === 'sound' && on && window.HVSfx) HVSfx.play('next');
  if (roomCode && !TV_MODE) socket.emit('host:prefs', { code: roomCode, [key]: on });
}
function pushAmbiance() { if (roomCode && !TV_MODE) socket.emit('host:prefs', { code: roomCode, sound: ambiance.sound, anim: ambiance.anim, confetti: ambiance.confetti }); }
function ambianceButtons() {
  if (TV_MODE || document.getElementById('ambBar')) return;
  const bar = document.createElement('div');
  bar.id = 'ambBar'; bar.className = 'amb-bar';
  bar.innerHTML = '<button id="ambSound" class="amb-btn"></button><button id="ambAnim" class="amb-btn"></button><button id="ambConfetti" class="amb-btn"></button>';
  document.body.appendChild(bar);
  document.getElementById('ambConfetti').onclick = () => setAmbiance('confetti', !ambiance.confetti);
  document.getElementById('ambSound').onclick = () => setAmbiance('sound', !ambiance.sound);
  document.getElementById('ambAnim').onclick = () => setAmbiance('anim', !ambiance.anim);
  applyAmbiance();
}
function ambianceBlock() {
  return `<details class="settings-group"><summary>🎛️ Ambiance de l'écran TV</summary>
    <div class="opt-block">
      <label class="switch-row"><input type="checkbox" data-amb="sound" ${ambiance.sound ? 'checked' : ''} onchange="setAmbiance('sound', this.checked)"><span>🔊 Bruitages<small>Petits sons discrets aux moments clés (réponses reçues, révélation, fin du chrono…).</small></span></label>
      <label class="switch-row"><input type="checkbox" data-amb="anim" ${ambiance.anim ? 'checked' : ''} onchange="setAmbiance('anim', this.checked)"><span>✨ Animations<small>Apparitions en douceur, halo sur la bonne réponse, lettres qui glissent… (TV et téléphones).</small></span></label>
      <label class="switch-row"><input type="checkbox" data-amb="confetti" ${ambiance.confetti ? 'checked' : ''} onchange="setAmbiance('confetti', this.checked)"><span>🎉 Confettis<small>Pluie de confettis sur les podiums et fins de jeu (coupés aussi si les animations sont coupées).</small></span></label>
      <p class="hint">Modifiable à tout moment avec les boutons 🔊, ✨ et 🎉 en bas à droite.</p>
    </div></details>`;
}
socket.on('room:prefs', (p) => {
  if (!p) return;
  if (TV_MODE) { ambiance = { ...ambiance, ...p }; applyAmbiance(); }
});
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => { applyAmbiance(); ambianceButtons(); }); else { applyAmbiance(); ambianceButtons(); }

function hostAction(action, payload) {
  if (TV_MODE) return;
  socket.emit('host:action', { code: roomCode, action, payload: payload || {} });
}

function confetti(n = 60) {
  if (!ambiance.anim || ambiance.confetti === false) return; // option 🎉 (ou animations coupées)
  const colors = ['#E8B84A', '#F6D98C', '#F4EFE3', '#9C7322', '#4A7DFF'];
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
  if (TV_MODE) return tvBoot();
  if (window.HVApps) HVApps.mountNav({ label: 'Écran de soirée' });
  api('/session').then(({ authenticated }) => authenticated ? afterAuth() : renderLogin());
}

function renderLogin(error) {
  app.innerHTML = `
    <div class="logo"><span class="hv-mark"><b>HV</b></span><span class="hv-word"><strong>HVLT</strong><small>Party</small></span></div>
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
socket.on('connect', () => { if (TV_MODE) { if (roomCode) tvJoin(roomCode, true); } else if (authOk) attemptResume(); });

// ============================================================
// ÉCRAN TV (/tv?code=ABCD) : à ouvrir sur le navigateur de la box, d'une TV connectée…
// La soirée se crée et se pilote depuis /host (PC, téléphone) ; la TV suit en direct.
// ============================================================
function tvBoot() {
  document.title = 'HVLT Party — Écran TV';
  const fromUrl = (new URLSearchParams(location.search).get('code') || '').trim().toUpperCase();
  const saved = localStorage.getItem(TV_KEY) || '';
  if (fromUrl || saved) tvJoin(fromUrl || saved, false);
  else renderTvCode();
}

function renderTvCode(error) {
  roomCode = null;
  document.body.classList.remove('hv-ingame');
  app.innerHTML = `
    <div class="logo"><span class="hv-mark"><b>HV</b></span><span class="hv-word"><strong>HVLT</strong><small>Party</small></span></div>
    <div class="card tv-code-card">
      <h2 style="margin-top:0">📺 Écran TV</h2>
      <p>Tape le code à 4 lettres affiché sur l'écran de l'hôte :</p>
      <input type="text" id="tvCode" maxlength="4" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="ABCD" class="tv-code-input">
      <button id="tvGo" class="green tv-keep">Afficher la soirée</button>
      ${error ? `<p class="error-msg">${escHtml(error)}</p>` : ''}
      <p class="hint">La soirée se crée et se pilote depuis <b>${location.host}/host</b> ; cet écran suit en direct.</p>
    </div>`;
  const input = document.getElementById('tvCode');
  const go = () => { const c = input.value.trim().toUpperCase(); if (c.length === 4) tvJoin(c, false); };
  document.getElementById('tvGo').onclick = go;
  input.addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
  input.focus();
}

let tvBuild = null; // version des écrans annoncée par le serveur au premier branchement
function tvJoin(code, silent) {
  socket.emit('display:join', { code }, (res) => {
    if (res && res.build) {
      // le serveur a été mis à jour pendant que la TV était ouverte : on recharge la page
      if (tvBuild && tvBuild !== res.build) { location.reload(); return; }
      tvBuild = res.build;
    }
    if (!res || res.error) {
      localStorage.removeItem(TV_KEY);
      if (!silent || !document.body.classList.contains('hv-ingame')) renderTvCode(res && res.error);
      return;
    }
    roomCode = res.code;
    localStorage.setItem(TV_KEY, res.code);
    const url = new URL(location.href); url.searchParams.set('code', res.code); history.replaceState(null, '', url.toString());
    if (res.phase === 'LOBBY') { tvGames = res.games || []; renderTvLobby(); }
    // Partie en cours : le serveur renvoie l'écran courant (game:activate / reveal / finished / party:end).
  });
}

let tvGames = [];
function renderTvLobby() {
  document.body.classList.remove('hv-ingame');
  const host = location.host;
  app.innerHTML = `
    <div class="logo"><span class="hv-mark"><b>HV</b></span><span class="hv-word"><strong>HVLT</strong><small>Party</small></span></div>
    <div class="card wide tv-lobby">
      <p class="hint" style="margin:0 0 6px;letter-spacing:3px;text-transform:uppercase;font-weight:800">Rejoindre la soirée</p>
      <p style="font-size:1.4rem;margin:0 0 14px">Sur votre téléphone, ouvrez <b style="color:var(--gold-2)">${host}</b> et tapez le code</p>
      <div class="code-box tv-big-code">${roomCode}</div>
      <div class="join-count" id="joinCount"></div>
      <div class="player-grid" id="players"></div>
      <p class="hint" style="margin-top:18px">⏳ L'hôte prépare la soirée…</p>
    </div>`;
  renderPlayers();
}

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
    pushAmbiance();
    if (res.phase === 'LOBBY') {
      // La sélection des jeux est un état client ; on la restaure depuis le brouillon local.
      const draft = loadDraft();
      if (draft) wizard = draft;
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
  const labels = ['Jeux', 'Réglages', 'Lancer'];
  return `<div class="wiz-steps">${labels.map((l, i) => {
    const n = i + 1, cls = wizard.step === n ? 'on' : wizard.step > n ? 'done' : '';
    const click = n < wizard.step || (n === 2 && wizard.selectedGames.length) || (n === 3 && wizard.selectedGames.length) ? `onclick="goStep(${n})" style="cursor:pointer"` : '';
    return `<div class="ws ${cls}" ${click}><i>${wizard.step > n ? '✓' : n}</i>${l}</div>`;
  }).join('')}</div>`;
}

function goStep(n) {
  if (n > 1 && !wizard.selectedGames.length) return;
  wizard.step = n;
  saveDraft();
  renderWizard();
  if (n === 2) refreshPacks();
}

// La partie est ouverte dès l'assistant : les joueurs rejoignent pendant que l'hôte règle la soirée.
let creatingRoom = false;
function ensureRoom() {
  if (roomCode || creatingRoom) return;
  creatingRoom = true;
  socket.emit('host:create', (res) => {
    creatingRoom = false;
    if (!res || res.error) return alert((res && res.error) || 'Impossible de créer la partie');
    roomCode = res.code; hostToken = res.hostToken;
    saveSession();
    pushAmbiance();
    renderWizard();
  });
}

function gameIcon(g) { const m = /^(\S+)\s+(.*)$/.exec(g.label || ''); return m && !/\w/.test(m[1]) ? m[1] : '🎲'; }
function gameName(g) { const m = /^(\S+)\s+(.*)$/.exec(g.label || ''); return m && !/\w/.test(m[1]) ? m[2] : g.label; }

// Gabarit commun : contenu de l'étape à gauche, panneau « Rejoindre » à droite.
function wizardShell(inner) {
  document.body.classList.remove('hv-ingame');
  const host = location.host;
  app.innerHTML = `
    <div class="logo small"><span class="hv-mark"><b>HV</b></span><span class="hv-word"><strong>HVLT</strong><small>Party</small></span></div>
    ${stepIndicator()}
    <div class="host-layout">
      <div class="card wide host-main">${inner}</div>
      <aside class="card join-side">
        <p class="hint" style="margin:0 0 6px;letter-spacing:2px;text-transform:uppercase;font-weight:800">Rejoindre la soirée</p>
        <p style="margin:0 0 10px">Sur votre téléphone, ouvrez<br><b style="font-size:1.25rem;color:var(--gold-2)">${host}</b></p>
        <div class="code-box">${roomCode || '····'}</div>
        <p class="hint">ou le lien direct : ${host}/?code=${roomCode || ''}</p>
        <div class="join-count" id="joinCount"></div>
        <div class="player-grid" id="players"></div>
        <div class="tv-link">📺 <b>Afficher sur la TV</b><br>Ouvrez <b>${host}/tv</b> sur le navigateur de la box ou de la TV, puis tapez le code.${roomCode ? ` <a href="/tv?code=${roomCode}" target="_blank" rel="noopener">Ouvrir ici</a>` : ''}</div>
      </aside>
    </div>`;
  renderPlayers();
}

function renderWizard() {
  ensureRoom();
  if (wizard.step === 1) renderStep1();
  else if (wizard.step === 2) renderStep2();
  else renderStep3();
}

// --- Étape 1 : choix des jeux ---
function renderStep1() {
  const tiles = availableGames.map(g => {
    const order = wizard.selectedGames.indexOf(g.type);
    return `
    <div class="game-tile ${order >= 0 ? 'selected' : ''}" onclick="toggleGame('${g.type}')">
      <div class="gt-ico">${gameIcon(g)}</div>
      <div class="gt-title">${gameName(g)}</div>
      ${g.kind ? `<div class="gt-kind">${g.kind}</div>` : ''}
      <div class="gt-desc">${g.desc}</div>
      <div class="gt-meta">👥 ${g.minPlayers || 2} joueurs min.${g.duration ? ` · ⏱️ ${g.duration}` : ''}${order >= 0 ? ` · <b>n° ${order + 1}</b> de la soirée` : ''}</div>
    </div>`;
  }).join('');
  wizardShell(`
      <div class="step-head">
        <h2>Qu'est-ce qu'on joue&nbsp;?</h2>
        <p class="hint">Touche un ou plusieurs jeux : ils seront joués dans l'ordre où tu les choisis.</p>
      </div>
      <div class="express">
        <div><b>⚡ Soirée express</b><span class="hint">Quiz Duel en pilotage automatique, tous les thèmes : tu n'as plus rien à gérer.</span></div>
        <button class="green" id="expressBtn">Lancer en 1 clic</button>
      </div>
      ${presetsBlock()}
      <div class="game-picker">${tiles}</div>
      <div class="toolbar" style="justify-content:flex-end">
        <button class="green" id="toStep2Btn" ${wizard.selectedGames.length ? '' : 'disabled'}>Suivant : réglages →</button>
      </div>`);
  document.getElementById('toStep2Btn').onclick = () => goStep(2);
  document.getElementById('expressBtn').onclick = expressParty;
  bindPresets();
}

// --- Soirées enregistrées : jeux + paquets + réglages, gardés sur cet appareil pour relancer en 1 clic ---
const PRESETS_KEY = 'partyclash_host_presets';
const PRESETS_MAX = 30;
function loadPresets() { try { const l = JSON.parse(localStorage.getItem(PRESETS_KEY) || '[]'); return Array.isArray(l) ? l : []; } catch { return []; } }
function savePresets(list) { localStorage.setItem(PRESETS_KEY, JSON.stringify(list.slice(0, PRESETS_MAX))); }
function presetSnapshot() {
  const snap = JSON.parse(JSON.stringify(wizard));
  delete snap.packsCache; delete snap.step;
  return snap;
}
function saveCurrentPreset(name) {
  name = String(name || '').trim().slice(0, 40);
  if (!name || !wizard.selectedGames.length) return false;
  const list = loadPresets().filter(x => x.name.toLowerCase() !== name.toLowerCase());
  list.unshift({ name, savedAt: Date.now(), wizard: presetSnapshot() });
  savePresets(list);
  return true;
}
function applyPreset(i) {
  const pr = loadPresets()[i];
  if (!pr) return;
  const known = new Set(availableGames.map(g => g.type));
  wizard = Object.assign({ selectedPacks: {}, tagFilters: {}, rounds: {}, answerSecondsPerQuestion: 60, voteSecondsPerQuestion: 20, gameParams: {} },
    JSON.parse(JSON.stringify(pr.wizard)), { packsCache: {}, step: 1 });
  wizard.selectedGames = (wizard.selectedGames || []).filter(t => known.has(t)); // un jeu retiré depuis ne bloque pas
  if (!wizard.selectedGames.length) return renderWizard();
  refreshPacks(); // paquets supprimés retirés, nouveaux paquets cochés
  goStep(3);
}
function presetsBlock() {
  const list = loadPresets();
  if (!list.length) return '';
  return `<div class="presets"><b>⭐ Mes soirées enregistrées</b>
    ${list.map((pr, i) => {
      const games = (pr.wizard.selectedGames || []).map(t => availableGames.find(g => g.type === t)).filter(Boolean);
      return `<div class="preset-row"><span class="pr-ico">${games.map(gameIcon).join('')}</span>
        <span class="pr-name">${escHtml(pr.name)}<small>${games.map(gameName).join(' · ') || 'jeux indisponibles'}</small></span>
        <button class="green" data-preset-load="${i}" ${games.length ? '' : 'disabled'}>▶️ Charger</button>
        <button class="secondary" data-preset-del="${i}" title="Supprimer">🗑️</button></div>`;
    }).join('')}</div>`;
}
function bindPresets() {
  app.querySelectorAll('[data-preset-load]').forEach(b => { b.onclick = () => applyPreset(Number(b.dataset.presetLoad)); });
  app.querySelectorAll('[data-preset-del]').forEach(b => {
    b.onclick = () => {
      if (!b.classList.contains('confirm')) { b.classList.add('confirm'); b.textContent = 'Supprimer ?'; return; } // 2e clic = confirmation
      const list = loadPresets(); list.splice(Number(b.dataset.presetDel), 1); savePresets(list); renderStep1();
    };
  });
}

// Soirée express : Quiz Duel, réglages par défaut (pilotage automatique), tous les paquets.
function expressParty() {
  wizard.selectedGames = ['quizduel'];
  wizard.gameParams.quizduel = Object.assign({ autoMode: true }, wizard.gameParams.quizduel || {}, { autoMode: true });
  fetch('/api/packs/quizduel').then(r => r.json()).then(packs => {
    wizard.packsCache.quizduel = packs;
    wizard.selectedPacks.quizduel = packs.map(p => p.name);
    goStep(3);
  });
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
  }).catch(() => {}))).then(() => { saveDraft(); if (wizard.step === 2 || (wizard.step === 3 && !document.getElementById("presetName"))) renderWizard(); });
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

function setParam(type, key, value, min, max) {
  const floor = min === undefined ? 5 : min;
  const parsed = parseInt(value, 10);
  let n = Math.max(floor, isNaN(parsed) ? floor : parsed);
  if (max !== undefined) n = Math.min(max, n);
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
    if (t === 'quiadit' && gp('quiadit').variant === 'celebre') return 1; // Qui a dit ça ? · célébrités : dès 1 joueur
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
    const auto = p.autoMode !== false;
    const method = p.pickerMethod || 'random';
    const methodOption = (val, label) => `<option value="${val}" ${method === val ? 'selected' : ''}>${label}</option>`;
    const num = (key, val, min, label, hint, max) => `<label class="num-row"><span>${label}${hint ? `<small>${hint}</small>` : ''}</span>
      <input type="text" inputmode="numeric" value="${val}" onchange="setParam('quizduel','${key}', this.value, ${min}${max ? ', ' + max : ''}); this.value = gp('quizduel')['${key}']"></label>`;
    const sw = (key, on, def, label, hint) => `<label class="switch-row"><input type="checkbox" ${on ? 'checked' : ''} onchange="toggleParam('quizduel','${key}', ${def})">
      <span>${label}<small>${hint}</small></span></label>`;
    return `
      <div class="opt-block"><h4>Déroulement</h4>
        <div class="seg">
          <label class="${auto ? 'on' : ''}"><input type="radio" name="qdAuto" ${auto ? 'checked' : ''} onchange="setRadioParam('quizduel','autoMode', true)">
            <b>🤖 Automatique</b><small>Tout s'enchaîne seul : correction, podium, manche suivante. Tu peux mettre en pause.</small></label>
          <label class="${!auto ? 'on' : ''}"><input type="radio" name="qdAuto" ${!auto ? 'checked' : ''} onchange="setRadioParam('quizduel','autoMode', false)">
            <b>🎛️ Manuel</b><small>Tu cliques « Suivant » après chaque correction et chaque podium.</small></label>
        </div>
        ${auto ? `${num('revealSeconds', p.revealSeconds || 10, 3, 'Durée de la correction', 'réponse, explication et vote (secondes)')}
        ${num('podiumSeconds', p.podiumSeconds || 10, 3, 'Durée du podium', 'entre deux manches (secondes)')}` : ''}
      </div>
      <div class="opt-block"><h4>Niveau des questions</h4>
        <div class="seg seg-3">
          ${[['facile', '🙂 Facile', 'Les questions classiques, pour tout le monde.'], ['mixte', '⚖️ Mixte', 'Un mélange de classiques et de questions pointues.'], ['difficile', '🔥 Difficile', 'Les questions pointues, pour les connaisseurs.']].map(([v, l, h]) => {
            const on = (p.level || 'difficile') === v;
            return `<label class="${on ? 'on' : ''}"><input type="radio" name="qdLevel" ${on ? 'checked' : ''} onchange="setRadioParam('quizduel','level','${v}')"><b>${l}</b><small>${h}</small></label>`;
          }).join('')}
        </div>
      </div>
      <div class="opt-block"><h4>Partie</h4>
        <label class="num-row"><span>Nombre de manches<small>1 manche = 1 thème</small></span>
          <input type="text" inputmode="numeric" value="${wizard.rounds.quizduel || ''}" placeholder="1 / joueur" onchange="setRounds('quizduel', this.value)"></label>
        ${num('questionsPerRound', p.questionsPerRound || 3, 1, 'Questions par manche', 'de 1 à 10', 10)}
        ${num('questionSeconds', p.questionSeconds || 20, 5, 'Temps par question', 'secondes')}
        ${sw('speedScoring', p.speedScoring !== false, true, 'Points selon la rapidité', p.speedScoring !== false ? 'Une bonne réponse rapide rapporte jusqu\'à 200 pts.' : 'Chaque bonne réponse vaut 100 pts : égalités possibles.')}
        ${sw('questionVotes', !!p.questionVotes, false, 'Vote 👍 / 👎 sur chaque question', 'Pendant la correction, chacun dit si la question était bonne ou à revoir. Avis visibles dans les Coulisses.')}
        ${sw('teamMode', teamMode, false, 'Jouer par équipes', 'Les équipes sont tirées au sort ; tu peux les remélanger avant de commencer.')}
        ${teamMode ? num('teamCount', p.teamCount || 2, 2, 'Nombre d\'équipes', '') : ''}
      </div>
      <div class="opt-block"><h4>Choix des thèmes</h4>
        <label class="num-row"><span>Qui choisit le thème de la manche</span><select onchange="setRadioParam('quizduel','pickerMethod', this.value)">
          ${methodOption('random', 'Un joueur/équipe au hasard')}
          ${methodOption('roundrobin', 'Chacun son tour')}
          ${methodOption('weakest', 'Le plus faible')}
          ${methodOption('strongest', 'Le plus fort')}
        </select></label>
        ${num('themesPerPlayer', p.themesPerPlayer === undefined ? 3 : p.themesPerPlayer, 0, `Thèmes préférés par ${teamMode ? 'équipe' : 'joueur'}`, 'votés au début ; 0 = tous les thèmes')}
        ${num('pickSeconds', p.pickSeconds || 15, 5, 'Temps pour choisir le thème', 'secondes')}
        ${num('draftSeconds', p.draftSeconds || 30, 10, 'Temps pour voter ses thèmes préférés', 'secondes')}
      </div>`;
  }
  if (type === 'cagnotte') {
    const num = (key, val, min, label, hint, max) => `<label class="num-row"><span>${label}${hint ? `<small>${hint}</small>` : ''}</span>
      <input type="text" inputmode="numeric" value="${val}" onchange="setParam('cagnotte','${key}', this.value, ${min}${max ? ', ' + max : ''}); this.value = gp('cagnotte')['${key}']"></label>`;
    return `<div class="opt-block"><h4>Niveau des questions</h4>
        <div class="seg seg-3">
          ${[['facile', '🙂 Facile', 'Questions classiques.'], ['mixte', '⚖️ Mixte', 'Un peu de tout.'], ['difficile', '🔥 Difficile', 'Pour les connaisseurs.']].map(([v, l, h]) => {
            const on = (p.level || 'mixte') === v;
            return `<label class="${on ? 'on' : ''}"><input type="radio" name="cgLevel" ${on ? 'checked' : ''} onchange="setRadioParam('cagnotte','level','${v}')"><b>${l}</b><small>${h}</small></label>`;
          }).join('')}
        </div></div>
      <div class="opt-block"><h4>Chronos</h4>
        ${num('roundSeconds', p.roundSeconds || 120, 30, 'Durée de la 1re manche', 'secondes ; 10 s de moins à chaque manche', 300)}
        ${num('answerSeconds', p.answerSeconds || 15, 5, 'Temps pour répondre', 'secondes par question', 60)}
        ${num('voteSeconds', p.voteSeconds || 30, 10, 'Temps pour voter', 'secondes', 120)}
        ${num('finalQuestions', p.finalQuestions || 5, 1, 'Questions du duel final', 'par finaliste, puis mort subite', 10)}
      </div>
      <p class="hint">Les questions viennent des thèmes de Quiz Duel cochés ci-dessus.</p>`;
  }
  if (type === 'quatre') {
    const num = (key, val, min, label, hint, max) => `<label class="num-row"><span>${label}${hint ? `<small>${hint}</small>` : ''}</span>
      <input type="text" inputmode="numeric" value="${val}" onchange="setParam('quatre','${key}', this.value, ${min}${max ? ', ' + max : ''}); this.value = gp('quatre')['${key}']"></label>`;
    return `<div class="opt-block"><h4>Partie</h4>
        ${num('rounds', p.rounds || 3, 1, 'Nombre de grilles', 'de 1 à 8', 8)}
        ${num('roundSeconds', p.roundSeconds || 150, 60, 'Temps par grille', 'secondes', 300)}
        ${num('maxMistakes', p.maxMistakes || 4, 2, 'Erreurs autorisées', 'de 2 à 6', 6)}
      </div><p class="hint">Points : 100 par groupe trouvé, +100 si la grille est complète, +50 au premier qui la termine.</p>`;
  }
  if (type === 'frise') {
    const num = (key, val, min, label, hint, max) => `<label class="num-row"><span>${label}${hint ? `<small>${hint}</small>` : ''}</span>
      <input type="text" inputmode="numeric" value="${val}" onchange="setParam('frise','${key}', this.value, ${min}${max ? ', ' + max : ''}); this.value = gp('frise')['${key}']"></label>`;
    return `<div class="opt-block"><h4>Partie</h4>
        ${num('rounds', p.rounds || 5, 1, 'Nombre de manches', 'de 1 à 12', 12)}
        ${num('cards', p.cards || 5, 3, 'Cartes par manche', 'de 3 (facile) à 7 (difficile)', 7)}
        ${num('roundSeconds', p.roundSeconds || 45, 20, 'Temps par manche', 'secondes', 120)}
      </div><p class="hint">Points : 40 par carte bien placée, +100 si la frise est parfaite, +50 à la première frise parfaite.</p>`;
  }
  if (type === 'quiadit') {
    const num = (key, val, min, label, hint, max) => `<label class="num-row"><span>${label}${hint ? `<small>${hint}</small>` : ''}</span>
      <input type="text" inputmode="numeric" value="${val}" onchange="setParam('quiadit','${key}', this.value, ${min}${max ? ', ' + max : ''}); this.value = gp('quiadit')['${key}']"></label>`;
    const cur = p.variant === 'celebre' ? 'celebre' : 'perso';
    const opts = [['perso', '🗣️ Entre nous', 'Chacun répond en secret sur lui-même, on devine qui a écrit quoi (3 joueurs min.).'],
      ['celebre', '⭐ Célébrités', 'Citations et répliques cultes : retrouve qui l\'a dit parmi plusieurs noms (dès 1 joueur).']];
    const seg = `<div class="opt-block"><h4>Variante</h4><div class="seg es-seg">${opts.map(([v, l, h]) => `<label class="${cur === v ? 'on' : ''}"><input type="radio" name="qdaVariant" ${cur === v ? 'checked' : ''} onchange="gp('quiadit').variant = '${v}'; saveDraft(); renderStep2()"><b>${l}</b><small>${h}</small></label>`).join('')}</div></div>`;
    if (cur === 'celebre') {
      const nc = p.choices === 4 ? 4 : 6;
      return `${seg}<div class="opt-block"><h4>Partie</h4>
        ${num('rounds', p.rounds || 10, 3, 'Nombre de citations', 'de 3 à 30', 30)}
        ${num('answerSeconds', p.answerSeconds || 20, 8, 'Temps pour répondre', 'secondes', 40)}
        <div class="num-row"><span>Noms proposés<small>plus il y en a, plus c'est dur</small></span><div class="seg">${[4, 6].map(n => `<label class="${nc === n ? 'on' : ''}"><input type="radio" name="qdaChoices" ${nc === n ? 'checked' : ''} onchange="gp('quiadit').choices = ${n}; saveDraft(); renderStep2()"><b>${n}</b></label>`).join('')}</div></div>
      </div><p class="hint">Contenu : coche les paquets ⭐ « Citations célèbres » et 🎬 « Répliques cultes » (tous par défaut). Points : +100 si tu trouves l'auteur, + jusqu'à 50 de bonus de rapidité.</p>`;
    }
    return `${seg}<div class="opt-block"><h4>Partie</h4>
        ${num('questionsPerPlayer', p.questionsPerPlayer || 2, 1, 'Questions par joueur', 'de 1 à 4 (plus = partie plus longue)', 4)}
        ${num('writeSeconds', p.writeSeconds || 90, 30, 'Temps pour répondre', 'secondes', 240)}
        ${num('voteSeconds', p.voteSeconds || 20, 10, 'Temps de vote par réponse', 'secondes', 60)}
      </div><p class="hint">Points : +100 par auteur bien deviné ; l'auteur gagne +50 par joueur qui se trompe.</p>`;
  }
  if (type === 'sondage') {
    const num = (key, val, min, label, hint, max) => `<label class="num-row"><span>${label}${hint ? `<small>${hint}</small>` : ''}</span>
      <input type="text" inputmode="numeric" value="${val}" onchange="setParam('sondage','${key}', this.value, ${min}${max ? ', ' + max : ''}); this.value = gp('sondage')['${key}']"></label>`;
    return `<div class="opt-block"><h4>Partie</h4>
        ${num('rounds', p.rounds || 8, 3, 'Nombre de questions', 'de 3 à 20', 20)}
        ${num('voteSeconds', p.voteSeconds || 20, 8, 'Temps de vote', 'secondes', 60)}
      </div><p class="hint">Points : +100 si tu votes comme la majorité ; +50 au joueur le plus désigné.</p>`;
  }
  if (type === 'eclair') {
    const num = (key, val, min, label, hint, max) => `<label class="num-row"><span>${label}${hint ? `<small>${hint}</small>` : ''}</span>
      <input type="text" inputmode="numeric" value="${val}" onchange="setParam('eclair','${key}', this.value, ${min}${max ? ', ' + max : ''}); this.value = gp('eclair')['${key}']"></label>`;
    return `<div class="opt-block"><h4>Partie</h4>
        ${num('count', p.count || 20, 5, 'Nombre d\'affirmations', 'de 5 à 40', 40)}
        ${num('answerSeconds', p.answerSeconds || 6, 3, 'Temps pour répondre', 'secondes', 15)}
        <label class="switch-row"><input type="checkbox" ${p.includeQuiz !== false ? 'checked' : ''} onchange="gp('eclair').includeQuiz = this.checked; saveDraft()"><span>🧠 Ajouter les vrai/faux du Quiz Duel<small>Pioche aussi dans les ~190 affirmations « vrai ou faux » des packs du Quiz Duel.</small></span></label>
      </div><p class="hint">Points : 50 par bonne réponse + jusqu'à 50 de bonus de rapidité ; −20 par erreur (jamais sous 0).</p>`;
  }
  if (type === 'english') {
    const num = (key, val, min, label, hint, max) => `<label class="num-row"><span>${label}${hint ? `<small>${hint}</small>` : ''}</span>
      <input type="text" inputmode="numeric" value="${val}" onchange="setParam('english','${key}', this.value, ${min}${max ? ', ' + max : ''}); this.value = gp('english')['${key}']"></label>`;
    const lv = p.difficulty || 'tous';
    return `<div class="opt-block"><h4>Partie</h4>
        ${num('rounds', p.rounds || 10, 3, 'Nombre de phrases', 'de 3 à 30', 30)}
        ${num('answerSeconds', p.answerSeconds || 15, 6, 'Temps pour répondre', 'secondes', 40)}
      </div>
      <div class="opt-block"><h4>Difficulté</h4>
        <div class="seg es-seg">${[['tous', '🎲 Tout', 'Toutes les phrases des paquets cochés.'], ['facile', '🟢 Facile', 'Les bases et les phrases de voyage.'], ['moyen', '🟡 Moyen', 'Facile + intermédiaire.'], ['difficile', '🔴 Difficile', 'Intermédiaire + difficile.'], ['expert', '🧠 Expert', 'Seulement les plus vicieuses.']].map(([v, l, h]) => `<label class="${lv === v ? 'on' : ''}"><input type="radio" name="enLevel" ${lv === v ? 'checked' : ''} onchange="gp('english').difficulty = '${v}'; saveDraft(); renderStep2()"><b>${l}</b><small>${h}</small></label>`).join('')}</div>
      </div><p class="hint">Points : 100 par bonne réponse + jusqu'à 50 de bonus de rapidité. Pas de pénalité.</p>`;
  }
  if (type === 'revision') {
    const num = (key, val, min, label, hint, max) => `<label class="num-row"><span>${label}${hint ? `<small>${hint}</small>` : ''}</span>
      <input type="text" inputmode="numeric" value="${val}" onchange="setParam('revision','${key}', this.value, ${min}${max ? ', ' + max : ''}); this.value = gp('revision')['${key}']"></label>`;
    const lv = p.difficulty || 'tous', md = p.mode || 'mix';
    return `<div class="opt-block"><h4>Partie</h4>
        ${num('rounds', p.rounds || 12, 5, 'Nombre de questions', 'de 5 à 40', 40)}
        ${num('answerSeconds', p.answerSeconds || 20, 8, 'Temps pour répondre', 'secondes', 60)}
        ${num('revealSeconds', p.revealSeconds || 12, 5, 'Temps pour lire la fiche', 'secondes', 40)}
        <label class="switch-row"><input type="checkbox" ${p.retry !== false ? 'checked' : ''} onchange="gp('revision').retry = this.checked; saveDraft()"><span>🔁 Faire revenir les fiches ratées<small>Une fiche ratée par au moins la moitié des joueurs revient quelques questions plus tard, sous un autre angle.</small></span></label>
      </div>
      <div class="opt-block"><h4>Type de questions</h4>
        <div class="seg es-seg">${[['mix', '🎲 Mélange', 'Tous les angles, au hasard.'], ['idea', '💡 Idée → notion', 'Retrouver le nom à partir de l\'idée.'], ['author', '👤 Notion → auteur', 'Qui a théorisé quoi ?'], ['concept', '📖 Notion → idée', 'Que dit cette théorie ?'], ['example', '🔍 Exemple → notion', 'Reconnaître la notion dans un cas concret.']].map(([v, l, h]) => `<label class="${md === v ? 'on' : ''}"><input type="radio" name="rvMode" ${md === v ? 'checked' : ''} onchange="gp('revision').mode = '${v}'; saveDraft(); renderStep2()"><b>${l}</b><small>${h}</small></label>`).join('')}</div>
      </div>
      <div class="opt-block"><h4>Difficulté</h4>
        <div class="seg es-seg">${[['tous', '🎲 Tout', 'Toutes les fiches des paquets cochés.'], ['facile', '🟢 Facile', 'Les incontournables.'], ['moyen', '🟡 Moyen', 'Facile + intermédiaire.'], ['difficile', '🔴 Difficile', 'Intermédiaire + pointu.'], ['expert', '🧠 Expert', 'Seulement les plus pointues.']].map(([v, l, h]) => `<label class="${lv === v ? 'on' : ''}"><input type="radio" name="rvLevel" ${lv === v ? 'checked' : ''} onchange="gp('revision').difficulty = '${v}'; saveDraft(); renderStep2()"><b>${l}</b><small>${h}</small></label>`).join('')}</div>
      </div><p class="hint">Idéal aussi en solo pour réviser. Points : 100 par bonne réponse + jusqu'à 50 de bonus de rapidité. Pas de pénalité.</p>`;
  }
  if (type === 'rebus') {
    const num = (key, val, min, label, hint, max) => `<label class="num-row"><span>${label}${hint ? `<small>${hint}</small>` : ''}</span>
      <input type="text" inputmode="numeric" value="${val}" onchange="setParam('rebus','${key}', this.value, ${min}${max ? ', ' + max : ''}); this.value = gp('rebus')['${key}']"></label>`;
    const lv = p.difficulty || 'tous', md = p.mode || 'choix';
    return `<div class="opt-block"><h4>Partie</h4>
        ${num('rounds', p.rounds || 10, 3, 'Nombre de rébus', 'de 3 à 30', 30)}
        ${num('answerSeconds', p.answerSeconds || (md === 'saisie' ? 30 : 20), 8, 'Temps pour répondre', 'secondes', 60)}
      </div>
      <div class="opt-block"><h4>Façon de répondre</h4>
        <div class="seg es-seg">${[['choix', '🔘 4 propositions', 'Rapide et accessible à tous.'], ['saisie', '✍️ Réponse tapée', 'Plus dur : 3 essais, fautes tolérées, indice à mi-temps.']].map(([v, l, h]) => `<label class="${md === v ? 'on' : ''}"><input type="radio" name="rbMode" ${md === v ? 'checked' : ''} onchange="gp('rebus').mode = '${v}'; saveDraft(); renderStep2()"><b>${l}</b><small>${h}</small></label>`).join('')}</div>
      </div>
      <div class="opt-block"><h4>Difficulté</h4>
        <div class="seg es-seg">${[['tous', '🎲 Tout', 'Tous les niveaux.'], ['facile', '🟢 Facile', 'Les plus évidents.'], ['moyen', '🟡 Moyen', 'Facile + intermédiaire.'], ['difficile', '🔴 Difficile', 'Intermédiaire + difficile.'], ['expert', '🧠 Expert', 'Seulement les plus tordus.']].map(([v, l, h]) => `<label class="${lv === v ? 'on' : ''}"><input type="radio" name="rbLevel" ${lv === v ? 'checked' : ''} onchange="gp('rebus').difficulty = '${v}'; saveDraft(); renderStep2()"><b>${l}</b><small>${h}</small></label>`).join('')}</div>
      </div><p class="hint">Points : 100 (150 en réponse tapée) + jusqu'à 50 de bonus de rapidité. Pas de pénalité.</p>`;
  }
  if (type === 'buzzer') {
    const num = (key, val, min, label, hint, max) => `<label class="num-row"><span>${label}${hint ? `<small>${hint}</small>` : ''}</span>
      <input type="text" inputmode="numeric" value="${val}" onchange="setParam('buzzer','${key}', this.value, ${min}${max ? ', ' + max : ''}); this.value = gp('buzzer')['${key}']"></label>`;
    const lv = p.level || 'mixte';
    return `<div class="opt-block"><h4>Partie</h4>
        ${num('rounds', p.rounds || 10, 3, 'Nombre de questions', 'de 3 à 30', 30)}
        ${num('buzzSeconds', p.buzzSeconds || 20, 5, 'Temps pour buzzer', 'secondes', 60)}
        ${num('answerSeconds', p.answerSeconds || 7, 3, 'Temps pour répondre après le buzz', 'secondes', 20)}
        <label class="switch-row"><input type="checkbox" ${p.penalty !== false ? 'checked' : ''} onchange="gp('buzzer').penalty = this.checked; saveDraft()"><span>➖ Pénalité de 50 pts en cas d'erreur<small>Évite de buzzer au hasard. Le joueur qui se trompe est bloqué pour la question.</small></span></label>
      </div>
      <div class="opt-block"><h4>Niveau des questions</h4>
        <div class="seg es-seg">${[['mixte', '🎲 Mixte', 'Tous niveaux.'], ['normal', '🟢 Classique', 'Questions grand public.'], ['difficile', '🔴 Difficile', 'Pour les forts en culture G.']].map(([v, l, h]) => `<label class="${lv === v ? 'on' : ''}"><input type="radio" name="bzLevel" ${lv === v ? 'checked' : ''} onchange="gp('buzzer').level = '${v}'; saveDraft(); renderStep2()"><b>${l}</b><small>${h}</small></label>`).join('')}</div>
      </div><p class="hint">Les questions viennent des thèmes du Quiz Duel cochés ci-dessous. Juste : +100 pts.</p>`;
  }
  if (type === 'verites') {
    const num = (key, val, min, label, hint, max) => `<label class="num-row"><span>${label}${hint ? `<small>${hint}</small>` : ''}</span>
      <input type="text" inputmode="numeric" value="${val}" onchange="setParam('verites','${key}', this.value, ${min}${max ? ', ' + max : ''}); this.value = gp('verites')['${key}']"></label>`;
    return `<div class="opt-block"><h4>Partie</h4>
        ${num('writeSeconds', p.writeSeconds || 150, 30, 'Temps pour écrire', 'secondes', 300)}
        ${num('voteSeconds', p.voteSeconds || 30, 10, 'Temps pour voter', 'secondes', 90)}
      </div><p class="hint">Aucun contenu à préparer : les joueurs écrivent leurs affirmations. Mensonge trouvé : +100 pts ; le menteur gagne +50 pts par joueur berné.</p>`;
  }
  if (type === 'thermo') {
    const num = (key, val, min, label, hint, max) => `<label class="num-row"><span>${label}${hint ? `<small>${hint}</small>` : ''}</span>
      <input type="text" inputmode="numeric" value="${val}" onchange="setParam('thermo','${key}', this.value, ${min}${max ? ', ' + max : ''}); this.value = gp('thermo')['${key}']"></label>`;
    return `<div class="opt-block"><h4>Partie</h4>
        ${num('rounds', p.rounds || 8, 3, 'Nombre de questions', 'de 3 à 20', 20)}
        ${num('answerSeconds', p.answerSeconds || 35, 10, 'Temps pour répondre', 'secondes', 90)}
      </div><p class="hint">Chacun donne son avis de 0 à 10 et parie sur la moyenne du groupe. Pari exact : 100 pts, −25 par point d'écart. Plus on est nombreux, plus c'est drôle !</p>`;
  }
  if (type === 'pari') {
    const num = (key, val, min, label, hint, max) => `<label class="num-row"><span>${label}${hint ? `<small>${hint}</small>` : ''}</span>
      <input type="text" inputmode="numeric" value="${val}" onchange="setParam('pari','${key}', this.value, ${min}${max ? ', ' + max : ''}); this.value = gp('pari')['${key}']"></label>`;
    return `<div class="opt-block"><h4>Partie</h4>
        ${num('rounds', p.rounds || 6, 2, 'Nombre de catégories', 'de 2 à 15', 15)}
        ${num('bidSeconds', p.bidSeconds || 20, 8, 'Temps pour parier', 'secondes', 60)}
        ${num('challengeSeconds', p.challengeSeconds || 45, 15, 'Temps pour citer', 'secondes', 120)}
      </div><p class="hint">Pari tenu : +50 pts + 25 par réponse annoncée. Pari raté : +50 pts pour chacun des autres joueurs. Ce sont les joueurs qui jugent.</p>`;
  }
  if (type === 'anagram') {
    const num = (key, val, min, label, hint, max) => `<label class="num-row"><span>${label}${hint ? `<small>${hint}</small>` : ''}</span>
      <input type="text" inputmode="numeric" value="${val}" onchange="setParam('anagram','${key}', this.value, ${min}${max ? ', ' + max : ''}); this.value = gp('anagram')['${key}']"></label>`;
    const lv = p.difficulty || 'tous';
    return `<div class="opt-block"><h4>Partie</h4>
        ${num('rounds', p.rounds || 10, 3, 'Nombre de mots', 'de 3 à 30', 30)}
        ${num('answerSeconds', p.answerSeconds || 40, 10, 'Temps par mot', 'secondes', 90)}
      </div>
      <div class="opt-block"><h4>Difficulté</h4>
        <div class="seg es-seg">${[['tous', '🎲 Tout', 'Toutes les longueurs.'], ['facile', '🟢 Facile', '4 à 6 lettres.'], ['moyen', '🟡 Moyen', 'Jusqu\'à 8 lettres.'], ['difficile', '🔴 Difficile', '7 lettres et plus.'], ['expert', '🧠 Expert', '9 lettres et plus.']].map(([v, l, h]) => `<label class="${lv === v ? 'on' : ''}"><input type="radio" name="anLevel" ${lv === v ? 'checked' : ''} onchange="gp('anagram').difficulty = '${v}'; saveDraft(); renderStep2()"><b>${l}</b><small>${h}</small></label>`).join('')}</div>
      </div><p class="hint">Points selon l'ordre d'arrivée : 150, 120, 90, puis 60. Une lettre se dévoile à chaque quart du temps.</p>`;
  }
  if (type === 'geo') {
    const num = (key, val, min, label, hint, max) => `<label class="num-row"><span>${label}${hint ? `<small>${hint}</small>` : ''}</span>
      <input type="text" inputmode="numeric" value="${val}" onchange="setParam('geo','${key}', this.value, ${min}${max ? ', ' + max : ''}); this.value = gp('geo')['${key}']"></label>`;
    const sw = (key, on, label, hint) => `<label class="switch-row"><input type="checkbox" ${on ? 'checked' : ''} onchange="gp('geo').${key} = this.checked; saveDraft()"><span>${label}<small>${hint}</small></span></label>`;
    const lv = p.difficulty || 'tous';
    return `<div class="opt-block"><h4>Partie</h4>
        ${num('rounds', p.rounds || 8, 3, 'Nombre de lieux', 'de 3 à 20', 20)}
        ${num('answerSeconds', p.answerSeconds || 30, 10, 'Temps pour poser son épingle', 'secondes', 90)}
      </div>
      <div class="opt-block"><h4>Thèmes</h4>
        <label class="switch-row"><input type="checkbox" ${p.themePick ? 'checked' : ''} onchange="gp('geo').themePick = this.checked; saveDraft(); renderStep2()"><span>🎯 Les joueurs choisissent le thème<small>À tour de rôle, un joueur choisit sur son téléphone parmi 3 thèmes (paquets cochés). Sinon, les questions piochent à tour de rôle dans tous les paquets cochés.</small></span></label>
        ${p.themePick ? num('perTheme', p.perTheme || 2, 1, 'Lieux par thème choisi', 'de 1 à 5', 5) : ''}
      </div>
      <div class="opt-block"><h4>Carte</h4>
        ${sw('borders', p.borders !== false, '🧱 Tracé des frontières', 'Sans frontières, on ne voit que les côtes : beaucoup plus dur !')}
        ${sw('labels', !!p.labels, '🏷️ Noms des pays', 'Affichés selon le zoom (masqués quand il faut trouver un pays).')}
        ${sw('cities', !!p.cities, '🏙️ Grandes villes en repère', 'Capitales et grandes villes, plus nombreuses en zoomant (celles qui donneraient la réponse sont masquées).')}
      </div>
      <div class="opt-block"><h4>Difficulté</h4>
        <div class="seg es-seg">${[['tous', '🎲 Tout', 'Tous les lieux des paquets cochés.'], ['facile', '🟢 Facile', 'Les lieux les plus connus.'], ['moyen', '🟡 Moyen', 'Facile + intermédiaire.'], ['difficile', '🔴 Difficile', 'Intermédiaire + pointu.']].map(([v, l, h]) => `<label class="${lv === v ? 'on' : ''}"><input type="radio" name="geLevel" ${lv === v ? 'checked' : ''} onchange="gp('geo').difficulty = '${v}'; saveDraft(); renderStep2()"><b>${l}</b><small>${h}</small></label>`).join('')}</div>
      </div><p class="hint">Chacun pose son épingle sur son téléphone (pincer pour zoomer). Jusqu'à 150 pts selon la distance ; trouver le bon pays = 150. Carte : Natural Earth (domaine public).</p>`;
  }
  if (type === 'motinterdit') {
    const num = (key, val, min, label, hint, max) => `<label class="num-row"><span>${label}${hint ? `<small>${hint}</small>` : ''}</span>
      <input type="text" inputmode="numeric" value="${val}" onchange="setParam('motinterdit','${key}', this.value, ${min}${max ? ', ' + max : ''}); this.value = gp('motinterdit')['${key}']"></label>`;
    return `<div class="opt-block"><h4>Partie</h4>
        ${num('turnSeconds', p.turnSeconds || 60, 30, 'Durée d\'un tour', 'secondes', 120)}
        ${num('turnsPerPlayer', p.turnsPerPlayer || 1, 1, 'Tours par joueur', 'de 1 à 3', 3)}
      </div><p class="hint">À tour de rôle, un joueur fait deviner, le suivant arbitre (il voit la carte et buzze), les autres devinent à voix haute. Orateur +100 par mot, devineur +50. Le mot n'apparaît jamais sur la TV.</p>`;
  }
  if (type === 'intrus') {
    const num = (key, val, min, label, hint, max) => `<label class="num-row"><span>${label}${hint ? `<small>${hint}</small>` : ''}</span>
      <input type="text" inputmode="numeric" value="${val}" onchange="setParam('intrus','${key}', this.value, ${min}${max ? ', ' + max : ''}); this.value = gp('intrus')['${key}']"></label>`;
    return `<div class="opt-block"><h4>Partie</h4>
        ${num('rounds', p.rounds || 3, 1, 'Nombre de manches', 'de 1 à 10', 10)}
        ${num('discussSeconds', p.discussSeconds || 180, 60, 'Temps de questions', 'secondes', 600)}
        ${num('voteSeconds', p.voteSeconds || 40, 15, 'Temps de vote', 'secondes', 90)}
      </div><p class="hint">Chacun à son tour interroge un joueur (à l'oral), qui interroge ensuite quelqu'un d'autre. Puis vote. Civil qui trouve l'intrus +100 ; intrus pas démasqué +200 ; intrus qui devine le lieu +150.</p>`;
  }
  if (type === 'plusmoins') {
    const num = (key, val, min, label, hint, max) => `<label class="num-row"><span>${label}${hint ? `<small>${hint}</small>` : ''}</span>
      <input type="text" inputmode="numeric" value="${val}" onchange="setParam('plusmoins','${key}', this.value, ${min}${max ? ', ' + max : ''}); this.value = gp('plusmoins')['${key}']"></label>`;
    return `<div class="opt-block"><h4>Partie</h4>
        ${num('rounds', p.rounds || 12, 5, 'Nombre de duels', 'de 5 à 30', 30)}
        ${num('answerSeconds', p.answerSeconds || 12, 5, 'Temps pour répondre', 'secondes', 30)}
      </div><p class="hint">Bonne réponse : 100 + jusqu'à 50 de rapidité + bonus de série (+10 par bonne réponse d'affilée, jusqu'à +50).</p>`;
  }
  if (type === 'plaidoirie') {
    const num = (key, val, min, label, hint, max) => `<label class="num-row"><span>${label}${hint ? `<small>${hint}</small>` : ''}</span>
      <input type="text" inputmode="numeric" value="${val}" onchange="setParam('plaidoirie','${key}', this.value, ${min}${max ? ', ' + max : ''}); this.value = gp('plaidoirie')['${key}']"></label>`;
    return `<div class="opt-block"><h4>Partie</h4>
        ${num('rounds', p.rounds || 'auto', 1, 'Nombre d\'affaires', 'auto = chacun plaide au moins une fois', 10)}
        ${num('prepSeconds', p.prepSeconds || 30, 10, 'Temps de préparation', 'secondes', 90)}
        ${num('pleadSeconds', p.pleadSeconds || 60, 20, 'Temps de plaidoirie', 'secondes par avocat', 180)}
        <label class="switch-row"><input type="checkbox" ${p.devices !== false ? 'checked' : ''} onchange="gp('plaidoirie').devices = this.checked; saveDraft()"><span>🎯 Procédé rhétorique imposé<small>Chaque avocat doit placer une figure (anaphore, prétérition, chiasme…) ; le public juge s'il l'a réussie (+50).</small></span></label>
      </div><p class="hint">+50 par vote du public. Idéal pour s'entraîner à l'éloquence !</p>`;
  }
  if (type === 'estimation') {
    const num = (key, val, min, label, hint, max) => `<label class="num-row"><span>${label}${hint ? `<small>${hint}</small>` : ''}</span>
      <input type="text" inputmode="numeric" value="${val}" onchange="setParam('estimation','${key}', this.value, ${min}${max ? ', ' + max : ''}); this.value = gp('estimation')['${key}']"></label>`;
    const cur = p.variant || 'proche';
    const opts = [
      ['proche', '🎯 Le plus proche', 'La réponse la plus proche gagne (300 / 200 / 100 pts, +200 si pile).'],
      ['sansdepasser', '🚫 Sans dépasser', 'Le plus proche sans aller au-dessus : qui dépasse ne marque rien.'],
      ['fourchette', '↔️ Fourchette', 'Chacun donne un intervalle ; s\'il contient la réponse, le plus étroit gagne.'],
      ['plusmoins', '⬆️⬇️ Plus ou moins', 'Un joueur estime (chacun son tour), les autres parient plus ou moins.'],
      ['mixte', '🔀 Mélange', 'Les quatre variantes tournent d\'une question à l\'autre.'],
    ];
    return `<div class="opt-block"><h4>Variante</h4>
        <div class="seg es-seg">${opts.map(([v, l, h]) => `<label class="${cur === v ? 'on' : ''}"><input type="radio" name="esVariant" ${cur === v ? 'checked' : ''} onchange="gp('estimation').variant = '${v}'; saveDraft(); renderStep2()"><b>${l}</b><small>${h}</small></label>`).join('')}</div></div>
      <div class="opt-block"><h4>Partie</h4>
        ${num('rounds', p.rounds || 8, 1, 'Nombre de questions', 'de 1 à 20', 20)}
        ${num('answerSeconds', p.answerSeconds || 30, 10, 'Temps pour répondre', 'secondes', 90)}
        ${num('revealSeconds', p.revealSeconds || 12, 5, 'Durée de la révélation', 'secondes', 60)}
      </div>
      <div class="opt-block"><h4>Difficulté</h4>
        <div class="seg es-seg">${[['tous', '🎲 Tout', 'Toutes les questions des paquets cochés.'], ['facile', '🟢 Facile', 'Des questions du quotidien, pour toute la famille.'], ['moyen', '🟡 Moyen', 'Facile + intermédiaire.'], ['difficile', '🔴 Difficile', 'Intermédiaire + difficile.'], ['expert', '🧠 Expert', 'Uniquement les plus dures.']].map(([v, l, h]) => `<label class="${(p.difficulty || 'tous') === v ? 'on' : ''}"><input type="radio" name="esLevel" ${(p.difficulty || 'tous') === v ? 'checked' : ''} onchange="gp('estimation').difficulty = '${v}'; saveDraft(); renderStep2()"><b>${l}</b><small>${h}</small></label>`).join('')}</div>
        <p class="hint">Le paquet 🏠 « Tout le monde sait (à peu près) » est fait pour les soirées détendues.</p></div>`;
  }
  if (type === 'pousselettres') {
    const num = (key, val, min, label, hint, max) => `<label class="num-row"><span>${label}${hint ? `<small>${hint}</small>` : ''}</span>
      <input type="text" inputmode="numeric" value="${val}" onchange="setParam('pousselettres','${key}', this.value, ${min}${max ? ', ' + max : ''}); this.value = gp('pousselettres')['${key}']"></label>`;
    return `<div class="opt-block"><h4>Partie</h4>
        ${num('turnSeconds', p.turnSeconds || 30, 15, 'Temps par tour', 'secondes pour trouver un mot', 90)}
        ${num('target', p.target || 5, 3, 'Lettres à sortir pour gagner', 'de 3 à 8', 8)}
        ${num('depth', p.depth || 3, 2, 'Longueur de la piste', 'cases de chaque côté (2 = rapide, 4 = longue)', 4)}
        <label class="switch-row"><input type="checkbox" ${p.contest !== false ? 'checked' : ''} onchange="gp('pousselettres').contest = this.checked; saveDraft()"><span>⚖️ Contestation<small>L'équipe adverse peut contester un mot (orthographe, catégorie) : tout le monde vote. Contestation rejetée = l'équipe rejoue.</small></span></label>
      </div>
      <p class="hint">Les équipes sont formées au hasard au lancement. Chaque joueur écrit le mot de son équipe à tour de rôle ; les autres l'aident à voix haute.</p>`;
  }
  if (type === 'bluff') {
    const num = (key, val, min, label, hint, max) => `<label class="num-row"><span>${label}${hint ? `<small>${hint}</small>` : ''}</span>
      <input type="text" inputmode="numeric" value="${val}" onchange="setParam('bluff','${key}', this.value, ${min}${max ? ', ' + max : ''}); this.value = gp('bluff')['${key}']"></label>`;
    const write = p.writeFakes !== false;
    return `<div class="opt-block"><h4>Façon de jouer</h4>
        <div class="seg">
          ${[[true, '✍️ Bluff', 'Chacun invente une fausse définition, puis on cherche la vraie.'], [false, '🔎 Devinette seule', 'Pas d\'écriture : on cherche la vraie parmi les définitions du jeu.']].map(([v, l, h]) => `<label class="${write === v ? 'on' : ''}"><input type="radio" name="bfMode" ${write === v ? 'checked' : ''} onchange="gp('bluff').writeFakes = ${v}; saveDraft(); renderStep2()"><b>${l}</b><small>${h}</small></label>`).join('')}
        </div></div>
      <div class="opt-block"><h4>Partie</h4>
        ${num('rounds', p.rounds || 5, 1, 'Nombre de mots', 'de 1 à 15', 15)}
        ${write ? num('writeSeconds', p.writeSeconds || 60, 20, 'Temps pour écrire', 'secondes', 180) : ''}
        ${num('voteSeconds', p.voteSeconds || 40, 10, 'Temps pour voter', 'secondes', 120)}
        ${write ? num('houseFakes', p.houseFakes === undefined ? 2 : p.houseFakes, 0, 'Fausses définitions du jeu ajoutées', '0 à 3, en plus de celles des joueurs (toujours au moins 4 choix)', 3) : ''}
      </div>
      <p class="hint">Points : 100 pour la vraie définition trouvée, 50 par joueur piégé par la tienne.</p>`;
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

function packCount(type) {
  const all = (wizard.packsCache[type] || []).length, sel = (wizard.selectedPacks[type] || []).length;
  return all ? `${sel} / ${all} paquet${all > 1 ? 's' : ''}` : '';
}

// Recherche dans la liste des paquets sans tout redessiner (le champ garde le focus).
function filterPacks(type, text) {
  const q = text.trim().toLowerCase();
  document.querySelectorAll(`[data-pack-of="${type}"]`).forEach(el => { el.style.display = !q || el.dataset.name.includes(q) ? '' : 'none'; });
}

function renderStep2() {
  const sections = wizard.selectedGames.map((type, idx) => {
    const game = availableGames.find(g => g.type === type);
    const packs = wizard.packsCache[type] || [];
    const needsPacks = ['quiplash', 'undercover', 'quizduel', 'headsup', 'drawchain', 'timesup', 'blancmanger', 'cagnotte', 'buzzer', 'bluff', 'pousselettres', 'estimation', 'plaidoirie', 'plusmoins', 'intrus', 'motinterdit', 'geo', 'anagram', 'pari', 'thermo', 'rebus', 'revision', 'english', 'eclair', 'sondage', 'quiadit', 'frise', 'quatre'].includes(type);
    let packSection = '';
    if (needsPacks) {
      const activeFilters = wizard.tagFilters[type] || [];
      const tags = allTagsFor(type);
      const tagChips = tags.map(t => `<span class="pill tag ${activeFilters.includes(t) ? 'on' : ''}" onclick="toggleTagFilter('${type}','${t}')">${t}</span>`).join('');
      const visiblePacks = packs.filter(p => !activeFilters.length || (p.tags || []).some(t => activeFilters.includes(t)));
      const packBoxes = visiblePacks.map(p => {
        const checked = (wizard.selectedPacks[type] || []).includes(p.name) ? 'checked' : '';
        return `<label class="pack-tile" data-pack-of="${type}" data-name="${escHtml(p.name.toLowerCase())}">
          <input type="checkbox" ${checked} onchange="togglePack('${type}','${p.name.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'); this.closest('details').querySelector('.pk-count').textContent = packCount('${type}')">
          ${p.icon ? `<span class="pt-ico">${p.icon}</span>` : ''}<span class="pt-name">${escHtml(p.name)}${p.count ? `<small>${p.count} ${type === 'bluff' ? 'mots' : type === 'pousselettres' ? 'catégories' : type === 'plaidoirie' ? 'motions' : type === 'plusmoins' ? 'éléments' : type === 'intrus' ? 'lieux' : type === 'motinterdit' ? 'cartes' : type === 'geo' ? 'lieux' : type === 'anagram' ? 'mots' : type === 'pari' ? 'catégories' : type === 'thermo' ? 'questions' : type === 'rebus' ? 'rébus' : type === 'revision' ? 'fiches' : type === 'english' ? 'phrases' : type === 'eclair' ? 'affirmations' : type === 'sondage' ? 'questions' : type === 'quiadit' ? (p.quotes ? 'citations' : 'questions') : type === 'frise' ? 'événements' : type === 'quatre' ? 'grilles' : 'questions'}</small>` : ''}</span>
        </label>`;
      }).join('') || '<p class="hint">Aucun paquet pour ce filtre.</p>';
      packSection = `<div class="opt-block"><h4>Contenu</h4>
        <div class="pack-tools">
          ${packs.length > 8 ? `<input type="text" placeholder="🔎 Chercher un paquet…" oninput="filterPacks('${type}', this.value)">` : ''}
          <button class="secondary" onclick="selectAllPacks('${type}', true)">Tout cocher</button>
          <button class="secondary" onclick="selectAllPacks('${type}', false)">Tout décocher</button>
        </div>
        ${tags.length ? `<details class="tag-filter" ${activeFilters.length ? 'open' : ''}><summary>Filtrer par tag${activeFilters.length ? ` · ${activeFilters.length} actif${activeFilters.length > 1 ? 's' : ''}` : ` (${tags.length})`}</summary><div class="tag-row">${tagChips}</div></details>` : ''}
        <div class="pack-grid">${packBoxes}</div></div>`;
    } else if (type === 'dixit') {
      packSection = '<p class="hint">Aucun paquet à choisir : les cartes sont générées automatiquement.</p>';
    }
    const params = renderGameParams(type);
    return `
      <details class="settings-group" ${idx === 0 || wizard.selectedGames.length === 1 ? 'open' : ''}>
        <summary>${gameIcon(game)} ${gameName(game)} <span class="hint pk-count" style="font-weight:600;margin-left:8px">${packCount(type)}</span></summary>
        ${packSection}
        ${params ? (type === 'quizduel' || type === 'cagnotte' || type === 'bluff' || type === 'pousselettres' || type === 'estimation' || type === 'plaidoirie' || type === 'plusmoins' || type === 'intrus' || type === 'motinterdit' || type === 'geo' || type === 'anagram' || type === 'pari' || type === 'thermo' || type === 'verites' || type === 'buzzer' || type === 'rebus' || type === 'revision' || type === 'english' || type === 'eclair' || type === 'sondage' || type === 'quiadit' || type === 'frise' || type === 'quatre' ? params : `<div class="opt-block"><h4>Options</h4>${params}</div>`) : ''}
      </details>`;
  }).join('');

  wizardShell(`
      <div class="step-head"><h2>Réglages</h2><p class="hint">Tout est déjà réglé par défaut : ouvre un jeu seulement si tu veux changer quelque chose.</p></div>
      ${sections || '<p class="hint">Aucun jeu sélectionné.</p>'}
      ${ambianceBlock()}
      <div class="toolbar" style="justify-content:space-between">
        <button class="secondary" id="backBtn">← Jeux</button>
        <button class="green" id="toStep3Btn">Suivant : lancer →</button>
      </div>`);
  document.getElementById('backBtn').onclick = () => goStep(1);
  document.getElementById('toStep3Btn').onclick = () => goStep(3);
}

// Résumé lisible des réglages d'un jeu (étape « Lancer »).
function gameSummary(type) {
  const p = wizard.gameParams[type] || {};
  const bits = [];
  if (wizard.packsCache[type]) bits.push(packCount(type));
  if (type === 'quizduel') {
    bits.push(p.autoMode !== false ? '🤖 automatique' : '🎛️ manuel');
    bits.push(`${wizard.rounds.quizduel || '1 manche / joueur'}${wizard.rounds.quizduel ? ' manches' : ''}`);
    bits.push(`${Math.min(10, Math.max(1, parseInt((wizard.gameParams.quizduel || {}).questionsPerRound, 10) || 3))} questions / manche`);
    bits.push({ facile: '🙂 facile', mixte: '⚖️ mixte', difficile: '🔥 difficile' }[p.level || 'difficile']);
    if (p.teamMode) bits.push(`${p.teamCount || 2} équipes`);
    if (p.questionVotes) bits.push('vote 👍/👎');
    if (p.speedScoring === false) bits.push('points fixes');
  }
  if (type === 'cagnotte') {
    bits.push({ facile: '🙂 facile', mixte: '⚖️ mixte', difficile: '🔥 difficile' }[p.level || 'mixte']);
    bits.push(`manche de ${p.roundSeconds || 120} s`);
  }
  if (type === 'quatre') {
    bits.push(`${p.rounds || 3} grilles`, `${p.maxMistakes || 4} erreurs autorisées`);
  }
  if (type === 'frise') {
    bits.push(`${p.rounds || 5} manches`, `${p.cards || 5} cartes`);
  }
  if (type === 'quiadit') {
    if (p.variant === 'celebre') bits.push('⭐ célébrités', `${p.rounds || 10} citations`, `${p.choices === 4 ? 4 : 6} noms proposés`);
    else bits.push(`${p.questionsPerPlayer || 2} question(s) par joueur`);
  }
  if (type === 'sondage') {
    bits.push(`${p.rounds || 8} questions`);
  }
  if (type === 'eclair') {
    bits.push(`${p.count || 20} affirmations`, `${p.answerSeconds || 6} s`);
  }
  if (type === 'english') {
    bits.push(`${p.rounds || 10} phrases`, `${p.answerSeconds || 15} s`);
    if (p.difficulty && p.difficulty !== 'tous') bits.push({ facile: '🟢 facile', moyen: '🟡 moyen', difficile: '🔴 difficile', expert: '🧠 expert' }[p.difficulty]);
  }
  if (type === 'revision') {
    bits.push(`${p.rounds || 12} questions`, `${p.answerSeconds || 20} s`);
    if (p.mode && p.mode !== 'mix') bits.push({ idea: '💡 idée → notion', author: '👤 notion → auteur', concept: '📖 notion → idée', example: '🔍 exemple → notion' }[p.mode]);
    if (p.difficulty && p.difficulty !== 'tous') bits.push({ facile: '🟢 facile', moyen: '🟡 moyen', difficile: '🔴 difficile', expert: '🧠 expert' }[p.difficulty]);
  }
  if (type === 'rebus') {
    bits.push(`${p.rounds || 10} rébus`, p.mode === 'saisie' ? '✍️ réponse tapée' : '🔘 4 propositions');
    if (p.difficulty && p.difficulty !== 'tous') bits.push({ facile: '🟢 facile', moyen: '🟡 moyen', difficile: '🔴 difficile', expert: '🧠 expert' }[p.difficulty]);
  }
  if (type === 'buzzer') {
    bits.push(`${p.rounds || 10} questions`, `buzz ${p.buzzSeconds || 20} s`);
    if (p.level && p.level !== 'mixte') bits.push(p.level === 'difficile' ? '🔴 difficile' : '🟢 classique');
    if (p.penalty === false) bits.push('sans pénalité');
  }
  if (type === 'verites') {
    bits.push(`écriture ${p.writeSeconds || 150} s`, `vote ${p.voteSeconds || 30} s`);
  }
  if (type === 'thermo') {
    bits.push(`${p.rounds || 8} questions`, `${p.answerSeconds || 35} s`);
  }
  if (type === 'pari') {
    bits.push(`${p.rounds || 6} catégories`, `défi ${p.challengeSeconds || 45} s`);
  }
  if (type === 'anagram') {
    bits.push(`${p.rounds || 10} mots`, `${p.answerSeconds || 40} s`);
    if (p.difficulty && p.difficulty !== 'tous') bits.push({ facile: '🟢 facile', moyen: '🟡 moyen', difficile: '🔴 difficile', expert: '🧠 expert' }[p.difficulty]);
  }
  if (type === 'geo') {
    bits.push(`${p.rounds || 8} lieux`, `${p.answerSeconds || 30} s`);
    if (p.themePick) bits.push(`🎯 thème choisi par les joueurs (${p.perTheme || 2} lieu${(p.perTheme || 2) > 1 ? 'x' : ''} chacun)`);
    if (p.borders === false) bits.push('sans frontières');
    if (p.labels) bits.push('🏷️ noms des pays');
    if (p.cities) bits.push('🏙️ villes');
    if (p.difficulty && p.difficulty !== 'tous') bits.push({ facile: '🟢 facile', moyen: '🟡 moyen', difficile: '🔴 difficile' }[p.difficulty]);
  }
  if (type === 'motinterdit') {
    bits.push(`tours de ${p.turnSeconds || 60} s`, `${p.turnsPerPlayer || 1} tour(s) chacun`);
  }
  if (type === 'intrus') {
    bits.push(`${p.rounds || 3} manche${(p.rounds || 3) > 1 ? "s" : ""}`, `questions ${Math.round((p.discussSeconds || 180) / 60 * 10) / 10} min`);
  }
  if (type === 'plusmoins') {
    bits.push(`${p.rounds || 12} duels`, `${p.answerSeconds || 12} s`);
  }
  if (type === 'plaidoirie') {
    bits.push(p.rounds ? `${p.rounds} affaire${p.rounds > 1 ? "s" : ""}` : 'chacun plaide', `${p.pleadSeconds || 60} s de plaidoirie`);
    if (p.devices === false) bits.push('sans procédé imposé');
  }
  if (type === 'estimation') {
    bits.push({ proche: '🎯 le plus proche', sansdepasser: '🚫 sans dépasser', fourchette: '↔️ fourchette', plusmoins: '⬆️⬇️ plus ou moins', mixte: '🔀 mélange' }[p.variant || 'proche'], `${p.rounds || 8} questions`);
    if (p.difficulty && p.difficulty !== 'tous') bits.push({ facile: '🟢 facile', moyen: '🟡 moyen', difficile: '🔴 difficile', expert: '🧠 expert' }[p.difficulty]);
  }
  if (type === 'pousselettres') {
    bits.push(`${p.turnSeconds || 30} s par tour`, `${p.target || 5} lettres à sortir`);
  }
  if (type === 'bluff') {
    bits.push(p.writeFakes === false ? '🔎 devinette seule' : '✍️ bluff');
    bits.push(`${p.rounds || 5} mots`);
  }
  return bits.filter(Boolean).join(' · ');
}

// --- Étape 3 : récapitulatif et lancement ---
function renderStep3() {
  const list = wizard.selectedGames.map((t, i) => {
    const g = availableGames.find(x => x.type === t) || { label: t };
    return `<div class="recap-row"><b>${i + 1}</b><span class="rr-ico">${gameIcon(g)}</span><span>${gameName(g)}<small>${gameSummary(t)}</small></span></div>`;
  }).join('');
  wizardShell(`
      <div class="step-head"><h2>Prêts&nbsp;?</h2><p class="hint">Les joueurs rejoignent avec le code affiché à droite. Lance quand tout le monde est là.</p></div>
      <div class="recap">${list}</div>
      <div class="opt-block" style="text-align:left;margin-top:12px">
        <h4>🎬 Présentation avant chaque jeu</h4>
        <div class="seg">${[[0, 'Aucune'], [5, '5 s'], [8, '8 s'], [12, '12 s']].map(([v, l]) => `<label class="${(wizard.introSeconds ?? 8) === v ? 'on' : ''}"><input type="radio" name="hvIntro" ${(wizard.introSeconds ?? 8) === v ? 'checked' : ''} onchange="wizard.introSeconds = ${v}; saveDraft(); renderStep3()"><b>${l}</b></label>`).join('')}</div>
        <p class="hint">Nom du jeu, règle en une phrase et compte à rebours, sur la TV et les téléphones.</p>
      </div>
      ${wizard.selectedGames.includes('timesup') ? `
        <div class="opt-block" style="text-align:left;margin-top:12px">
          <h4>📺 Time's Up sans téléphones ?</h4>
          <p class="hint">S'il y a moins de 2 téléphones connectés, la partie se joue sur cet écran. Tape les prénoms (facultatif) :</p>
          <input type="text" id="tuNamesStep3" placeholder="ex : Mickaël, Julie, Tom" value="${String((wizard.gameParams.timesup || {}).localPlayersText || '').replace(/"/g, '&quot;')}">
        </div>` : ''}
      <div class="preset-save" id="presetSave">
        <button class="secondary" id="presetOpen">💾 Enregistrer ces réglages</button>
      </div>
      <div class="toolbar" style="justify-content:space-between;align-items:center">
        <button class="secondary" id="backBtn">← Réglages</button>
        <button id="startBtn" class="green big-start">Lancer la soirée</button>
      </div>`);
  document.getElementById('backBtn').onclick = () => goStep(2);
  document.getElementById('startBtn').onclick = startParty;
  document.getElementById('presetOpen').onclick = () => {
    const box = document.getElementById('presetSave');
    const guess = wizard.selectedGames.map(t => gameName(availableGames.find(g => g.type === t) || { label: t })).join(' + ').slice(0, 40);
    box.innerHTML = `<input type="text" id="presetName" maxlength="40" placeholder="Nom (ex : Soirée famille)" value="${escHtml(guess)}">
      <button class="green" id="presetOk">Enregistrer</button><button class="secondary" id="presetCancel">Annuler</button>`;
    const inp = document.getElementById('presetName');
    inp.focus(); inp.select();
    const ok = () => {
      const exists = loadPresets().some(x => x.name.toLowerCase() === inp.value.trim().toLowerCase());
      if (!saveCurrentPreset(inp.value)) { inp.focus(); return; }
      box.innerHTML = `<p class="hint" style="margin:0">✅ ${exists ? 'Réglages mis à jour' : 'Réglages enregistrés'} : retrouve « ${escHtml(inp.value.trim())} » à l'étape 1 (Jeux).</p>`;
    };
    document.getElementById('presetOk').onclick = ok;
    inp.onkeydown = (e) => { if (e.key === 'Enter') ok(); if (e.key === 'Escape') renderStep3(); };
    document.getElementById('presetCancel').onclick = () => renderStep3();
  };
  const tuNames = document.getElementById('tuNamesStep3');
  if (tuNames) tuNames.oninput = () => { gp('timesup').localPlayersText = tuNames.value; saveDraft(); renderPlayers(); };
  renderPlayers();
}

function renderPlayers() {
  const el = document.getElementById('players');
  if (!el) return;
  const connected = players.filter(p => p.connected).length; // les joueurs partis (💤) ne comptent pas
  const minRequired = requiredPhones();
  el.innerHTML = players.map(p => `<div class="player-chip">${escHtml(p.name)}${p.connected ? '' : ' 💤'}</div>`).join('')
    || '<p class="hint" style="margin:0">En attente des joueurs…</p>';
  const count = document.getElementById('joinCount');
  if (count) count.innerHTML = `<b>${connected}</b> joueur${connected > 1 ? 's' : ''} connecté${connected > 1 ? 's' : ''}`
    + (wizard.selectedGames.length && connected < minRequired && !tuWillBeLocal() ? ` · encore ${minRequired - connected} pour commencer` : '');
  const btn = document.getElementById('startBtn');
  if (btn) {
    const ok = (connected >= minRequired || tuWillBeLocal()) && wizard.selectedGames.length > 0 && tuLocalOk();
    btn.disabled = !ok;
    btn.textContent = !ok ? `En attente de ${minRequired} joueurs…`
      : tuWillBeLocal() ? 'Lancer sur cet écran 🎉' : `Lancer la soirée · ${connected} joueurs 🎉`;
  }
}

function tuWillBeLocal() {
  if (!wizard.selectedGames.includes('timesup')) return false;
  const p = wizard.gameParams.timesup || {};
  return !!p.localMode || players.filter(x => x.connected).length < 2;
}

// Nouvelle soirée dans le même salon : tout le monde reste connecté, on revient à l'assistant
// en gardant les jeux et réglages de la soirée précédente.
const LAST_WIZARD_KEY = 'partyclash_host_last_wizard';
socket.on('room:reset', () => {
  clearInterval(autoNextGameTimer);
  activeGameType = null;
  removeEndPartyButton();
  document.body.classList.remove('hv-ingame');
  if (TV_MODE) { renderTvLobby(); return; }
  let last = null;
  try { last = JSON.parse(localStorage.getItem(LAST_WIZARD_KEY) || 'null'); } catch { last = null; }
  if (last) { wizard = last; wizard.step = 1; saveDraft(); renderWizard(); } else startWizard();
});

function startParty() {
  const minRequired = requiredPhones();
  if ((players.filter(p => p.connected).length < minRequired && !tuWillBeLocal()) || wizard.selectedGames.length === 0 || !tuLocalOk()) return;
  const config = { introSeconds: wizard.introSeconds ?? 8 };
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
  localStorage.setItem(LAST_WIZARD_KEY, JSON.stringify(wizard));
  clearDraft();
  socket.emit('host:startParty', { code: roomCode, playlist: wizard.selectedGames, config });
  ensureEndPartyButton();
}

socket.on('room:players', (list) => { players = list; HVUi.setPlayers(list); renderPlayers(); });

// ============================================================
// TRANSITIONS : fin de mini-jeu / fin de soirée
// ============================================================

function ensureEndPartyButton() {
  if (TV_MODE || document.getElementById('endPartyBtn')) return;
  const btn = document.createElement('button');
  btn.id = 'endPartyBtn';
  btn.textContent = '🛑 Terminer la soirée';
  btn.className = 'danger';
  btn.style.cssText = 'position:fixed;bottom:16px;right:16px;z-index:1000;font-size:.85rem;padding:9px 16px;margin:0;background:rgba(10,10,18,.85)';
  btn.onclick = () => {
    if (confirm('Terminer la soirée maintenant et afficher le classement final ?')) hostAction('hub:end');
  };
  document.body.appendChild(btn);
}
function removeEndPartyButton() {
  const btn = document.getElementById('endPartyBtn');
  if (btn) btn.remove();
}

// 🏆 Podium commun à tous les écrans de fin (fin d'un jeu, scores entre deux jeux, fin de soirée).
// list : [{ name, score, rank?, gained? }] ; rangs recalculés (ex aequo partagés) s'ils manquent.
function hvPodium(list, unit = 'pts') {
  const sorted = list.slice().sort((a, b) => (b.score || 0) - (a.score || 0));
  let prev = null, rank = 0;
  const ranked = sorted.map((x, i) => { if (x.rank) return x; if (x.score !== prev) { rank = i + 1; prev = x.score; } return { ...x, rank }; });
  const step = (r, cls, medal) => {
    const g = ranked.filter((x) => x.rank === r);
    return g.length ? `<div class="podium-step ${cls}"><span class="ps-medal">${medal}</span>
      <span class="ps-name">${g.map((x) => escHtml(x.name)).join('<br>')}</span>
      <span class="ps-score">${g[0].score}${unit ? ` <small>${unit}</small>` : ''}</span>${g.length > 1 ? '<small>ex aequo</small>' : ''}
      ${g.some((x) => x.gained) ? `<small>${g.map((x) => (x.gained ? `+${x.gained}` : '')).filter(Boolean).join(' / ')} cette manche</small>` : ''}</div>` : '';
  };
  const rest = ranked.filter((x) => x.rank > 3);
  return `<div class="podium">${step(2, 'p2', '🥈')}${step(1, 'p1', '🥇')}${step(3, 'p3', '🥉')}</div>
    ${rest.length ? `<div class="ranking">${rest.map((x) => `<div class="rk"><b>${x.rank}e</b><span>${escHtml(x.name)}</span>${x.score} ${unit}${x.gained ? `<em>+${x.gained}</em>` : ''}</div>`).join('')}</div>` : ''}`;
}
// Podium d'un mini-jeu à partir de son classement ({ name, points }).
const hvGamePodium = (ranking) => hvPodium((ranking || []).map((r) => ({ name: r.name, score: r.points })));

function scorePills(scores) {
  return scores.map(p => `<div class="pill">${p.name}: ${p.score} pts</div>`).join('');
}

let autoNextGameTimer = null;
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
  const playerScores = data.scores && data.scores.length && !(data.recap && data.recap.noScore) ? hvPodium(data.scores) : '';
  const progress = data.playlistLength ? `<p class="hint">Après ${data.playlistIndex + 1} jeu${data.playlistIndex ? 'x' : ''} sur ${data.playlistLength}</p>` : '';
  app.innerHTML = `
    <div class="screen-title">${data.recap && data.recap.noScore ? 'Bravo !' : '🏆 Classement général'}</div>
    <div class="card wide hv-end">
      ${progress}
      ${teamsHtml}
      ${playerScores}
      ${jokesHtml}
      <button id="nextGameBtn" class="green" style="margin-top:20px">Jeu suivant ▶</button>
      <p class="hint" id="autoNextTxt"></p>
    </div>`;
  document.getElementById('nextGameBtn').onclick = () => { clearInterval(autoNextGameTimer); hostAction('hub:next'); };
  ensureEndPartyButton();
  // Quiz Duel en pilotage automatique : on enchaîne aussi sur la suite de la soirée.
  // (le serveur enchaîne tout seul : la soirée continue même si cet écran est fermé)
  clearInterval(autoNextGameTimer);
  if (data.autoNextAt) {
    const txt = document.getElementById('autoNextTxt');
    const last = data.playlistIndex >= data.playlistLength - 1;
    const tick = () => {
      if (!document.body.contains(txt)) return clearInterval(autoNextGameTimer);
      const left = Math.max(0, Math.ceil((data.autoNextAt - Date.now()) / 1000));
      txt.innerHTML = `${last ? 'Résultats de la soirée' : 'Jeu suivant'} dans ${left} s`
        + (TV_MODE ? '' : ` · <a href="#" onclick="hostAction('hub:cancelAuto');return false">annuler</a>`);
      if (left <= 0) clearInterval(autoNextGameTimer);
    };
    tick();
    autoNextGameTimer = setInterval(tick, 500);
  }
});

socket.on('hub:autoCancelled', () => {
  clearInterval(autoNextGameTimer);
  const txt = document.getElementById('autoNextTxt');
  if (txt) txt.textContent = 'Suite automatique annulée.';
});

socket.on('party:end', ({ scores }) => {
  confetti(120);
  removeEndPartyButton(); // le salon (et son code) est gardé pour une nouvelle soirée
  app.innerHTML = `
    <div class="screen-title">🏆 Résultats de la soirée</div>
    <div class="card wide hv-end">
      ${hvPodium(scores)}
      ${TV_MODE ? `<p class="hint">Nouvelle soirée ? <a href="#" onclick="localStorage.removeItem(TV_KEY);renderTvCode();return false">Changer de code</a></p>`
        : `<button onclick="hostAction('hub:reset')" class="green">🔁 Nouvelle soirée · même code ${roomCode || ''}</button>
           <p class="hint">Les joueurs et l'écran TV restent connectés : pas besoin de rejoindre à nouveau.</p>`}
    </div>`;
});

boot();

// ============================================================
// AJUSTEMENT À L'ÉCRAN : sur la TV (/tv) et pendant les jeux, l'écran entier doit tenir sans
// défiler (impossible de faire défiler avec une télécommande). On réduit l'ensemble juste ce
// qu'il faut à chaque changement d'écran ou de taille de fenêtre.
// ============================================================
let fitQueued = false;
function fitScreen() {
  fitQueued = false;
  const body = document.body;
  const active = TV_MODE || body.classList.contains('hv-ingame');
  body.style.zoom = '';
  if (!active) return;
  const needed = document.documentElement.scrollHeight;
  const avail = window.innerHeight;
  if (needed > avail + 2) body.style.zoom = String(Math.max(0.5, Math.floor((avail / needed) * 1000) / 1000));
}
function queueFit() { if (!fitQueued) { fitQueued = true; requestAnimationFrame(fitScreen); } }
new MutationObserver(queueFit).observe(app, { childList: true, subtree: true, characterData: true });
window.addEventListener('resize', queueFit);

// ============================================================
// DISPATCH générique
// ============================================================

// 🎬 Présentation du jeu qui arrive : nom, genre, règle courte, compte à rebours.
function hvSplitLabel(label) {
  const m = String(label || '').match(/^(\S+)\s+(.*)$/);
  return m && !/[a-z0-9]/i.test(m[1]) ? { icon: m[1], name: m[2] } : { icon: '🎲', name: String(label || '') };
}
let hvIntroTick = null;
socket.on('game:intro', (d) => {
  activeGameType = d.type;
  hvScreenKey = '';
  clearInterval(cgTicker); clearInterval(miscTimerInterval); clearInterval(autoNextGameTimer); clearInterval(hvIntroTick);
  document.body.classList.add('hv-ingame');
  const { icon, name } = hvSplitLabel(d.label);
  app.innerHTML = `${QD_LOGO}${roundBadge(`Jeu ${d.index} / ${d.total}`)}
    <div class="card wide hv-intro">
      <div class="hv-intro-icon">${icon}</div>
      <h1 class="hv-intro-title">${escHtml(name)}</h1>
      <div class="hv-intro-chips">${d.kind ? `<span>${escHtml(d.kind)}</span>` : ''}${d.duration ? `<span>⏱️ ${escHtml(d.duration)}</span>` : ''}<span>👥 ${d.minPlayers}+ joueur${d.minPlayers > 1 ? 's' : ''}</span></div>
      <p class="hv-intro-desc">${escHtml(d.desc).replace(/ ([!?:;»])/g, '\u00a0$1')}</p>
      <div class="hv-intro-go"><span>C'est parti dans</span><div class="timer-ring hv-intro-ring" data-hv-low="3" data-hv-deadline="${d.startsAt}" data-hv-format="n" data-hv-total="${d.seconds * 1000}"></div></div>
    </div>
    ${TV_MODE ? '' : `<div class="toolbar" style="justify-content:center"><button class="secondary" onclick="hostAction('hub:skipIntro')">⏭️ Passer la présentation</button></div>`}`;
  HVTime.kick();
  if (window.HVSfx) HVSfx.play('start');
  let last = null;
  hvIntroTick = setInterval(() => {
    const left = Math.ceil((d.startsAt - HVTime.now()) / 1000);
    if (!document.querySelector('.hv-intro')) return clearInterval(hvIntroTick);
    if (left !== last && left > 0 && left <= 3 && window.HVSfx) HVSfx.play('count');
    last = left;
    if (left <= 0) clearInterval(hvIntroTick);
  }, 200);
});

// Même écran réaffiché (vote reçu, joueur reconnecté…) : même type, même phase, même échéance,
// même manche → on ne rejoue pas les animations d'entrée (sinon tout « clignote » sur la TV).
let hvScreenKey = '';
function hvKeyOf(d) {
  return [d.type, d.phase, d.deadline, d.roundEndsAt, d.turnDeadline, d.voteDeadline, d.round, d.index, d.pass, d.turn, d.matchupIndex, d.storytellerId, d.kind].join('|');
}
socket.on('game:activate', (data) => {
  activeGameType = data.type;
  document.body.classList.add('hv-ingame');
  const key = hvKeyOf(data);
  const same = key === hvScreenKey;
  hvScreenKey = key;
  hvRenderActivate(data);
  hvLastActivate = data;
  hvTurnBanner(data, same);
  if (same) app.querySelectorAll('.card, .logo, .screen-title, .round-badge').forEach(el => { el.style.animation = 'none'; el.classList.add('hv-still'); });
  HVTime.kick();
});
// Bandeau « À X de jouer » bien visible sur la TV quand un seul joueur agit.
function hvTurnBanner(data, same) {
  const who = HVUi.activeOf(data);
  if (!who) return;
  const el = document.createElement('div');
  el.className = `hv-turn${same ? ' hv-still' : ''}`;
  el.innerHTML = `<span class="hv-turn-ico">🎯</span><span>À <b>${escHtml(who.name)}</b> de jouer</span><small>${escHtml(who.verb)}</small>`;
  const anchor = app.querySelector('.round-badge') || app.querySelector('.logo');
  if (anchor) anchor.after(el); else app.prepend(el);
}
function hvRenderActivate(data) {
  ({
    quiplash: renderQuiplash,
    undercover: renderUndercover,
    quizduel: renderQuizduel,
    headsup: renderHeadsup,
    drawchain: renderDrawchain,
    dixit: renderDixit,
    timesup: renderTimesup,
    blancmanger: renderBlancmanger,
    cagnotte: renderCagnotte,
    bluff: renderBluff,
    pousselettres: renderPousse,
    frise: renderFrise,
    quiadit: renderQuiadit,
    sondage: renderSondage,
    eclair: renderEclair,
    english: renderEnglish,
    revision: renderRevision,
    rebus: renderRebus,
    buzzer: renderBuzzer,
    verites: renderVerites,
    thermo: renderThermo,
    pari: renderPari,
    anagram: renderAnagram,
    geo: renderGeo,
    motinterdit: renderMotinterdit,
    intrus: renderIntrus,
    plusmoins: renderPlusmoins,
    plaidoirie: renderPlaidoirie,
    estimation: renderEstimation,
    quatre: renderQuatre
  }[data.type] || (() => {}))(data);
}

let hvLastActivate = null;
socket.on('game:update', (data) => {
  hvUpdateDispatch(data);
  // Changement de joueur actif annoncé par une mise à jour (ex. Undercover : tour de parole).
  if (hvLastActivate && ['currentPlayerId', 'activeId', 'captainId', 'describerId', 'estimatorId', 'storytellerId'].some(k => data[k])) {
    hvLastActivate = { ...hvLastActivate, ...Object.fromEntries(Object.entries(data).filter(([k]) => /(Id|Name)$/.test(k))) };
    app.querySelectorAll('.hv-turn').forEach(el => el.remove());
    hvTurnBanner(hvLastActivate, false);
  }
});
function hvUpdateDispatch(data) {
  ({
    quiplash: updateQuiplash,
    undercover: updateUndercover,
    quizduel: updateQuizduel,
    headsup: updateHeadsup,
    drawchain: updateDrawchain,
    dixit: updateDixit,
    timesup: updateTimesup,
    blancmanger: updateBlancmanger,
    cagnotte: updateCagnotte,
    bluff: updateBluff,
    pousselettres: updatePousse,
    frise: updateFrise,
    quiadit: updateQuiadit,
    sondage: updateSondage,
    eclair: updateEclair,
    english: updateEnglish,
    revision: updateRevision,
    rebus: updateRebus,
    buzzer: updateBuzzer,
    verites: updateVerites,
    thermo: updateThermo,
    pari: updatePari,
    anagram: updateAnagram,
    geo: updateGeo,
    motinterdit: updateMotinterdit,
    intrus: updateIntrus,
    plusmoins: updatePlusmoins,
    plaidoirie: updatePlaidoirie,
    estimation: updateEstimation,
    quatre: updateQuatre
  }[data.type] || (() => {}))(data);
}

socket.on('game:reveal', (data) => {
  ({
    quiplash: revealQuiplash,
    undercover: revealUndercover,
    quizduel: revealQuizduel,
    drawchain: revealDrawchain,
    dixit: revealDixit,
    blancmanger: revealBlancmanger,
    timesup: revealTimesup,
    cagnotte: revealCagnotte,
    bluff: revealBluff,
    pousselettres: revealPousse,
    frise: revealFrise,
    quiadit: revealQuiadit,
    sondage: revealSondage,
    eclair: revealEclair,
    english: revealEnglish,
    revision: revealRevision,
    rebus: revealRebus,
    buzzer: revealBuzzer,
    verites: revealVerites,
    thermo: revealThermo,
    pari: revealPari,
    anagram: revealAnagram,
    geo: revealGeo,
    motinterdit: revealMotinterdit,
    intrus: revealIntrus,
    plusmoins: revealPlusmoins,
    plaidoirie: revealPlaidoirie,
    estimation: revealEstimation,
    quatre: revealQuatre
  }[data.type] || (() => {}))(data);
});

function roundBadge(text) { return `<div class="round-badge">${text}</div>`; }

// Minuteur visuel générique réutilisé par plusieurs jeux (Undercover, Quiz Duel,
// Dessine & Passe, Conteur, Time's Up, Blanc-Manger Coco). Un seul actif à la fois
// puisqu'un seul jeu tourne en même temps sur l'écran host.
let miscTimerInterval = null;
function startMiscTimer(elementId, deadline, totalMs) {
  clearInterval(miscTimerInterval);
  const el = document.getElementById(elementId);
  if (!deadline || !el) return;
  if (totalMs) el.dataset.hvTotal = totalMs; // durée réelle : l'anneau ne repart pas plein si la TV arrive en cours de route
  el.dataset.hvDeadline = deadline; // compte à rebours + anneau gérés par /shared/hvtime.js
  HVTime.kick();
}

// ============================================================
// QUIPLASH
// ============================================================
let qpTimerInterval = null;

function startQpTimer(deadline) {
  clearInterval(qpTimerInterval);
  const el = document.getElementById('qpTimer');
  if (!deadline || !el) return;
  el.dataset.hvDeadline = deadline;
  HVTime.kick();
}

function progressTableHtml(table, label) {
  return `<div class="player-grid">${table.map(p => `<div class="player-chip">${p.name} — ${p.done}/${p.total} ${label}${p.done >= p.total ? ' ✅' : ''}</div>`).join('')}</div>`;
}

function renderQuiplash(data) {
  if (data.phase === 'answering') {
    app.innerHTML = `
      <div class="logo small"><span class="hv-mark"><b>HV</b></span><span class="hv-word"><strong>HVLT</strong><small>Party</small></span></div>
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
      <div class="logo small"><span class="hv-mark"><b>HV</b></span><span class="hv-word"><strong>HVLT</strong><small>Party</small></span></div>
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
      <div class="logo small"><span class="hv-mark"><b>HV</b></span><span class="hv-word"><strong>HVLT</strong><small>Party</small></span></div>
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
      <div class="logo small"><span class="hv-mark"><b>HV</b></span><span class="hv-word"><strong>HVLT</strong><small>Party</small></span></div>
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
const QD_LOGO = '<div class="logo small"><span class="hv-mark"><b>HV</b></span><span class="hv-word"><strong>HVLT</strong><small>Party</small></span></div>';

// ============================================================
// LA CAGNOTTE (quiz à élimination)
// ============================================================
let cgTicker = null;
function cgStartTicker() {
  clearInterval(cgTicker);
  HVTime.kick(); // les [data-cg-deadline] sont mis à jour par /shared/hvtime.js
}
const cgMoney = (n) => `${Number(n || 0).toLocaleString('fr-FR')} 🪙`;
function cgLadder(data) {
  const top = data.ladder.length;
  return `<div class="cg-ladder">${data.ladder.slice().reverse().map((v, i) => {
    const idx = top - i; // 1..top
    const cls = idx === data.step ? 'on' : idx < data.step ? 'reached' : '';
    return `<div class="cg-step ${cls}">${v}</div>`;
  }).join('')}<div class="cg-banked"><small>À l'abri</small><b>${cgMoney(data.banked)}</b></div></div>`;
}
function cgPlayers(data) {
  return `<div class="cg-players">${data.alive.map(p => `<span class="turn-chip ${p.id === data.activeId ? 'active' : ''}">${escHtml(p.name)}</span>`).join('')}
    ${(data.eliminated || []).map(p => `<span class="turn-chip cg-out">${escHtml(p.name)}</span>`).join('')}</div>`;
}
function cgChoices(data) {
  const fb = data.feedback;
  const n = data.choices.length;
  return `<div class="qz-choices" style="--cols:${n >= 4 ? 2 : n}">${data.choices.map((c, i) => {
    let cls = '';
    if (fb) cls = i === fb.correct ? 'is-right' : i === fb.choice ? 'is-wrong' : 'is-dim';
    return `<div class="answer-card ${cls}"><span class="qz-letter">${'ABCD'[i] || i + 1}</span><span class="qz-txt">${escHtml(c)}</span></div>`;
  }).join('')}</div>`;
}
function cgFeedbackLine(data) {
  const fb = data.feedback;
  if (fb) return `<p class="cg-fb ${fb.ok ? 'ok' : 'ko'}">${fb.ok ? '✅' : '❌'} ${escHtml(fb.name)} ${fb.ok ? 'a bon !' : fb.timeout ? 'n\'a pas répondu à temps' : 'se trompe'}</p>`;
  if (data.bankedNow) return `<p class="cg-fb bank">🔐 ${escHtml(data.bankedNow.name)} met ${cgMoney(data.bankedNow.amount)} à l'abri</p>`;
  return `<p class="cg-fb">À toi, <b>${escHtml(data.activeName)}</b> ! <span class="cg-turn" data-cg-deadline="${data.turnDeadline || 0}" data-cg-format="s"></span></p>`;
}
function renderCagnotte(data) {
  clearInterval(cgTicker);
  if (data.phase === 'chain') {
    app.innerHTML = `${QD_LOGO}
      ${roundBadge(`💰 La Cagnotte · Manche ${data.round}`)}
      <div class="cg-head"><span class="timer-ring" data-cg-deadline="${data.roundEndsAt}"></span>
        <span class="pill">Cagnotte de la soirée : <b>${cgMoney(data.pot)}</b></span></div>
      <div class="cg-wrap">
        ${cgLadder(data)}
        <div class="card wide cg-main">
          <div class="hint">${data.icon || ''} ${escHtml(data.theme || '')} ${HVUi.levelChip(!!data.hard)}</div>
          <h2 class="cg-q">${escHtml(data.question)}</h2>
          ${cgChoices(data)}
          ${cgFeedbackLine(data)}
        </div>
      </div>
      ${cgPlayers(data)}
      <div class="toolbar" style="justify-content:center"><button class="secondary" onclick="hostAction('skipPhase')">⏭️ Finir la manche</button></div>`;
  } else if (data.phase === 'roundEnd') {
    app.innerHTML = `${QD_LOGO}
      ${roundBadge(`💰 Fin de la manche ${data.round}`)}
      <div class="card wide">
        <h2 class="title-font">${data.full ? '🎉 Cagnotte remplie !' : '⏱️ Temps écoulé !'}</h2>
        <p style="font-size:1.3rem">Mis à l'abri : <b>${cgMoney(data.banked)}</b>${data.lost ? ` · perdu : <span style="color:var(--danger,#e66)">${cgMoney(data.lost)}</span>` : ''}</p>
        <p class="hint">Cagnotte de la soirée : <b>${cgMoney(data.pot)}</b></p>
        ${cgStatsTable(data.stats, data.strongest, data.weakest)}
        <p class="hint">Prochaine étape : le vote… <span data-cg-deadline="${data.nextAt}" data-cg-format="s"></span></p>
        <button class="secondary" onclick="hostAction('skipPhase')">⏭️ Passer au vote</button>
      </div>`;
  } else if (data.phase === 'vote') {
    app.innerHTML = `${QD_LOGO}
      ${roundBadge('🗳️ Qui doit quitter la partie ?')}
      <div class="card wide">
        <p style="font-size:1.25rem">📱 Chacun vote en secret sur son téléphone.</p>
        <div class="timer-ring" data-cg-deadline="${data.deadline}"></div>
        ${cgStatsTable(data.stats)}
        <div class="progress-wrap"><div class="progress-bar" id="cgvprog" style="width:0%"></div></div>
        <p class="hint" id="cgvtxt">0 / ${data.expected} vote(s)</p>
        <button class="secondary" onclick="hostAction('skipPhase')">⏭️ Résultat maintenant</button>
      </div>`;
  } else if (data.phase === 'eliminated') {
    confetti(15);
    app.innerHTML = `${QD_LOGO}
      ${roundBadge('🗳️ Résultat du vote')}
      <div class="card wide">
        <h2 class="title-font" style="color:var(--yellow)">👋 ${escHtml(data.out.name)} quitte la partie</h2>
        <p class="hint">${data.tie ? 'Égalité des votes : c\'est le moins bon de la manche qui part.' : `${data.votes} vote${data.votes > 1 ? 's' : ''} contre lui/elle.`}</p>
        <div class="cg-ballots">${data.ballots.map(b => `<span class="pill">${escHtml(b.from)} → <b>${escHtml(b.to)}</b></span>`).join('') || '<span class="hint">Aucun vote</span>'}</div>
        <p style="margin-top:14px">${data.finalNext ? `⚔️ Place au <b>duel final</b> : ${data.alive.map(p => escHtml(p.name)).join(' contre ')} !` : `Encore en lice : ${data.alive.map(p => escHtml(p.name)).join(', ')}`}</p>
        <p class="hint">Suite dans <span data-cg-deadline="${data.nextAt}" data-cg-format="s"></span></p>
        <button class="secondary" onclick="hostAction('skipPhase')">➡️ Continuer</button>
      </div>`;
  } else if (data.phase === 'final') {
    const finalist = (f) => `<div class="cg-finalist ${f.id === data.activeId ? 'on' : ''}"><b>${escHtml(f.name)}</b>
      <div class="cg-marks">${Array.from({ length: Math.max(data.perPlayer, f.marks.length) }, (_, i) => `<span class="${f.marks[i] === true ? 'ok' : f.marks[i] === false ? 'ko' : ''}"></span>`).join('')}</div>
      <span class="cg-score">${f.score}</span></div>`;
    app.innerHTML = `${QD_LOGO}
      ${roundBadge(`⚔️ Duel final${data.suddenDeath ? ' · mort subite' : ''} · ${cgMoney(data.pot)} en jeu`)}
      <div class="cg-duel">${data.finalists.map(finalist).join('<span class="cg-vs">VS</span>')}</div>
      <div class="card wide cg-main">
        <div class="hint">${data.icon || ''} ${escHtml(data.theme || '')} ${HVUi.levelChip(!!data.hard)}</div>
        <h2 class="cg-q">${escHtml(data.question)}</h2>
        ${cgChoices(data)}
        ${cgFeedbackLine(data)}
      </div>`;
  }
  cgNoReplay(data);
  cgStartTicker();
}
// Même question réaffichée (correction, mise à l'abri) : pas de nouvelle animation d'entrée,
// sinon la carte « clignote » à chaque réponse.
let cgLastKey = '';
function cgNoReplay(data) {
  const key = `${data.phase}|${data.round || ''}|${data.question || ''}`;
  if (key === cgLastKey) app.querySelectorAll('.card, .logo').forEach(el => { el.style.animation = 'none'; el.classList.add('hv-still'); });
  cgLastKey = key;
}
function cgStatsTable(stats, strongest, weakest) {
  return `<table class="cg-stats"><thead><tr><th>Joueur</th><th>✅</th><th>❌</th><th>🔐 À l'abri</th></tr></thead><tbody>
    ${stats.map(s => `<tr><td>${escHtml(s.name)}${strongest && s.id === strongest.id ? ' <span class="pill">⭐ le plus fort</span>' : ''}${weakest && s.id === weakest.id && (!strongest || weakest.id !== strongest.id) ? ' <span class="pill">🐢 le moins bon</span>' : ''}</td><td>${s.correct}</td><td>${s.wrong}</td><td>${cgMoney(s.banked)}</td></tr>`).join('')}
  </tbody></table>`;
}
function updateCagnotte(data) {
  if (data.kind !== 'voteProgress') return;
  const bar = document.getElementById('cgvprog'), txt = document.getElementById('cgvtxt');
  if (bar) bar.style.width = `${Math.round((data.received / Math.max(1, data.expected)) * 100)}%`;
  if (txt) txt.textContent = `${data.received} / ${data.expected} vote(s)`;
}
function revealCagnotte(data) {
  if (data.phase !== 'end') return;
  clearInterval(cgTicker);
  confetti(80);
  app.innerHTML = `${QD_LOGO}
    ${roundBadge('💰 La Cagnotte · résultat')}
    <div class="card wide">
      ${data.winner ? `<h2 class="title-font" style="color:var(--yellow)">🏆 ${escHtml(data.winner.name)} remporte ${data.pot > 0 ? cgMoney(data.pot) : 'le duel final'} !</h2>` : '<h2 class="title-font">Partie terminée</h2>'}
      <ol class="cg-ranking">${data.ranking.map(r => `<li>${escHtml(r.name)}</li>`).join('')}</ol>
    </div>`;
  addButton('yellow', '🏁 Terminer', () => hostAction('finish'));
}

// ============================================================
// FAUX-SEMBLANT — écran TV / hôte : le mot, les définitions, la révélation
// ============================================================
let bfLastKey = '';
function bfNoReplay(data) {
  const key = `${data.phase}|${data.round}`;
  if (key === bfLastKey) app.querySelectorAll('.card, .logo').forEach(el => { el.style.animation = 'none'; el.classList.add('hv-still'); });
  bfLastKey = key;
}
const bfLetter = (i) => String.fromCharCode(65 + i);
function bfHead(data) {
  return `${QD_LOGO}
    ${roundBadge(`🎭 Faux-Semblant · Mot ${data.round} / ${data.totalRounds}`)}
    <div class="bf-word">${escHtml(data.word)}</div>`;
}
function bfProgress(data, what) {
  const pct = Math.round((data.received / Math.max(1, data.expected)) * 100);
  return `<div class="bf-progress"><div class="bar"><span id="bfprog" style="width:${pct}%"></span></div>
    <small id="bftxt">${data.received} / ${data.expected} ${what}</small></div>`;
}
function renderBluff(data) {
  clearInterval(cgTicker);
  if (data.phase === 'write') {
    app.innerHTML = `${bfHead(data)}
      <div class="card wide">
        <div class="cg-head"><span class="timer-ring" data-cg-deadline="${data.deadline}"></span></div>
        <p class="bf-lead">✍️ Sur vos téléphones, inventez une <b>fausse définition</b> crédible pour ce mot.</p>
        <p class="hint">Chaque joueur qui choisira la vôtre vous rapportera des points. La vraie se cache parmi elles !</p>
        ${bfProgress(data, 'définition(s)')}
      </div>
      <div class="toolbar" style="justify-content:center"><button class="secondary" onclick="hostAction('skipPhase')">⏭️ Passer au vote</button></div>`;
  } else if (data.phase === 'vote') {
    app.innerHTML = `${bfHead(data)}
      <div class="card wide">
        <div class="cg-head"><span class="timer-ring" data-cg-deadline="${data.deadline}"></span></div>
        <p class="bf-lead">🔎 Une seule de ces définitions est la vraie. Votez sur vos téléphones !</p>
        <ol class="bf-options">${data.options.map((o, i) => `<li><span class="qz-letter">${bfLetter(i)}</span><span>${escHtml(o.text)}</span></li>`).join('')}</ol>
        ${bfProgress(data, 'vote(s)')}
      </div>
      <div class="toolbar" style="justify-content:center"><button class="secondary" onclick="hostAction('skipPhase')">⏭️ Révéler</button></div>`;
  } else if (data.phase === 'reveal') {
    const opts = data.options.slice().sort((a, b) => (b.real - a.real) || (b.voters.length - a.voters.length));
    app.innerHTML = `${bfHead(data)}
      <div class="card wide">
        <p class="bf-truth">✅ ${escHtml(data.definition)}</p>
        ${data.knewIt.length ? `<p class="hint">🤓 ${data.knewIt.map(escHtml).join(', ')} connaissai${data.knewIt.length > 1 ? 'en' : ''}t déjà la vraie définition !</p>` : ''}
        <ol class="bf-options bf-reveal">${opts.map(o => `
          <li class="${o.real ? 'real' : ''}">
            <span>${o.real ? '✅' : o.house ? '🎲' : '🎭'}</span>
            <div><div>${escHtml(o.text)}</div>
              <small>${o.real ? 'La vraie définition' : o.house ? 'Fausse définition du jeu' : `Inventée par <b>${o.authors.map(escHtml).join(', ')}</b>`}
              ${o.voters.length ? ` · ${o.real ? 'trouvée' : 'choisie'} par ${o.voters.map(escHtml).join(', ')}` : o.real ? ' · personne ne l\'a trouvée !' : ''}</small></div>
          </li>`).join('')}</ol>
        <div class="player-grid">${data.gains.filter(g => g.points).map(g => `<div class="pill">${escHtml(g.name)} +${g.points}</div>`).join('') || '<span class="hint">Personne ne marque sur ce mot.</span>'}</div>
        <p class="hint">${data.isLast ? 'Résultats' : 'Mot suivant'} dans <span data-cg-deadline="${data.nextAt}" data-cg-format="s"></span></p>
      </div>
      <div class="toolbar" style="justify-content:center"><button class="secondary" onclick="hostAction('skipPhase')">⏭️ ${data.isLast ? 'Résultats' : 'Mot suivant'}</button></div>`;
  }
  bfNoReplay(data);
  cgStartTicker();
}
function updateBluff(data) {
  if (data.kind !== 'progress') return;
  const bar = document.getElementById('bfprog'), txt = document.getElementById('bftxt');
  if (bar) bar.style.width = `${Math.round((data.received / Math.max(1, data.expected)) * 100)}%`;
  if (txt) txt.textContent = txt.textContent.replace(/^\d+ \/ \d+/, `${data.received} / ${data.expected}`);
}
function revealBluff(data) {
  if (data.phase !== 'end') return;
  clearInterval(cgTicker);
  confetti(80);
  app.innerHTML = `${QD_LOGO}
    ${roundBadge('🎭 Faux-Semblant · résultat')}
    <div class="card wide">
      ${data.bestBluffer ? `<h2 class="title-font" style="color:var(--yellow)">🎭 Roi du bluff : ${escHtml(data.bestBluffer.name)} (${data.bestBluffer.fooled} joueur${data.bestBluffer.fooled > 1 ? 's' : ''} piégé${data.bestBluffer.fooled > 1 ? 's' : ''})</h2>` : '<h2 class="title-font">Partie terminée</h2>'}
      ${data.ranking && data.ranking.length && data.ranking[0].points !== undefined ? hvGamePodium(data.ranking) : ''}
      <table class="cg-stats hv-stats"><thead><tr><th>Joueur</th><th>🔎 Trouvées</th><th>🎭 Piégés</th><th>Points</th></tr></thead><tbody>
        ${data.ranking.map(r => `<tr><td>${escHtml(r.name)}</td><td>${r.found}</td><td>${r.fooled}</td><td><b>${r.points}</b></td></tr>`).join('')}
      </tbody></table>
    </div>`;
  addButton('yellow', '🏁 Terminer', () => hostAction('finish'));
}

// ============================================================
// POUSSE-LETTRES — écran TV : la piste de lettres entre les deux camps
// ============================================================
let plBoardEl = null;   // la piste est gardée d'un écran à l'autre pour que les lettres glissent
let plBoardDepth = 0;
let plLastKey = '';
function plBuildBoard(depth, board) {
  plBoardDepth = depth;
  const el = document.createElement('div');
  el.className = 'pl-board';
  el.style.setProperty('--rows', 2 * depth + 3);
  el.style.setProperty('--cols', board.length);
  let rows = '';
  for (let r = 0; r < 2 * depth + 3; r++) {
    const cls = r === 0 ? 'camp top' : r === 2 * depth + 2 ? 'camp bottom' : r === depth + 1 ? 'mid' : '';
    rows += `<div class="pl-row ${cls}" style="--r:${r}"></div>`;
  }
  el.innerHTML = rows + board.map((t, i) => `<div class="pl-tile" data-l="${t.letter}" style="--c:${i}">${t.letter}</div>`).join('');
  plBoardEl = el;
}
function plSetTile(t) {
  const tile = plBoardEl && plBoardEl.querySelector(`.pl-tile[data-l="${t.letter}"]`);
  if (!tile) return;
  tile.style.setProperty('--r', plBoardDepth + 1 - t.pos);
  tile.classList.toggle('out', t.out !== null);
  tile.classList.toggle('out0', t.out === 0);
  tile.classList.toggle('out1', t.out === 1);
}
function plMountBoard(data, moves) {
  if (!plBoardEl || plBoardDepth !== data.depth || data.turn === 1 && !moves && data.board.every(t => t.pos === 0)) plBuildBoard(data.depth, data.board);
  const slot = document.getElementById('plSlot');
  if (slot) slot.replaceWith(plBoardEl);
  if (moves && moves.length && !document.body.classList.contains('no-anim')) {
    // Les lettres glissent une à une, dans l'ordre du mot.
    moves.forEach((m, i) => setTimeout(() => {
      plSetTile(m);
      const tile = plBoardEl.querySelector(`.pl-tile[data-l="${m.letter}"]`);
      if (tile) { tile.classList.remove('bump'); void tile.offsetWidth; tile.classList.add('bump'); }
      if (window.HVSfx) HVSfx.play(m.out !== null ? 'bank' : 'count', 60);
    }, 350 + i * 260));
    setTimeout(() => data.board.forEach(plSetTile), 400 + moves.length * 260);
  } else {
    data.board.forEach(plSetTile);
  }
}
function plTeams(data) {
  const t = data.teams;
  const pill = (i) => `<div class="pl-team t${i} ${data.team === i ? 'on' : ''}">
      <div class="pl-tname">${t[i].icon} ${escHtml(t[i].name)}</div>
      <div class="pl-outs">${Array.from({ length: data.target }, (_, k) => `<span class="${k < t[i].outs ? 'full' : ''}"></span>`).join('')}</div>
      <small>${t[i].players.map(p => escHtml(p.name)).join(' · ')}</small></div>`;
  return { top: pill(1), bottom: pill(0) };
}
function renderPousse(data) {
  clearInterval(cgTicker);
  const T = plTeams(data);
  const active = data.teams[data.team] || {};
  let center = '';
  let tools = '';
  if (data.phase === 'turn') {
    center = `<div class="pl-cat">${escHtml(data.category)}</div>
      <p class="pl-sub">${active.icon} <b>${escHtml(active.name)}</b>${data.replay ? ' rejoue' : ''} · ${escHtml(data.captainName)} écrit le mot <span class="timer-ring sm" data-cg-deadline="${data.deadline}"></span></p>`;
    tools = `<button class="secondary" onclick="hostAction('skipPhase')">⏭️ Passer le tour</button>`;
  } else if (data.phase === 'check') {
    center = `<div class="pl-cat dim">${escHtml(data.category)}</div>
      <div class="pl-word">${escHtml(data.word)}</div>
      <p class="pl-sub">${data.moves.length ? `${data.moves.length} déplacement${data.moves.length > 1 ? 's' : ''}` : 'Aucune lettre de ce mot sur la piste'} · l'équipe adverse peut contester <span data-cg-deadline="${data.deadline}" data-cg-format="s"></span></p>`;
    tools = `<button class="secondary" onclick="hostAction('skipPhase')">✅ Valider</button>`;
  } else if (data.phase === 'vote') {
    center = `<div class="pl-cat dim">${escHtml(data.category)}</div>
      <div class="pl-word">${escHtml(data.word)}</div>
      <p class="pl-sub">⚖️ ${escHtml(data.contesterName)} conteste : votez sur vos téléphones (orthographe et catégorie) <span data-cg-deadline="${data.deadline}" data-cg-format="s"></span></p>
      <div class="bf-progress"><div class="bar"><span id="bfprog" style="width:${Math.round(100 * data.received / Math.max(1, data.expected))}%"></span></div><small id="bftxt">${data.received} / ${data.expected} vote(s)</small></div>`;
    tools = `<button class="secondary" onclick="hostAction('skipPhase')">⏭️ Clore le vote</button>`;
  } else if (data.phase === 'verdict') {
    center = `<div class="pl-word ${data.refused ? 'ko' : 'ok'}">${escHtml(data.word)}</div>
      <p class="pl-sub">${data.refused ? `❌ Mot refusé (${data.no} contre ${data.yes}) : les lettres reviennent, tour perdu.` : `✅ Mot validé (${data.yes} pour, ${data.no} contre) : contestation rejetée, ${escHtml(active.name)} rejoue !`}</p>`;
  } else if (data.phase === 'timeout') {
    center = `<div class="pl-word ko">⌛ Temps écoulé</div><p class="pl-sub">${escHtml(active.name)} n'a pas trouvé de mot.</p>`;
  }
  const hist = (data.history || []).slice().reverse().map(h => `<span class="pill ${h.refused ? 'pl-ref' : ''}">${data.teams[h.team].icon} ${h.word ? escHtml(h.word) : '⌛'}</span>`).join('');
  app.innerHTML = `${QD_LOGO}
    ${roundBadge(`🔤 Pousse-Lettres · Tour ${data.turn}`)}
    <div class="card wide pl-card">
      ${T.top}
      <div id="plSlot"></div>
      ${T.bottom}
      <div class="pl-center">${center}</div>
      ${hist ? `<div class="pl-hist">${hist}</div>` : ''}
    </div>
    <div class="toolbar" style="justify-content:center">${tools}<button class="secondary" onclick="hostAction('finishNow')">🏁 Arrêter la partie</button></div>`;
  plMountBoard(data, data.phase === 'check' ? data.moves : null);
  const key = `${data.phase}|${data.turn}`;
  if (key === plLastKey) app.querySelectorAll('.card, .logo').forEach(el => { el.style.animation = 'none'; el.classList.add('hv-still'); });
  plLastKey = key;
  if (window.HVSfx && data.phase === 'verdict') HVSfx.play(data.refused ? 'bad' : 'good');
  if (window.HVSfx && data.phase === 'timeout') HVSfx.play('bad');
  cgStartTicker();
}
function updatePousse(data) {
  if (data.kind !== 'progress') return;
  const bar = document.getElementById('bfprog'), txt = document.getElementById('bftxt');
  if (bar) bar.style.width = `${Math.round((data.received / Math.max(1, data.expected)) * 100)}%`;
  if (txt) txt.textContent = `${data.received} / ${data.expected} vote(s)`;
}
function revealPousse(data) {
  if (data.phase !== 'end') return;
  clearInterval(cgTicker);
  const w = data.teams[data.winner];
  if (!data.error) confetti(90);
  app.innerHTML = `${QD_LOGO}
    ${roundBadge('🔤 Pousse-Lettres · résultat')}
    <div class="card wide pl-card">
      ${data.error ? `<h2 class="title-font">${escHtml(data.error)}</h2>` : `<h2 class="title-font" style="color:var(--yellow)">${w.icon} ${escHtml(w.name)} gagne !</h2>
      <p class="pl-sub">${data.outs[0]} lettre${data.outs[0] > 1 ? 's' : ''} sortie${data.outs[0] > 1 ? 's' : ''} pour ${escHtml(data.teams[0].name)}, ${data.outs[1]} pour ${escHtml(data.teams[1].name)}${data.tie ? ' : égalité, l\'équipe qui a joué en second l\'emporte' : ''} · ${data.words} mot${data.words > 1 ? 's' : ''} joués</p>`}
      <div id="plSlot"></div>
      <div class="player-grid">${scorePills(data.scores)}</div>
    </div>`;
  plMountBoard({ ...data, turn: 0 }, null);
  plBoardEl = null;
  addButton('yellow', '🏁 Terminer', () => hostAction('finish'));
}

// ============================================================
// À VUE DE NEZ — écran TV : la question, puis la ligne graduée des estimations
// ============================================================
const ES_VARIANTS = {
  proche: ['🎯 Le plus proche', 'La réponse la plus proche gagne.'],
  sansdepasser: ['🚫 Sans dépasser', 'Le plus proche… sans aller au-dessus de la vraie valeur !'],
  fourchette: ['↔️ Fourchette', 'Donnez un intervalle : s\'il contient la réponse, plus il est étroit, plus il rapporte.'],
  plusmoins: ['⬆️⬇️ Plus ou moins', 'Un joueur estime, les autres parient : la vraie valeur est-elle au-dessus ou en dessous ?'],
};
let esLastKey = '';
function esFmt(n, unit) {
  if (typeof n !== 'number') return '?';
  // Les années (sans unité) s'écrivent sans espace : 1789, pas 1 789.
  return n.toLocaleString('fr-FR', { maximumFractionDigits: 3, useGrouping: !!unit || Math.abs(n) >= 10000 });
}
const esWithUnit = (n, unit) => `${esFmt(n, unit)}${unit ? ` ${escHtml(unit)}` : ''}`;
function esHead(data) {
  const v = ES_VARIANTS[data.variant] || ES_VARIANTS.proche;
  return `${QD_LOGO}
    ${roundBadge(`📏 À Vue de Nez · Question ${data.round} / ${data.totalRounds}`)}
    <div class="es-variant">${v[0]}</div>`;
}
function esProgress(data, what) {
  return `<div class="bf-progress"><div class="bar"><span id="esprog" style="width:${Math.round(100 * data.received / Math.max(1, data.expected))}%"></span></div>
    <small id="estxt">${data.received} / ${data.expected} ${what}</small></div>`;
}
// Place les étiquettes sur plusieurs rangées pour qu'elles ne se chevauchent pas.
function esLanes(items, minGap) {
  const lanes = [];
  items.slice().sort((a, b) => a.pct - b.pct).forEach(it => {
    let k = lanes.findIndex(last => it.pct - last >= minGap);
    if (k < 0) { k = lanes.length; lanes.push(-Infinity); }
    lanes[k] = it.pct;
    it.lane = k;
  });
  return lanes.length;
}
function esLine(data) {
  const span = data.max - data.min || Math.max(1, Math.abs(data.answer) * 0.2);
  const lo = data.min - span * 0.08, hi = data.max + span * 0.08;
  const pct = (v) => Math.max(0, Math.min(100, ((v - lo) / (hi - lo)) * 100));
  const ans = pct(data.answer);
  let marks = '';
  if (data.variant === 'fourchette') {
    const bars = data.entries.map(e => ({ e, pct: pct(e.low), end: pct(e.high) }));
    bars.sort((a, b) => a.pct - b.pct);
    marks = bars.map((b, i) => `<div class="es-bar ${b.e.ok ? 'ok' : 'ko'} ${b.end > 62 ? 'lab-left' : ''}" style="--l:${b.pct}%;--w:${Math.max(0.8, b.end - b.pct)}%;--row:${i};--d:${i * 0.12}s">
        <span>${escHtml(b.e.name)} · ${esFmt(b.e.low, data.unit)} – ${esFmt(b.e.high, data.unit)}</span></div>`).join('');
    return `<div class="es-line fourchette" style="--rows:${bars.length}">${marks}
      <div class="es-axis"></div>
      <div class="es-answer" style="--l:${ans}%;--d:${0.4 + bars.length * 0.12}s"><b>${esWithUnit(data.answer, data.unit)}</b></div></div>`;
  }
  const items = data.entries.filter(e => typeof e.value === 'number').map(e => ({ e, pct: pct(e.value) }));
  const lanes = esLanes(items, 11);
  marks = items.map((it, i) => `<div class="es-mark ${it.e.ok ? 'ok' : 'ko'} ${it.e.rank === 1 ? 'best' : ''}" style="--l:${it.pct}%;--lane:${it.lane};--d:${i * 0.12}s">
      <span>${escHtml(it.e.name)}<small>${esFmt(it.e.value, data.unit)}</small></span></div>`).join('');
  return `<div class="es-line" style="--lanes:${Math.max(1, lanes)}">${marks}
    <div class="es-axis"></div>
    <div class="es-answer" style="--l:${ans}%;--d:${0.4 + items.length * 0.12}s"><b>${esWithUnit(data.answer, data.unit)}</b></div></div>`;
}
function renderEstimation(data) {
  clearInterval(cgTicker);
  const q = `${HVUi.levelChip(data.level)}<div class="es-q">${escHtml(data.question)}</div>${data.unit ? `<p class="es-unit">Réponse en <b>${escHtml(data.unit)}</b></p>` : ''}`;
  const timer = `<div class="cg-head"><span class="timer-ring" data-cg-deadline="${data.deadline}"></span></div>`;
  let body = '', tool = '';
  if (data.phase === 'answer') {
    body = `${timer}${q}<p class="hint">${(ES_VARIANTS[data.variant] || [])[1] || ''}</p>${esProgress(data, 'réponse(s)')}`;
    tool = '⏭️ Révéler';
  } else if (data.phase === 'estimate') {
    body = `${timer}${q}<p class="es-lead">🎯 <b>${escHtml(data.estimatorName)}</b> donne son estimation…</p><p class="hint">Les autres parieront ensuite : plus ou moins ?</p>`;
    tool = '⏭️ Passer';
  } else if (data.phase === 'bet') {
    body = `${timer}${q}<p class="es-lead">${escHtml(data.estimatorName)} dit :</p><div class="es-big">${esWithUnit(data.estimate, data.unit)}</div>
      <p class="es-lead">⬆️ Plus ou ⬇️ moins ? Pariez sur vos téléphones !</p>${esProgress(data, 'pari(s)')}`;
    tool = '⏭️ Révéler';
  } else if (data.phase === 'reveal') {
    let extra = '';
    if (data.variant === 'plusmoins') {
      const up = data.entries.filter(e => e.bet === 'plus'), down = data.entries.filter(e => e.bet === 'moins');
      const truth = data.estimate === null ? null : data.answer > data.estimate ? 'plus' : data.answer < data.estimate ? 'moins' : 'exact';
      extra = data.estimate === null ? '<p class="hint">Pas d\'estimation donnée : personne ne marque.</p>' : `
        <p class="es-lead">${escHtml(data.estimatorName)} avait dit <b>${esWithUnit(data.estimate, data.unit)}</b> : ${truth === 'exact' ? '🎯 dans le mille !' : truth === 'plus' ? 'c\'était <b>plus</b> ⬆️' : 'c\'était <b>moins</b> ⬇️'}</p>
        <div class="es-bets"><div class="${truth === 'plus' ? 'win' : ''}"><h4>⬆️ Plus</h4>${up.map(e => `<span class="pill">${escHtml(e.name)}</span>`).join('') || '<small>personne</small>'}</div>
        <div class="${truth === 'moins' ? 'win' : ''}"><h4>⬇️ Moins</h4>${down.map(e => `<span class="pill">${escHtml(e.name)}</span>`).join('') || '<small>personne</small>'}</div></div>`;
    }
    const gains = data.entries.filter(e => e.points).sort((a, b) => b.points - a.points)
      .map(e => `<div class="pill">${e.exact ? '🎯 ' : ''}${escHtml(e.name)} +${e.points}</div>`).join('');
    body = `<div class="es-q sm">${escHtml(data.question)}</div>
      ${data.variant === 'plusmoins' ? `<div class="es-big es-pop">${esWithUnit(data.answer, data.unit)}</div>` : (data.entries.length ? esLine(data) : `<div class="es-big es-pop">${esWithUnit(data.answer, data.unit)}</div><p class="hint">Personne n'a répondu.</p>`)}
      ${extra}
      ${data.note ? `<p class="es-note">💡 ${escHtml(data.note)}</p>` : ''}
      <div class="player-grid">${gains || '<span class="hint">Personne ne marque sur cette question.</span>'}</div>
      <p class="hint">${data.isLast ? 'Résultats' : 'Question suivante'} dans <span data-cg-deadline="${data.nextAt}" data-cg-format="s"></span></p>`;
    tool = data.isLast ? '⏭️ Résultats' : '⏭️ Question suivante';
  }
  app.innerHTML = `${esHead(data)}<div class="card wide es-card">${body}</div>
    ${tool ? `<div class="toolbar" style="justify-content:center"><button class="secondary" onclick="hostAction('skipPhase')">${tool}</button></div>` : ''}`;
  const key = `${data.phase}|${data.round}`;
  if (key === esLastKey) app.querySelectorAll('.card, .logo, .es-variant').forEach(el => { el.style.animation = 'none'; el.classList.add('hv-still'); });
  esLastKey = key;
  if (window.HVSfx && data.phase === 'reveal' && data.entries.some(e => e.exact)) setTimeout(() => HVSfx.play('good'), 900);
  cgStartTicker();
}
function updateEstimation(data) {
  if (data.kind !== 'progress') return;
  const bar = document.getElementById('esprog'), txt = document.getElementById('estxt');
  if (bar) bar.style.width = `${Math.round((data.received / Math.max(1, data.expected)) * 100)}%`;
  if (txt) txt.textContent = txt.textContent.replace(/^\d+ \/ \d+/, `${data.received} / ${data.expected}`);
}
function revealEstimation(data) {
  if (data.phase !== 'end') return;
  clearInterval(cgTicker);
  if (!data.error) confetti(80);
  app.innerHTML = `${QD_LOGO}
    ${roundBadge('📏 À Vue de Nez · résultat')}
    <div class="card wide">
      ${data.error ? `<h2 class="title-font">${escHtml(data.error)}</h2>` : `<h2 class="title-font" style="color:var(--yellow)">👃 Meilleur flair : ${escHtml(data.ranking[0].name)}</h2>`}
      ${data.ranking && data.ranking.length && data.ranking[0].points !== undefined ? hvGamePodium(data.ranking) : ''}
      <table class="cg-stats hv-stats"><thead><tr><th>Joueur</th><th>🥇 Plus proche</th><th>🎯 Pile</th><th>Points</th></tr></thead><tbody>
        ${data.ranking.map(r => `<tr><td>${escHtml(r.name)}</td><td>${r.best}</td><td>${r.exact}</td><td><b>${r.points}</b></td></tr>`).join('')}
      </tbody></table>
    </div>`;
  addButton('yellow', '🏁 Terminer', () => hostAction('finish'));
}

// ============================================================
// QUATRE À QUATRE — écran TV : la grille, la progression de chacun, les 4 groupes
// ============================================================
let q4LastKey = '';
function q4Progress(players, maxMistakes) {
  return players.map(p => `<div class="q4-pl ${p.done ? 'done' : ''}">
      <b>${escHtml(p.name)}</b>
      <span class="q4-slots">${[0, 1, 2, 3].map(i => `<i class="${p.levels[i] !== undefined ? `lv${p.levels[i]}` : ''}"></i>`).join('')}</span>
      <span class="q4-miss">${Array.from({ length: maxMistakes }, (_, i) => `<em class="${i < p.mistakes ? 'on' : ''}"></em>`).join('')}</span>
    </div>`).join('');
}
function renderQuatre(data) {
  clearInterval(cgTicker);
  if (data.phase === 'play') {
    app.innerHTML = `${QD_LOGO}
      ${roundBadge(`🔗 Quatre à Quatre · Grille ${data.round} / ${data.totalRounds}`)}
      <div class="card wide q4-card">
        <div class="cg-head"><span class="timer-ring" data-cg-deadline="${data.deadline}"></span></div>
        <p class="hint">Trouvez les 4 groupes de 4 sur vos téléphones. Attention aux pièges !</p>
        <div class="q4-grid">${data.words.map((w, i) => `<div class="q4-w" style="--d:${i * 0.03}s">${escHtml(w)}</div>`).join('')}</div>
        <div class="q4-progress" id="q4prog">${q4Progress(data.players, data.maxMistakes)}</div>
      </div>
      <div class="toolbar" style="justify-content:center"><button class="secondary" onclick="hostAction('skipPhase')">⏭️ Révéler</button></div>`;
    q4Max = data.maxMistakes;
  } else if (data.phase === 'reveal') {
    app.innerHTML = `${QD_LOGO}
      ${roundBadge(`🔗 Quatre à Quatre · Grille ${data.round} / ${data.totalRounds}`)}
      <div class="card wide q4-card">
        <div class="q4-groups">${data.groups.map((g, i) => `<div class="q4-group lv${g.level}" style="--d:${0.2 + i * 0.35}s"><b>${escHtml(g.label)}</b><span>${g.words.map(escHtml).join(' · ')}</span></div>`).join('')}</div>
        <div class="player-grid">${data.results.map(r => `<div class="pill">${r.first ? '⚡ ' : ''}${escHtml(r.name)} · ${r.found}/4 · +${r.points}</div>`).join('')}</div>
        <p class="hint">${data.isLast ? 'Résultats' : 'Grille suivante'} dans <span data-cg-deadline="${data.nextAt}" data-cg-format="s"></span></p>
      </div>
      <div class="toolbar" style="justify-content:center"><button class="secondary" onclick="hostAction('skipPhase')">⏭️ ${data.isLast ? 'Résultats' : 'Grille suivante'}</button></div>`;
  }
  const key = `${data.phase}|${data.round}`;
  if (key === q4LastKey) app.querySelectorAll('.card, .logo').forEach(el => { el.style.animation = 'none'; el.classList.add('hv-still'); });
  q4LastKey = key;
  cgStartTicker();
}
let q4Max = 4;
function updateQuatre(data) {
  if (data.kind !== 'progress') return;
  const el = document.getElementById('q4prog');
  if (el) el.innerHTML = q4Progress(data.players, q4Max);
  if (window.HVSfx) HVSfx.play('tick', 200);
}
function revealQuatre(data) {
  if (data.phase !== 'end') return;
  clearInterval(cgTicker);
  if (!data.error) confetti(80);
  app.innerHTML = `${QD_LOGO}
    ${roundBadge('🔗 Quatre à Quatre · résultat')}
    <div class="card wide">
      ${data.error ? `<h2 class="title-font">${escHtml(data.error)}</h2>` : `<h2 class="title-font" style="color:var(--yellow)">🔗 Champion des liens : ${escHtml(data.ranking[0].name)}</h2>`}
      ${data.ranking && data.ranking.length && data.ranking[0].points !== undefined ? hvGamePodium(data.ranking) : ''}
      <table class="cg-stats hv-stats"><thead><tr><th>Joueur</th><th>Groupes trouvés</th><th>Grilles parfaites</th><th>Points</th></tr></thead><tbody>
        ${data.ranking.map(r => `<tr><td>${escHtml(r.name)}</td><td>${r.groups}</td><td>${r.perfect}</td><td><b>${r.points}</b></td></tr>`).join('')}
      </tbody></table>
    </div>`;
  addButton('yellow', '🏁 Terminer', () => hostAction('finish'));
}

// ============================================================
// FRISE EXPRESS — écran TV : les cartes en vrac, puis la frise révélée carte par carte
// ============================================================
let frLastKey = '';
const frYear = (y) => (y < 0 ? `${-y} av. J.-C.` : String(y));
function renderFrise(data) {
  clearInterval(cgTicker);
  if (data.phase === 'order') {
    app.innerHTML = `${QD_LOGO}
      ${roundBadge(`📅 Frise Express · Manche ${data.round} / ${data.totalRounds}`)}
      <div class="card wide fr-card">
        <div class="cg-head"><span class="timer-ring" data-cg-deadline="${data.deadline}"></span></div>
        <p class="es-lead">Rangez ces événements du <b>plus ancien</b> au <b>plus récent</b> sur vos téléphones !</p>
        <div class="fr-pile">${data.cards.map((c, i) => `<div class="fr-card-item" style="--d:${i * 0.08}s;--rot:${(i % 2 ? 1 : -1) * (1 + (i % 3))}deg">${escHtml(c.label)}</div>`).join('')}</div>
        <div class="bf-progress"><div class="bar"><span id="frprog" style="width:${Math.round(100 * data.received / Math.max(1, data.expected))}%"></span></div><small id="frtxt">${data.received} / ${data.expected} frise(s)</small></div>
      </div>
      <div class="toolbar" style="justify-content:center"><button class="secondary" onclick="hostAction('skipPhase')">⏭️ Révéler</button></div>`;
  } else if (data.phase === 'reveal') {
    app.innerHTML = `${QD_LOGO}
      ${roundBadge(`📅 Frise Express · Manche ${data.round} / ${data.totalRounds}`)}
      <div class="card wide fr-card">
        <div class="fr-line">${data.cards.map((c, i) => `<div class="fr-step" style="--d:${0.3 + i * 0.45}s"><div class="fr-year">${frYear(c.year)}</div><div class="fr-dot"></div><div class="fr-label">${escHtml(c.label)}</div></div>`).join('')}</div>
        <div class="player-grid fr-res" style="--d:${0.5 + data.cards.length * 0.45}s">${data.results.map(r => `<div class="pill">${r.perfect ? '🎯 ' : ''}${escHtml(r.name)} · ${r.answered ? `${r.correct}/${data.total}` : '—'} · +${r.points}</div>`).join('')}</div>
        <p class="hint">${data.isLast ? 'Résultats' : 'Manche suivante'} dans <span data-cg-deadline="${data.nextAt}" data-cg-format="s"></span></p>
      </div>
      <div class="toolbar" style="justify-content:center"><button class="secondary" onclick="hostAction('skipPhase')">⏭️ ${data.isLast ? 'Résultats' : 'Manche suivante'}</button></div>`;
    if (window.HVSfx && !document.body.classList.contains('no-anim')) data.cards.forEach((_, i) => setTimeout(() => HVSfx.play('count', 50), 300 + i * 450));
  }
  const key = `${data.phase}|${data.round}`;
  if (key === frLastKey) app.querySelectorAll('.card, .logo').forEach(el => { el.style.animation = 'none'; el.classList.add('hv-still'); });
  frLastKey = key;
  cgStartTicker();
}
function updateFrise(data) {
  if (data.kind !== 'progress') return;
  const bar = document.getElementById('frprog'), txt = document.getElementById('frtxt');
  if (bar) bar.style.width = `${Math.round((data.received / Math.max(1, data.expected)) * 100)}%`;
  if (txt) txt.textContent = `${data.received} / ${data.expected} frise(s)`;
}
function revealFrise(data) {
  if (data.phase !== 'end') return;
  clearInterval(cgTicker);
  if (!data.error) confetti(80);
  app.innerHTML = `${QD_LOGO}
    ${roundBadge('📅 Frise Express · résultat')}
    <div class="card wide">
      ${data.error ? `<h2 class="title-font">${escHtml(data.error)}</h2>` : `<h2 class="title-font" style="color:var(--yellow)">⏳ Maître du temps : ${escHtml(data.ranking[0].name)}</h2>`}
      ${data.ranking && data.ranking.length && data.ranking[0].points !== undefined ? hvGamePodium(data.ranking) : ''}
      <table class="cg-stats hv-stats"><thead><tr><th>Joueur</th><th>Cartes bien placées</th><th>Frises parfaites</th><th>Points</th></tr></thead><tbody>
        ${data.ranking.map(r => `<tr><td>${escHtml(r.name)}</td><td>${r.placed}</td><td>${r.perfect}</td><td><b>${r.points}</b></td></tr>`).join('')}
      </tbody></table>
    </div>`;
  addButton('yellow', '🏁 Terminer', () => hostAction('finish'));
}

// ============================================================
// QUI A DIT ÇA ? — écran TV : la réponse anonyme, le vote, puis l'auteur démasqué
// ============================================================
let qdaLastKey = '';
function qdaProgress(data, what) {
  return `<div class="bf-progress"><div class="bar"><span id="qdaprog" style="width:${Math.round(100 * data.received / Math.max(1, data.expected))}%"></span></div><small id="qdatxt">${data.received} / ${data.expected} ${what}</small></div>`;
}
function renderQuiadit(data) {
  clearInterval(cgTicker);
  let body = '', tool = '';
  if (data.phase === 'write') {
    body = `<div class="cg-head"><span class="timer-ring" data-cg-deadline="${data.deadline}"></span></div>
      <p class="es-lead">🤫 Répondez en secret aux ${data.perPlayer > 1 ? `${data.perPlayer} questions` : 'questions'} sur vos téléphones.</p>
      <p class="hint">Les réponses seront affichées sans nom : à vous de deviner qui a écrit quoi !</p>${qdaProgress(data, 'joueur(s) prêt(s)')}`;
    tool = '⏭️ Passer au vote';
  } else if (data.phase === 'vote') {
    body = `<div class="cg-head"><span class="timer-ring" data-cg-deadline="${data.deadline}"></span></div>
      <p class="qda-prompt">${escHtml(data.prompt)}</p>
      <div class="qda-answer">« ${escHtml(data.answer)} »</div>
      <p class="es-lead">🕵️ Qui a écrit ça ? Votez sur vos téléphones !</p>${qdaProgress(data, 'vote(s)')}`;
    tool = '⏭️ Révéler';
  } else if (data.phase === 'cvote') {
    body = `<div class="cg-head"><span class="timer-ring" data-cg-deadline="${data.deadline}"></span></div>
      <div class="qda-answer qda-quote">« ${escHtml(data.quote)} »</div>
      <div class="qda-choices n${data.choices.length}">${data.choices.map((c, i) => `<span style="--d:${0.3 + i * 0.07}s">${escHtml(c)}</span>`).join('')}</div>
      <p class="es-lead">⭐ Qui a dit ça ? Répondez sur vos téléphones !</p>${qdaProgress(data, 'réponse(s)')}`;
    tool = '⏭️ Révéler';
  } else if (data.phase === 'creveal') {
    body = `<div class="qda-answer sm qda-quote">« ${escHtml(data.quote)} »</div>
      <div class="qda-author">C'était <b>${escHtml(data.author)}</b> !</div>
      ${data.source ? `<p class="hint qda-source">${escHtml(data.source)}</p>` : ''}
      <div class="qda-choices n${data.choices.length} done">${data.choices.map((c, i) => `<span class="${c.correct ? 'ok' : 'ko'}" style="--d:${0.4 + i * 0.06}s">${escHtml(c.name)}${c.voters.length ? `<small>${c.voters.map(escHtml).join(', ')}</small>` : ''}</span>`).join('')}</div>
      <div class="player-grid">${data.gains.map(g => `<div class="pill">${escHtml(g.name)} +${g.points}</div>`).join('') || '<span class="hint">Personne n\'a trouvé !</span>'}</div>
      <p class="hint">${data.isLast ? 'Résultats' : 'Citation suivante'} dans <span data-cg-deadline="${data.nextAt}" data-cg-format="s"></span></p>`;
    tool = data.isLast ? '⏭️ Résultats' : '⏭️ Suivante';
  } else if (data.phase === 'reveal') {
    body = `<p class="qda-prompt">${escHtml(data.prompt)}</p>
      <div class="qda-answer sm">« ${escHtml(data.answer)} »</div>
      <div class="qda-author">C'était <b>${escHtml(data.authorName)}</b> !</div>
      <div class="qda-votes">${data.votes.map((v, i) => `<span class="pill ${v.ok ? 'ok' : 'ko'}" style="--d:${0.6 + i * 0.08}s">${escHtml(v.voter)} → ${escHtml(v.target)} ${v.ok ? '✅' : '❌'}</span>`).join('') || '<span class="hint">Personne n\'a voté.</span>'}</div>
      <div class="player-grid">${data.gains.sort((a, b) => b.points - a.points).map(g => `<div class="pill">${escHtml(g.name)} +${g.points}</div>`).join('')}</div>
      <p class="hint">${data.isLast ? 'Résultats' : 'Réponse suivante'} dans <span data-cg-deadline="${data.nextAt}" data-cg-format="s"></span></p>`;
    tool = data.isLast ? '⏭️ Résultats' : '⏭️ Suivante';
  }
  const badge = data.phase === 'write' ? '🗣️ Qui a dit ça ? · À vos réponses'
    : data.variant === 'celebre' ? `⭐ Qui a dit ça ? · Citation ${data.index} / ${data.total}` : `🗣️ Qui a dit ça ? · Réponse ${data.index} / ${data.total}`;
  app.innerHTML = `${QD_LOGO}${roundBadge(badge)}<div class="card wide qda-card">${body}</div>
    <div class="toolbar" style="justify-content:center"><button class="secondary" onclick="hostAction('skipPhase')">${tool}</button></div>`;
  const key = `${data.phase}|${data.index || 0}`;
  if (key === qdaLastKey) app.querySelectorAll('.card, .logo').forEach(el => { el.style.animation = 'none'; el.classList.add('hv-still'); });
  qdaLastKey = key;
  cgStartTicker();
}
function updateQuiadit(data) {
  if (data.kind !== 'progress') return;
  const bar = document.getElementById('qdaprog'), txt = document.getElementById('qdatxt');
  if (bar) bar.style.width = `${Math.round((data.received / Math.max(1, data.expected)) * 100)}%`;
  if (txt) txt.textContent = txt.textContent.replace(/^\d+ \/ \d+/, `${data.received} / ${data.expected}`);
}
function revealQuiadit(data) {
  if (data.phase !== 'end') return;
  clearInterval(cgTicker);
  if (!data.error) confetti(80);
  app.innerHTML = `${QD_LOGO}
    ${roundBadge('🗣️ Qui a dit ça ? · résultat')}
    <div class="card wide">
      ${data.error ? `<h2 class="title-font">${escHtml(data.error)}</h2>` : data.variant === 'celebre' ? `<h2 class="title-font" style="color:var(--yellow)">⭐ Incollable : ${escHtml(data.ranking[0].name)}</h2>` : `<h2 class="title-font" style="color:var(--yellow)">🕵️ Meilleur détective : ${escHtml(data.ranking[0].name)}</h2>
      ${data.sphinx ? `<p class="es-lead">🗿 Le plus mystérieux : <b>${escHtml(data.sphinx.name)}</b> (${data.sphinx.fooled} fois pas démasqué)</p>` : ''}`}
      ${data.ranking && data.ranking.length && data.ranking[0].points !== undefined ? hvGamePodium(data.ranking) : ''}
      <table class="cg-stats hv-stats"><thead><tr><th>Joueur</th><th>🕵️ Bien deviné</th>${data.variant === 'celebre' ? '' : '<th>🗿 A dérouté</th>'}<th>Points</th></tr></thead><tbody>
        ${data.ranking.map(r => `<tr><td>${escHtml(r.name)}</td><td>${r.found}</td>${data.variant === 'celebre' ? '' : `<td>${r.fooled}</td>`}<td><b>${r.points}</b></td></tr>`).join('')}
      </tbody></table>
    </div>`;
  addButton('yellow', '🏁 Terminer', () => hostAction('finish'));
}

// ============================================================
// SONDAGE MAISON — écran TV : la question, puis les barres de votes qui montent
// ============================================================
let soLastKey = '';
function renderSondage(data) {
  clearInterval(cgTicker);
  const badge = roundBadge(`🔥 Sondage Maison · ${data.round} / ${data.totalRounds}`);
  if (data.phase === 'vote') {
    app.innerHTML = `${QD_LOGO}${badge}
      <div class="card wide so-card">
        <div class="cg-head"><span class="timer-ring" data-cg-deadline="${data.deadline}"></span></div>
        <h2 class="so-q">${escHtml(data.question)}</h2>
        <p class="es-lead">Votez en secret sur vos téléphones (on peut voter pour soi !)</p>
        <div class="bf-progress"><div class="bar"><span id="soprog" style="width:${Math.round(100 * data.received / Math.max(1, data.expected))}%"></span></div><small id="sotxt">${data.received} / ${data.expected} vote(s)</small></div>
      </div>
      <div class="toolbar" style="justify-content:center"><button class="secondary" onclick="hostAction('skipPhase')">⏭️ Dévoiler</button></div>`;
  } else if (data.phase === 'reveal') {
    const max = Math.max(1, ...data.bars.map(b => b.votes));
    app.innerHTML = `${QD_LOGO}${badge}
      <div class="card wide so-card">
        <h2 class="so-q sm">${escHtml(data.question)}</h2>
        <div class="so-bars">${data.bars.map((b, i) => `<div class="so-row ${b.top ? 'top' : ''}" style="--d:${0.15 + i * 0.12}s">
          <span class="so-name">${b.top ? '👑 ' : ''}${escHtml(b.name)}</span>
          <span class="so-bar"><i style="--w:${Math.round(100 * b.votes / max)}%"></i></span>
          <span class="so-n">${b.votes}</span>
          <small class="so-voters">${b.voters.map(escHtml).join(', ')}</small></div>`).join('')}</div>
        ${data.winners.length ? `<p class="es-lead">La maison a parlé : <b>${data.winners.map(escHtml).join(' & ')}</b></p>` : '<p class="hint">Aucun vote…</p>'}
        <div class="player-grid">${data.gains.sort((a, b) => b.points - a.points).map(g => `<div class="pill">${escHtml(g.name)} +${g.points}</div>`).join('')}</div>
        <p class="hint">${data.isLast ? 'Résultats' : 'Question suivante'} dans <span data-cg-deadline="${data.nextAt}" data-cg-format="s"></span></p>
      </div>
      <div class="toolbar" style="justify-content:center"><button class="secondary" onclick="hostAction('skipPhase')">⏭️ ${data.isLast ? 'Résultats' : 'Suivante'}</button></div>`;
  }
  const key = `${data.phase}|${data.round}`;
  if (key === soLastKey) app.querySelectorAll('.card, .logo').forEach(el => { el.style.animation = 'none'; el.classList.add('hv-still'); });
  else if (data.phase === 'reveal' && window.HVSfx) setTimeout(() => HVSfx.play('reveal', 200), 200);
  soLastKey = key;
  cgStartTicker();
}
function updateSondage(data) {
  if (data.kind !== 'progress') return;
  const bar = document.getElementById('soprog'), txt = document.getElementById('sotxt');
  if (bar) bar.style.width = `${Math.round((data.received / Math.max(1, data.expected)) * 100)}%`;
  if (txt) txt.textContent = `${data.received} / ${data.expected} vote(s)`;
}
function revealSondage(data) {
  if (data.phase !== 'end') return;
  clearInterval(cgTicker);
  if (!data.error) confetti(80);
  app.innerHTML = `${QD_LOGO}
    ${roundBadge('🔥 Sondage Maison · résultat')}
    <div class="card wide">
      ${data.error ? `<h2 class="title-font">${escHtml(data.error)}</h2>` : `<h2 class="title-font" style="color:var(--yellow)">🔮 Meilleur sondeur : ${escHtml(data.ranking[0].name)}</h2>
      ${data.star ? `<p class="es-lead">👑 Star de la soirée : <b>${escHtml(data.star.name)}</b> (élu·e ${data.star.elected} fois)</p>` : ''}`}
      ${data.ranking && data.ranking.length && data.ranking[0].points !== undefined ? hvGamePodium(data.ranking) : ''}
      <table class="cg-stats hv-stats"><thead><tr><th>Joueur</th><th>🔮 Avec la majorité</th><th>👑 Élu·e</th><th>Points</th></tr></thead><tbody>
        ${data.ranking.map(r => `<tr><td>${escHtml(r.name)}</td><td>${r.majority}</td><td>${r.elected}</td><td><b>${r.points}</b></td></tr>`).join('')}
      </tbody></table>
    </div>`;
  addButton('yellow', '🏁 Terminer', () => hostAction('finish'));
}

// ============================================================
// VRAI OU FAUX ÉCLAIR — écran TV : l'affirmation + barre de temps, puis VRAI / FAUX
// ============================================================
let ecLastKey = '';
function renderEclair(data) {
  clearInterval(cgTicker);
  const badge = roundBadge(`🚦 Vrai ou Faux Éclair · ${data.index} / ${data.total}`);
  const key = `${data.phase}|${data.index}`;
  const same = key === ecLastKey;
  if (data.phase === 'answer') {
    const left = Math.max(0, data.deadline - Date.now());
    app.innerHTML = `${QD_LOGO}${badge}
      <div class="card wide ec-card">
        <div class="ec-time"><i data-hv-bar="${data.deadline}" data-hv-total="${data.answerMs || ''}"></i></div>
        <h2 class="ec-q">${escHtml(data.statement)}</h2>
        <div class="ec-choices"><span class="ec-v">VRAI</span><span class="ec-f">FAUX</span></div>
        <div class="bf-progress"><div class="bar"><span id="ecprog" style="width:${Math.round(100 * data.received / Math.max(1, data.expected))}%"></span></div><small id="ectxt">${data.received} / ${data.expected} réponse(s)</small></div>
      </div>
      <div class="toolbar" style="justify-content:center"><button class="secondary" onclick="hostAction('skipPhase')">⏭️ Révéler</button></div>`;
  } else if (data.phase === 'reveal') {
    app.innerHTML = `${QD_LOGO}${badge}
      <div class="card wide ec-card">
        <h2 class="ec-q sm">${escHtml(data.statement)}</h2>
        <div class="ec-answer ${data.correct ? 'v' : 'f'}">${data.correct ? 'VRAI' : 'FAUX'}</div>
        ${data.explication ? `<p class="ec-expl">${escHtml(data.explication)}</p>` : ''}
        <p class="es-lead">${data.good} bonne(s) réponse(s)${data.fastest ? ` · ⚡ ${escHtml(data.fastest.name)} en ${(data.fastest.ms / 1000).toFixed(1)} s` : ''}</p>
        <div class="player-grid">${data.results.slice().sort((a, b) => b.points - a.points).map(r => `<div class="pill ${r.ok ? 'ok' : r.answered ? 'ko' : ''}">${escHtml(r.name)} ${r.points > 0 ? `+${r.points}` : r.points < 0 ? r.points : '·'}${r.streak >= 3 ? ` 🔥${r.streak}` : ''}</div>`).join('')}</div>
      </div>
      <div class="toolbar" style="justify-content:center"><button class="secondary" onclick="hostAction('skipPhase')">⏭️ ${data.isLast ? 'Résultats' : 'Suivante'}</button></div>`;
    if (!same && window.HVSfx) HVSfx.play(data.good ? 'good' : 'bad', 200);
  }
  if (same) app.querySelectorAll('.card, .logo').forEach(el => { el.style.animation = 'none'; el.classList.add('hv-still'); });
  ecLastKey = key;
}
function updateEclair(data) {
  if (data.kind !== 'progress') return;
  const bar = document.getElementById('ecprog'), txt = document.getElementById('ectxt');
  if (bar) bar.style.width = `${Math.round((data.received / Math.max(1, data.expected)) * 100)}%`;
  if (txt) txt.textContent = `${data.received} / ${data.expected} réponse(s)`;
}
function revealEclair(data) {
  if (data.phase !== 'end') return;
  clearInterval(cgTicker);
  if (!data.error) confetti(80);
  app.innerHTML = `${QD_LOGO}
    ${roundBadge('🚦 Vrai ou Faux Éclair · résultat')}
    <div class="card wide">
      ${data.error ? `<h2 class="title-font">${escHtml(data.error)}</h2>` : `<h2 class="title-font" style="color:var(--yellow)">⚡ Plus rapide que l'éclair : ${escHtml(data.ranking[0].name)}</h2>`}
      ${data.ranking && data.ranking.length && data.ranking[0].points !== undefined ? hvGamePodium(data.ranking) : ''}
      <table class="cg-stats hv-stats"><thead><tr><th>Joueur</th><th>✅ Justes</th><th>❌ Fausses</th><th>🔥 Meilleure série</th><th>Points</th></tr></thead><tbody>
        ${data.ranking.map(r => `<tr><td>${escHtml(r.name)}</td><td>${r.good} / ${data.total}</td><td>${r.bad}</td><td>${r.best}</td><td><b>${r.points}</b></td></tr>`).join('')}
      </tbody></table>
    </div>`;
  addButton('yellow', '🏁 Terminer', () => hostAction('finish'));
}

// ============================================================
// SO BRITISH ! — écran TV : la phrase française + 4 versions anglaises
// ============================================================
let enLastKey = '';
function renderEnglish(data) {
  clearInterval(cgTicker);
  const badge = roundBadge(`🎩 So British ! · ${data.index} / ${data.total}`);
  const key = `${data.phase}|${data.index}`;
  const same = key === enLastKey;
  const L = ['A', 'B', 'C', 'D'];
  if (data.phase === 'answer') {
    const left = Math.max(0, data.deadline - Date.now());
    app.innerHTML = `${QD_LOGO}${badge}
      <div class="card wide en-card">
        <div class="ec-time"><i data-hv-bar="${data.deadline}" data-hv-total="${data.answerMs || ''}"></i></div>
        <p class="en-ask">Comment dit-on en anglais ? ${HVUi.levelChip(data.level)}</p>
        <h2 class="en-fr">« ${escHtml(data.fr)} »</h2>
        <div class="en-choices">${data.choices.map((c, i) => `<div class="en-ch"><b>${L[i]}</b><span>${escHtml(c)}</span></div>`).join('')}</div>
        <div class="bf-progress"><div class="bar"><span id="enprog" style="width:${Math.round(100 * data.received / Math.max(1, data.expected))}%"></span></div><small id="entxt">${data.received} / ${data.expected} réponse(s)</small></div>
      </div>
      <div class="toolbar" style="justify-content:center"><button class="secondary" onclick="hostAction('skipPhase')">⏭️ Révéler</button></div>`;
  } else if (data.phase === 'reveal') {
    app.innerHTML = `${QD_LOGO}${badge}
      <div class="card wide en-card">
        <h2 class="en-fr sm">« ${escHtml(data.fr)} »</h2>
        <div class="en-choices done">${data.choices.map((c, i) => `<div class="en-ch ${c.correct ? 'ok' : 'ko'}"><b>${c.correct ? '✓' : L[i]}</b><span>${escHtml(c.text)}</span>${c.voters.length ? `<small>${c.voters.map(escHtml).join(', ')}</small>` : ''}</div>`).join('')}</div>
        ${data.note ? `<p class="ec-expl">💡 ${escHtml(data.note)}</p>` : ''}
        <p class="es-lead">${data.nGood} bonne(s) réponse(s)${data.fastest ? ` · ⚡ ${escHtml(data.fastest.name)} en ${(data.fastest.ms / 1000).toFixed(1)} s` : ''}</p>
        <div class="player-grid">${data.results.slice().sort((a, b) => b.points - a.points).map(r => `<div class="pill ${r.ok ? 'ok' : r.answered ? 'ko' : ''}">${escHtml(r.name)} ${r.points ? `+${r.points}` : '·'}${r.streak >= 3 ? ` 🔥${r.streak}` : ''}</div>`).join('')}</div>
      </div>
      <div class="toolbar" style="justify-content:center"><button class="secondary" onclick="hostAction('skipPhase')">⏭️ ${data.isLast ? 'Résultats' : 'Suivante'}</button></div>`;
    if (!same && window.HVSfx) HVSfx.play(data.nGood ? 'good' : 'bad', 200);
  }
  if (same) app.querySelectorAll('.card, .logo').forEach(el => { el.style.animation = 'none'; el.classList.add('hv-still'); });
  enLastKey = key;
}
function updateEnglish(data) {
  if (data.kind !== 'progress') return;
  const bar = document.getElementById('enprog'), txt = document.getElementById('entxt');
  if (bar) bar.style.width = `${Math.round((data.received / Math.max(1, data.expected)) * 100)}%`;
  if (txt) txt.textContent = `${data.received} / ${data.expected} réponse(s)`;
}
function revealEnglish(data) {
  if (data.phase !== 'end') return;
  clearInterval(cgTicker);
  if (!data.error) confetti(80);
  app.innerHTML = `${QD_LOGO}
    ${roundBadge('🎩 So British ! · résultat')}
    <div class="card wide">
      ${data.error ? `<h2 class="title-font">${escHtml(data.error)}</h2>` : (data.ranking[0] && data.ranking[0].points > 0 ? `<h2 class="title-font" style="color:var(--yellow)">🎩 Gentleman du jour : ${escHtml(data.ranking[0].name)}</h2>` : `<h2 class="title-font">😅 Personne n'a marqué de point</h2>`) + ``}
      ${data.ranking && data.ranking.length && data.ranking[0].points !== undefined ? hvGamePodium(data.ranking) : ''}
      <table class="cg-stats hv-stats"><thead><tr><th>Joueur</th><th>✅ Justes</th><th>🔥 Meilleure série</th><th>Points</th></tr></thead><tbody>
        ${data.ranking.map(r => `<tr><td>${escHtml(r.name)}</td><td>${r.good} / ${data.total}</td><td>${r.best}</td><td><b>${r.points}</b></td></tr>`).join('')}
      </tbody></table>
    </div>`;
  addButton('yellow', '🏁 Terminer', () => hostAction('finish'));
}
// ============================================================
// RÉVISIONS FLASH — écran TV : une fiche interrogée sous un angle, puis la fiche complète
// ============================================================
let rvLastKey = '';
function rvFiche(f) {
  return `<div class="rv-fiche">
    <p class="rv-fpack">${escHtml(f.icon || '🎓')} ${escHtml(f.pack || '')}</p>
    <h3 class="rv-fconcept">${escHtml(f.concept)}</h3>
    ${f.author || f.year ? `<p class="rv-fauthor">${escHtml(f.author || '')}${f.author && f.year ? ' · ' : ''}${escHtml(f.year || '')}</p>` : ''}
    <p class="rv-fidea">${escHtml(f.idea)}</p>
    ${f.example ? `<p class="rv-fex">💡 ${escHtml(f.example)}</p>` : ''}
  </div>`;
}
function rvPrompt(data) {
  const quoted = data.mode === 'idea' || data.mode === 'example';
  return `<p class="en-ask">${escHtml(data.ask)} ${HVUi.levelChip(data.level)}${data.recall ? ' <span class="hv-lv rv-recall">🔁 Rappel</span>' : ''}</p>
    <h2 class="rv-prompt ${quoted ? 'q' : ''} ${data.prompt.length > 110 ? 'long' : ''}">${quoted ? '« ' : ''}${escHtml(data.prompt)}${quoted ? ' »' : data.mode === 'concept' ? ' ?' : ' ?'}</h2>`;
}
function renderRevision(data) {
  clearInterval(cgTicker);
  const badge = roundBadge(`🎓 Révisions Flash · ${data.index} / ${data.total}`);
  const key = `${data.phase}|${data.index}`;
  const same = key === rvLastKey;
  const L = ['A', 'B', 'C', 'D'];
  const long = data.mode === 'concept' ? ' long' : '';
  if (data.phase === 'answer') {
    app.innerHTML = `${QD_LOGO}${badge}
      <div class="card wide en-card rv-card">
        <div class="ec-time"><i data-hv-bar="${data.deadline}" data-hv-total="${data.answerMs || ''}"></i></div>
        ${rvPrompt(data)}
        <div class="en-choices${long}">${data.choices.map((c, i) => `<div class="en-ch"><b>${L[i]}</b><span>${escHtml(c)}</span></div>`).join('')}</div>
        <div class="bf-progress"><div class="bar"><span id="rvprog" style="width:${Math.round(100 * data.received / Math.max(1, data.expected))}%"></span></div><small id="rvtxt">${data.received} / ${data.expected} réponse(s)</small></div>
      </div>
      <div class="toolbar" style="justify-content:center"><button class="secondary" onclick="hostAction('skipPhase')">⏭️ Révéler</button></div>`;
  } else if (data.phase === 'reveal') {
    app.innerHTML = `${QD_LOGO}${badge}
      <div class="card wide en-card rv-card">
        <div class="en-choices done sm${long}">${data.choices.map((c, i) => `<div class="en-ch ${c.correct ? 'ok' : 'ko'}"><b>${c.correct ? '✓' : L[i]}</b><span>${escHtml(c.text)}</span>${c.voters.length ? `<small>${c.voters.map(escHtml).join(', ')}</small>` : ''}</div>`).join('')}</div>
        ${rvFiche(data.fiche)}
        <p class="es-lead">${data.nGood} bonne(s) réponse(s)${data.fastest ? ` · ⚡ ${escHtml(data.fastest.name)} en ${(data.fastest.ms / 1000).toFixed(1)} s` : ''}${data.willReturn ? ' · 🔁 Cette fiche reviendra plus tard' : ''}</p>
        <div class="player-grid">${data.results.slice().sort((a, b) => b.points - a.points).map(r => `<div class="pill ${r.ok ? 'ok' : r.answered ? 'ko' : ''}">${escHtml(r.name)} ${r.points ? `+${r.points}` : '·'}${r.streak >= 3 ? ` 🔥${r.streak}` : ''}</div>`).join('')}</div>
      </div>
      <div class="toolbar" style="justify-content:center"><button class="secondary" onclick="hostAction('skipPhase')">⏭️ ${data.isLast ? 'Résultats' : 'Suivante'}</button></div>`;
    if (!same && window.HVSfx) HVSfx.play(data.nGood ? 'good' : 'bad', 200);
  }
  if (same) app.querySelectorAll('.card, .logo').forEach(el => { el.style.animation = 'none'; el.classList.add('hv-still'); });
  rvLastKey = key;
}
function updateRevision(data) {
  if (data.kind !== 'progress') return;
  const bar = document.getElementById('rvprog'), txt = document.getElementById('rvtxt');
  if (bar) bar.style.width = `${Math.round((data.received / Math.max(1, data.expected)) * 100)}%`;
  if (txt) txt.textContent = `${data.received} / ${data.expected} réponse(s)`;
}
function revealRevision(data) {
  if (data.phase !== 'end') return;
  clearInterval(cgTicker);
  if (!data.error) confetti(60);
  app.innerHTML = `${QD_LOGO}
    ${roundBadge('🎓 Révisions Flash · résultat')}
    <div class="card wide">
      ${data.error ? `<h2 class="title-font">${escHtml(data.error)}</h2>` : (data.ranking[0] && data.ranking[0].points > 0 ? `<h2 class="title-font" style="color:var(--yellow)">🎓 Major de promo : ${escHtml(data.ranking[0].name)}</h2>` : `<h2 class="title-font">😅 Personne n'a marqué de point</h2>`) + ``}
      ${!data.error && data.ranking.length ? hvGamePodium(data.ranking) : ''}
      <table class="cg-stats hv-stats"><thead><tr><th>Joueur</th><th>✅ Justes</th><th>🔥 Meilleure série</th><th>Points</th></tr></thead><tbody>
        ${data.ranking.map(r => `<tr><td>${escHtml(r.name)}</td><td>${r.good} / ${data.total}</td><td>${r.best}</td><td><b>${r.points}</b></td></tr>`).join('')}
      </tbody></table>
      ${data.review && data.review.length ? `<div class="rv-review"><h4>📌 Fiches à revoir</h4>${data.review.map(f => `<div><b>${escHtml(f.concept)}</b>${f.author ? ` <small>· ${escHtml(f.author)}</small>` : ''}<p>${escHtml(f.idea)}</p></div>`).join('')}</div>` : (data.error ? '' : '<p class="es-lead">🏅 Aucune fiche ratée : tout est su !</p>')}
    </div>`;
  addButton('yellow', '🏁 Terminer', () => hostAction('finish'));
}
// ============================================================
// RÉBUS EMOJI — écran TV : de gros emojis à déchiffrer
// ============================================================
let rbLastKey = '';
function renderRebus(data) {
  clearInterval(cgTicker);
  const badge = roundBadge(`🧩 Rébus Emoji · ${data.index} / ${data.total}`);
  const key = `${data.phase}|${data.index}`;
  const same = key === rbLastKey;
  const L = ['A', 'B', 'C', 'D'];
  if (data.phase === 'answer') {
    app.innerHTML = `${QD_LOGO}${badge}
      <div class="card wide en-card rb-card">
        <div class="ec-time"><i data-hv-bar="${data.deadline}" data-hv-total="${data.answerMs || ''}"></i></div>
        <p class="en-ask">${escHtml(data.packIcon || '🧩')} ${escHtml(data.hint || 'Que représentent ces emojis ?')} ${HVUi.levelChip(data.level)}</p>
        <div class="rb-emoji">${escHtml(data.emoji)}</div>
        ${data.mode === 'choix'
          ? `<div class="en-choices">${data.choices.map((c, i) => `<div class="en-ch"><b>${L[i]}</b><span>${escHtml(c)}</span></div>`).join('')}</div>`
          : `<p class="rb-mask" id="rbmask">✍️ Tapez votre réponse sur le téléphone · ${data.letters} lettres</p>`}
        <div class="bf-progress"><div class="bar"><span id="rbprog" style="width:${Math.round(100 * data.received / Math.max(1, data.expected))}%"></span></div><small id="rbtxt">${data.received} / ${data.expected} ${data.mode === 'choix' ? 'réponse(s)' : 'fini(s)'}</small></div>
      </div>
      <div class="toolbar" style="justify-content:center"><button class="secondary" onclick="hostAction('skipPhase')">⏭️ Révéler</button></div>`;
  } else if (data.phase === 'reveal') {
    app.innerHTML = `${QD_LOGO}${badge}
      <div class="card wide en-card rb-card">
        <div class="rb-emoji sm">${escHtml(data.emoji)}</div>
        <h2 class="rb-answer">${escHtml(data.answer)}</h2>
        ${data.choices ? `<div class="en-choices done sm">${data.choices.map((c, i) => `<div class="en-ch ${c.correct ? 'ok' : 'ko'}"><b>${c.correct ? '✓' : L[i]}</b><span>${escHtml(c.text)}</span>${c.voters.length ? `<small>${c.voters.map(escHtml).join(', ')}</small>` : ''}</div>`).join('')}</div>` : ''}
        <p class="es-lead">${data.nGood} bonne(s) réponse(s)${data.fastest ? ` · ⚡ ${escHtml(data.fastest.name)} en ${(data.fastest.ms / 1000).toFixed(1)} s` : ''}</p>
        <div class="player-grid">${data.results.slice().sort((a, b) => b.points - a.points).map(r => `<div class="pill ${r.ok ? 'ok' : r.answered ? 'ko' : ''}" ${r.text && !r.ok ? `title="${escHtml(r.text)}"` : ''}>${escHtml(r.name)} ${r.points ? `+${r.points}` : '·'}${r.streak >= 3 ? ` 🔥${r.streak}` : ''}</div>`).join('')}</div>
      </div>
      <div class="toolbar" style="justify-content:center"><button class="secondary" onclick="hostAction('skipPhase')">⏭️ ${data.isLast ? 'Résultats' : 'Suivant'}</button></div>`;
    if (!same && window.HVSfx) HVSfx.play(data.nGood ? 'good' : 'bad', 200);
  }
  if (same) app.querySelectorAll('.card, .logo').forEach(el => { el.style.animation = 'none'; el.classList.add('hv-still'); });
  rbLastKey = key;
}
function updateRebus(data) {
  if (data.kind === 'hint') {
    const m = document.getElementById('rbmask');
    if (m) { m.innerHTML = `💡 <span class="rb-hint">${escHtml(data.mask)}</span>`; m.classList.add('on'); }
    return;
  }
  if (data.kind !== 'progress') return;
  const bar = document.getElementById('rbprog'), txt = document.getElementById('rbtxt');
  if (bar) bar.style.width = `${Math.round((data.received / Math.max(1, data.expected)) * 100)}%`;
  if (txt) txt.textContent = `${data.received} / ${data.expected} ${txt.textContent.includes('fini') ? 'fini(s)' : 'réponse(s)'}`;
}
function revealRebus(data) {
  if (data.phase !== 'end') return;
  clearInterval(cgTicker);
  if (!data.error) confetti(70);
  app.innerHTML = `${QD_LOGO}
    ${roundBadge('🧩 Rébus Emoji · résultat')}
    <div class="card wide">
      ${data.error ? `<h2 class="title-font">${escHtml(data.error)}</h2>` : (data.ranking[0] && data.ranking[0].points > 0 ? `<h2 class="title-font" style="color:var(--yellow)">🧩 Roi du rébus : ${escHtml(data.ranking[0].name)}</h2>` : `<h2 class="title-font">😅 Personne n'a marqué de point</h2>`) + ``}
      ${!data.error && data.ranking.length ? hvGamePodium(data.ranking) : ''}
      <table class="cg-stats hv-stats"><thead><tr><th>Joueur</th><th>✅ Trouvés</th><th>🔥 Meilleure série</th><th>⚡ Plus rapide</th><th>Points</th></tr></thead><tbody>
        ${data.ranking.map(r => `<tr><td>${escHtml(r.name)}</td><td>${r.good} / ${data.total}</td><td>${r.best}</td><td>${r.fastest !== null ? (r.fastest / 1000).toFixed(1) + ' s' : '—'}</td><td><b>${r.points}</b></td></tr>`).join('')}
      </tbody></table>
    </div>`;
  addButton('yellow', '🏁 Terminer', () => hostAction('finish'));
}
// ============================================================
// BUZZER — écran TV : la question, puis celui qui a buzzé et les propositions
// ============================================================
let bzLastKey = '';
function renderBuzzer(data) {
  clearInterval(cgTicker);
  const badge = roundBadge(`🔔 Buzzer · ${data.index} / ${data.total}`);
  const key = `${data.phase}|${data.index}|${(data.locked || []).length}`;
  const same = key === bzLastKey;
  const L = ['A', 'B', 'C', 'D', 'E', 'F'];
  const head = `<p class="en-ask">${escHtml(data.icon || '')} ${escHtml(data.theme || '')} ${HVUi.levelChip(data.level)}</p>
    <h2 class="bz-q">${escHtml(data.q)}</h2>`;
  const locked = data.locked && data.locked.length ? `<p class="bz-locked">🔒 Bloqué${data.locked.length > 1 ? 's' : ''} : ${data.locked.map(l => escHtml(l.name)).join(', ')}</p>` : '';
  if (data.phase === 'buzz') {
    const last = data.lastTry;
    app.innerHTML = `${QD_LOGO}${badge}
      <div class="card wide en-card bz-card">
        <div class="ec-time"><i data-hv-bar="${data.deadline}" data-hv-total="${data.buzzMs || ''}"></i></div>
        ${head}
        ${last && !last.ok ? `<p class="bz-miss">❌ ${escHtml(last.name)} s'est trompé${last.timeout ? ' (trop lent)' : ''} : à vous de buzzer !</p>` : ''}
        <div class="bz-bell">🔔</div>
        <p class="es-lead">Le premier qui buzze répond !</p>
        ${locked}
      </div>
      <div class="toolbar" style="justify-content:center"><button class="secondary" onclick="hostAction('skipPhase')">⏭️ Révéler la réponse</button></div>`;
    if (!same && window.HVSfx && data.reopened) HVSfx.play('bad', 0);
  } else if (data.phase === 'answer') {
    app.innerHTML = `${QD_LOGO}${badge}
      <div class="card wide en-card bz-card">
        ${head}
        <div class="bz-who">🔔 <b>${escHtml(data.buzzerName)}</b> a buzzé <small>en ${(data.reaction / 1000).toFixed(1)} s</small></div>
        <div class="timer-ring" data-hv-deadline="${data.answerDeadline}" data-hv-total="${data.answerMs}" data-hv-format="n" data-hv-low="3"></div>
        <div class="en-choices">${data.choices.map((c, i) => `<div class="en-ch"><b>${L[i]}</b><span>${escHtml(c)}</span></div>`).join('')}</div>
        ${locked}
      </div>`;
    if (!same && window.HVSfx) HVSfx.play('tick', 0);
  } else if (data.phase === 'reveal') {
    const bad = (data.tries || []).filter(t => !t.ok);
    app.innerHTML = `${QD_LOGO}${badge}
      <div class="card wide en-card bz-card">
        <h2 class="bz-q sm">${escHtml(data.q)}</h2>
        <div class="en-choices done sm">${data.choices.map((c, i) => `<div class="en-ch ${i === data.correct ? 'ok' : 'ko'}"><b>${i === data.correct ? '✓' : L[i]}</b><span>${escHtml(c)}</span></div>`).join('')}</div>
        ${data.explication ? `<p class="ec-expl">💡 ${escHtml(data.explication)}</p>` : ''}
        <p class="es-lead">${data.winner ? `🏆 <b>${escHtml(data.winner.name)}</b> marque 100 points !` : '😶 Personne n\'a trouvé.'}</p>
        ${bad.length ? `<div class="player-grid">${bad.map(t => `<div class="pill ko">${escHtml(t.name)} ${t.timeout ? '⏱️' : '❌'}${data.penalty ? ` −${data.penalty}` : ''}</div>`).join('')}</div>` : ''}
      </div>
      <div class="toolbar" style="justify-content:center"><button class="secondary" onclick="hostAction('skipPhase')">⏭️ ${data.isLast ? 'Résultats' : 'Suivante'}</button></div>`;
    if (!same && window.HVSfx) HVSfx.play(data.winner ? 'good' : 'bad', 150);
  }
  if (same) app.querySelectorAll('.card, .logo').forEach(el => { el.style.animation = 'none'; el.classList.add('hv-still'); });
  bzLastKey = key;
}
function updateBuzzer() {}
function revealBuzzer(data) {
  if (data.phase !== 'end') return;
  clearInterval(cgTicker);
  if (!data.error) confetti(70);
  app.innerHTML = `${QD_LOGO}
    ${roundBadge('🔔 Buzzer · résultat')}
    <div class="card wide">
      ${data.error ? `<h2 class="title-font">${escHtml(data.error)}</h2>` : (data.ranking[0] && data.ranking[0].points > 0 ? `<h2 class="title-font" style="color:var(--yellow)">🔔 Main la plus rapide : ${escHtml(data.ranking[0].name)}</h2>` : `<h2 class="title-font">😅 Personne n'a marqué de point</h2>`) + ``}
      ${!data.error && data.ranking.length ? hvGamePodium(data.ranking) : ''}
      <table class="cg-stats hv-stats"><thead><tr><th>Joueur</th><th>🔔 Buzz</th><th>✅ Justes</th><th>❌ Ratés</th><th>⚡ Buzz le plus rapide</th><th>Points</th></tr></thead><tbody>
        ${data.ranking.map(r => `<tr><td>${escHtml(r.name)}</td><td>${r.buzzes}</td><td>${r.good}</td><td>${r.wrong}</td><td>${r.fastest !== null ? (r.fastest / 1000).toFixed(1) + ' s' : '—'}</td><td><b>${r.points}</b></td></tr>`).join('')}
      </tbody></table>
    </div>`;
  addButton('yellow', '🏁 Terminer', () => hostAction('finish'));
}
// ============================================================
// DEUX VÉRITÉS, UN MENSONGE — écran TV
// ============================================================
let vmLastKey = '';
function vmWriters(data) {
  return `<div class="player-grid">${(data.done || []).map(n => `<div class="pill ok">✅ ${escHtml(n)}</div>`).join('')}${(data.waiting || []).map(n => `<div class="pill">✍️ ${escHtml(n)}</div>`).join('')}</div>`;
}
function renderVerites(data) {
  clearInterval(cgTicker);
  const key = `${data.phase}|${data.turn || 0}`;
  const same = key === vmLastKey;
  if (data.phase === 'write') {
    app.innerHTML = `${QD_LOGO}${roundBadge('🤥 Deux vérités, un mensonge')}
      <div class="card wide en-card">
        <div class="timer-ring" data-hv-deadline="${data.deadline}" data-hv-total="${data.writeMs}" data-hv-format="m:ss"></div>
        <h2 class="vm-title">Sur votre téléphone, écrivez <b>3 affirmations</b> sur vous…</h2>
        <p class="es-lead">… deux vraies et <b>une fausse</b>. Rendez le mensonge crédible et les vérités surprenantes !</p>
        <p class="hint">Exemples : « J'ai déjà rencontré un ministre », « Je sais jongler avec 4 balles », « J'ai vécu un an en Australie ».</p>
        <div id="vmWriters">${vmWriters(data)}</div>
      </div>
      <div class="toolbar" style="justify-content:center"><button class="secondary" onclick="hostAction('skipPhase')">⏭️ Passer aux votes</button></div>`;
  } else if (data.phase === 'vote') {
    app.innerHTML = `${QD_LOGO}${roundBadge(`🤥 Deux vérités, un mensonge · ${data.turn} / ${data.turns}`)}
      <div class="card wide en-card">
        <div class="ec-time"><i data-hv-bar="${data.deadline}" data-hv-total="${data.voteMs}"></i></div>
        <h2 class="vm-title">Laquelle est le mensonge de <b>${escHtml(data.authorName)}</b> ?</h2>
        <div class="vm-items">${data.items.map((t, i) => `<div class="vm-item"><b>${i + 1}</b><span>${escHtml(t)}</span></div>`).join('')}</div>
        <div class="bf-progress"><div class="bar"><span id="vmprog" style="width:${Math.round(100 * data.received / Math.max(1, data.expected))}%"></span></div><small id="vmtxt">${data.received} / ${data.expected} vote(s)</small></div>
      </div>
      <div class="toolbar" style="justify-content:center"><button class="secondary" onclick="hostAction('skipPhase')">⏭️ Révéler</button></div>`;
  } else if (data.phase === 'reveal') {
    app.innerHTML = `${QD_LOGO}${roundBadge(`🤥 Deux vérités, un mensonge · ${data.turn} / ${data.turns}`)}
      <div class="card wide en-card">
        <h2 class="vm-title">Le mensonge de <b>${escHtml(data.authorName)}</b></h2>
        <div class="vm-items done">${data.items.map((t, i) => `<div class="vm-item ${t.lie ? 'lie' : 'true'}"><b>${t.lie ? '🤥' : '✓'}</b><span>${escHtml(t.text)}</span>${t.voters.length ? `<small>${t.voters.map(escHtml).join(', ')}</small>` : ''}</div>`).join('')}</div>
        <p class="es-lead">${data.found.length ? `🕵️ Démasqué par ${data.found.map(escHtml).join(', ')} (+100)` : '😈 Personne ne l\'a démasqué !'}${data.fooledCount ? ` · ${escHtml(data.authorName)} a berné ${data.fooledCount} joueur${data.fooledCount > 1 ? 's' : ''} (+${data.authorPoints})` : ''}</p>
      </div>
      <div class="toolbar" style="justify-content:center"><button class="secondary" onclick="hostAction('skipPhase')">⏭️ ${data.isLast ? 'Résultats' : 'Joueur suivant'}</button></div>`;
    if (!same && window.HVSfx) HVSfx.play(data.found.length ? 'good' : 'bad', 200);
  }
  if (same) app.querySelectorAll('.card, .logo').forEach(el => { el.style.animation = 'none'; el.classList.add('hv-still'); });
  vmLastKey = key;
}
function updateVerites(data) {
  if (data.kind === 'written') { const w = document.getElementById('vmWriters'); if (w) w.innerHTML = vmWriters(data); return; }
  if (data.kind !== 'progress') return;
  const bar = document.getElementById('vmprog'), txt = document.getElementById('vmtxt');
  if (bar) bar.style.width = `${Math.round((data.received / Math.max(1, data.expected)) * 100)}%`;
  if (txt) txt.textContent = `${data.received} / ${data.expected} vote(s)`;
}
function revealVerites(data) {
  if (data.phase !== 'end') return;
  clearInterval(cgTicker);
  if (!data.error) confetti(70);
  app.innerHTML = `${QD_LOGO}
    ${roundBadge('🤥 Deux vérités, un mensonge · résultat')}
    <div class="card wide">
      ${data.error ? `<h2 class="title-font">${escHtml(data.error)}</h2>` : (data.ranking[0] && data.ranking[0].points > 0 ? `<h2 class="title-font" style="color:var(--yellow)">🏆 ${escHtml(data.ranking[0].name)}</h2>` : `<h2 class="title-font">😅 Personne n'a marqué de point</h2>`) + `
      <p class="es-lead">${data.liar ? `😈 Meilleur menteur : <b>${escHtml(data.liar.name)}</b> (${data.liar.n} berné${data.liar.n > 1 ? 's' : ''})` : ''}${data.liar && data.detective ? ' · ' : ''}${data.detective ? `🕵️ Détecteur de mensonges : <b>${escHtml(data.detective.name)}</b> (${data.detective.n} trouvé${data.detective.n > 1 ? 's' : ''})` : ''}</p>`}
      ${!data.error && data.ranking.length ? hvGamePodium(data.ranking) : ''}
      ${data.error ? '' : `<table class="cg-stats hv-stats"><thead><tr><th>Joueur</th><th>🕵️ Mensonges trouvés</th><th>😈 Joueurs bernés</th><th>Points</th></tr></thead><tbody>
        ${data.ranking.map(r => `<tr><td>${escHtml(r.name)}</td><td>${r.found} / ${r.guessed}</td><td>${r.fooled}</td><td><b>${r.points}</b></td></tr>`).join('')}
      </tbody></table>`}
    </div>`;
  addButton('yellow', '🏁 Terminer', () => hostAction('finish'));
}
// ============================================================
// THERMOMÈTRE — écran TV : la question, puis la répartition des avis et la moyenne
// ============================================================
let thLastKey = '';
function renderThermo(data) {
  clearInterval(cgTicker);
  const badge = roundBadge(`🌡️ Thermomètre · ${data.index} / ${data.total}`);
  const key = `${data.phase}|${data.index}`;
  const same = key === thLastKey;
  const scale = `<div class="th-scale"><span>0 · ${escHtml(data.low)}</span><i></i><span>${escHtml(data.high)} · 10</span></div>`;
  if (data.phase === 'answer') {
    app.innerHTML = `${QD_LOGO}${badge}
      <div class="card wide en-card">
        <div class="ec-time"><i data-hv-bar="${data.deadline}" data-hv-total="${data.answerMs}"></i></div>
        <p class="en-ask">${escHtml(data.icon || '🌡️')} De 0 à 10…</p>
        <h2 class="th-q">${escHtml(data.q)}</h2>
        ${scale}
        <p class="es-lead">Sur votre téléphone : <b>votre avis</b>, puis <b>votre pari sur la moyenne du groupe</b>.</p>
        <div class="bf-progress"><div class="bar"><span id="thprog" style="width:${Math.round(100 * data.received / Math.max(1, data.expected))}%"></span></div><small id="thtxt">${data.received} / ${data.expected} réponse(s)</small></div>
      </div>
      <div class="toolbar" style="justify-content:center"><button class="secondary" onclick="hostAction('skipPhase')">⏭️ Révéler</button></div>`;
  } else if (data.phase === 'reveal') {
    const max = Math.max(1, ...data.histo.map(h => h.length));
    const pos = data.avg === null ? 0 : data.avg * 10;
    app.innerHTML = `${QD_LOGO}${badge}
      <div class="card wide en-card">
        <h2 class="th-q sm">${escHtml(data.q)}</h2>
        <div class="th-histo">${data.histo.map((names, v) => `<div class="th-col"><div class="th-bar" style="--h:${Math.round(100 * names.length / max)}%" title="${escHtml(names.join(', '))}">${names.length ? `<em>${names.length}</em>` : ''}</div><b>${v}</b></div>`).join('')}
          ${data.avg !== null ? `<div class="th-avg" style="left:calc(${pos}% * 10 / 11 + 100% / 22)"><span>Moyenne ${String(data.avg).replace('.', ',')}</span></div>` : ''}</div>
        <div class="th-ends"><span>${escHtml(data.low)}</span><span>${escHtml(data.high)}</span></div>
        <p class="es-lead">${data.best ? `🎯 Meilleur pari : <b>${escHtml(data.best.name)}</b> (${data.best.diff === 0 ? 'pile !' : `à ${String(data.best.diff).replace('.', ',')} près`})` : 'Personne n\'a répondu.'}</p>
        <div class="player-grid">${data.results.slice().sort((a, b) => b.points - a.points).map(r => `<div class="pill ${r.points >= 75 ? 'ok' : r.answered ? '' : 'ko'}">${escHtml(r.name)}${r.answered ? ` · avis ${r.opinion} · pari ${String(r.guess).replace('.', ',')} · <b>+${r.points}</b>` : ' ·'}</div>`).join('')}</div>
      </div>
      <div class="toolbar" style="justify-content:center"><button class="secondary" onclick="hostAction('skipPhase')">⏭️ ${data.isLast ? 'Résultats' : 'Suivante'}</button></div>`;
    if (!same && window.HVSfx) HVSfx.play('good', 200);
  }
  if (same) app.querySelectorAll('.card, .logo').forEach(el => { el.style.animation = 'none'; el.classList.add('hv-still'); });
  thLastKey = key;
}
function updateThermo(data) {
  if (data.kind !== 'progress') return;
  const bar = document.getElementById('thprog'), txt = document.getElementById('thtxt');
  if (bar) bar.style.width = `${Math.round((data.received / Math.max(1, data.expected)) * 100)}%`;
  if (txt) txt.textContent = `${data.received} / ${data.expected} réponse(s)`;
}
function revealThermo(data) {
  if (data.phase !== 'end') return;
  clearInterval(cgTicker);
  if (!data.error) confetti(60);
  app.innerHTML = `${QD_LOGO}
    ${roundBadge('🌡️ Thermomètre · résultat')}
    <div class="card wide">
      ${data.error ? `<h2 class="title-font">${escHtml(data.error)}</h2>` : (data.ranking[0] && data.ranking[0].points > 0 ? `<h2 class="title-font" style="color:var(--yellow)">🌡️ Celui qui connaît le mieux le groupe : ${escHtml(data.ranking[0].name)}</h2>` : `<h2 class="title-font">😅 Personne n'a marqué de point</h2>`) + ``}
      ${!data.error && data.ranking.length ? hvGamePodium(data.ranking) : ''}
      ${data.error ? '' : `<table class="cg-stats hv-stats"><thead><tr><th>Joueur</th><th>🎯 Paris à 0,5 près</th><th>📏 Écart moyen</th><th>Points</th></tr></thead><tbody>
        ${data.ranking.map(r => `<tr><td>${escHtml(r.name)}</td><td>${r.bull} / ${data.total}</td><td>${r.avgErr !== null ? String(r.avgErr).replace('.', ',') : '—'}</td><td><b>${r.points}</b></td></tr>`).join('')}
      </tbody></table>`}
    </div>`;
  addButton('yellow', '🏁 Terminer', () => hostAction('finish'));
}
// ============================================================
// PARI TENU — écran TV : enchères secrètes, défi à voix haute, verdict
// ============================================================
let paLastKey = '';
function renderPari(data) {
  clearInterval(cgTicker);
  const badge = roundBadge(`🎯 Pari tenu · ${data.index} / ${data.total}`);
  const key = `${data.phase}|${data.index}`;
  const same = key === paLastKey;
  const cat = `<p class="en-ask">${escHtml(data.icon || '🎯')} Catégorie</p><h2 class="pa-cat">Citer ${escHtml(data.cat)}</h2>`;
  if (data.phase === 'bid') {
    app.innerHTML = `${QD_LOGO}${badge}
      <div class="card wide en-card">
        <div class="ec-time"><i data-hv-bar="${data.deadline}" data-hv-total="${data.bidMs}"></i></div>
        ${cat}
        <p class="es-lead">Combien êtes-vous capables d'en citer ? <b>Pariez en secret</b> sur votre téléphone.<br>Le plus gros pari devra tenir parole… à voix haute !</p>
        <div class="bf-progress"><div class="bar"><span id="paprog" style="width:${Math.round(100 * data.received / Math.max(1, data.expected))}%"></span></div><small id="patxt">${data.received} / ${data.expected} pari(s)</small></div>
      </div>
      <div class="toolbar" style="justify-content:center"><button class="secondary" onclick="hostAction('skipPhase')">⏭️ Clore les paris</button></div>`;
  } else if (data.phase === 'challenge') {
    app.innerHTML = `${QD_LOGO}${badge}
      <div class="card wide en-card">
        ${cat}
        <div class="pa-duel"><b>${escHtml(data.bidderName)}</b> doit en citer <span class="pa-n">${data.target}</span></div>
        <div class="timer-ring" data-hv-deadline="${data.deadline}" data-hv-total="${data.challengeMs}" data-hv-format="n"></div>
        <p class="es-lead">🗣️ À voix haute ! Les autres, comptez bien…</p>
        <div class="player-grid">${data.bids.map((b, i) => `<div class="pill ${i === 0 ? 'ok' : ''}">${escHtml(b.name)} · ${b.bid}</div>`).join('')}</div>
      </div>
      <div class="toolbar" style="justify-content:center"><button class="secondary" onclick="hostAction('skipPhase')">⏹️ Fin du défi</button></div>`;
    if (!same && window.HVSfx) HVSfx.play('tick', 0);
  } else if (data.phase === 'judge') {
    app.innerHTML = `${QD_LOGO}${badge}
      <div class="card wide en-card">
        <div class="ec-time"><i data-hv-bar="${data.deadline}" data-hv-total="${data.judgeMs}"></i></div>
        ${cat}
        <h2 class="pa-verdict">⚖️ ${escHtml(data.bidderName)} a-t-il cité ses ${data.target} réponses ?</h2>
        <p class="es-lead">Votez sur votre téléphone : ✅ tenu ou ❌ raté.</p>
        <div class="bf-progress"><div class="bar"><span id="paprog" style="width:${Math.round(100 * data.received / Math.max(1, data.expected))}%"></span></div><small id="patxt">${data.received} / ${data.expected} vote(s)</small></div>
      </div>
      <div class="toolbar" style="justify-content:center"><button class="secondary" onclick="hostAction('skipPhase')">⏭️ Verdict</button></div>`;
  } else if (data.phase === 'reveal') {
    app.innerHTML = `${QD_LOGO}${badge}
      <div class="card wide en-card">
        <h2 class="pa-cat sm">Citer ${escHtml(data.cat)}</h2>
        ${data.skipped ? '<h2 class="pa-verdict">😶 Personne n\'a parié.</h2>' : `
        <div class="pa-result ${data.held ? 'ok' : 'ko'}">${data.held ? '✅ PARI TENU !' : '❌ PARI RATÉ !'}</div>
        <p class="es-lead">${escHtml(data.bidderName)} · ${data.target} réponses · ${data.yes} ✅ / ${data.no} ❌</p>
        <div class="player-grid">${data.gains.map(g => `<div class="pill ok">${escHtml(g.name)} +${g.points}</div>`).join('')}</div>`}
      </div>
      <div class="toolbar" style="justify-content:center"><button class="secondary" onclick="hostAction('skipPhase')">⏭️ ${data.isLast ? 'Résultats' : 'Catégorie suivante'}</button></div>`;
    if (!same && window.HVSfx && !data.skipped) HVSfx.play(data.held ? 'good' : 'bad', 200);
  }
  if (same) app.querySelectorAll('.card, .logo').forEach(el => { el.style.animation = 'none'; el.classList.add('hv-still'); });
  paLastKey = key;
}
function updatePari(data) {
  if (data.kind !== 'progress') return;
  const bar = document.getElementById('paprog'), txt = document.getElementById('patxt');
  if (bar) bar.style.width = `${Math.round((data.received / Math.max(1, data.expected)) * 100)}%`;
  if (txt) txt.textContent = `${data.received} / ${data.expected} ${txt.textContent.includes('vote') ? 'vote(s)' : 'pari(s)'}`;
}
function revealPari(data) {
  if (data.phase !== 'end') return;
  clearInterval(cgTicker);
  if (!data.error) confetti(60);
  app.innerHTML = `${QD_LOGO}
    ${roundBadge('🎯 Pari tenu · résultat')}
    <div class="card wide">
      ${data.error ? `<h2 class="title-font">${escHtml(data.error)}</h2>` : (data.ranking[0] && data.ranking[0].points > 0 ? `<h2 class="title-font" style="color:var(--yellow)">🎯 Parole tenue : ${escHtml(data.ranking[0].name)}</h2>` : `<h2 class="title-font">😅 Personne n'a marqué de point</h2>`) + ``}
      ${!data.error && data.ranking.length ? hvGamePodium(data.ranking) : ''}
      ${data.error ? '' : `<table class="cg-stats hv-stats"><thead><tr><th>Joueur</th><th>✅ Paris tenus</th><th>❌ Paris ratés</th><th>🎯 Plus gros pari</th><th>Points</th></tr></thead><tbody>
        ${data.ranking.map(r => `<tr><td>${escHtml(r.name)}</td><td>${r.won}</td><td>${r.lost}</td><td>${r.bestBid || '—'}</td><td><b>${r.points}</b></td></tr>`).join('')}
      </tbody></table>`}
    </div>`;
  addButton('yellow', '🏁 Terminer', () => hostAction('finish'));
}
// ============================================================
// ANAGRAMMES EXPRESS — écran TV : des tuiles de lettres mélangées
// ============================================================
let anLastKey = '';
const anTiles = (s, cls = '') => `<div class="an-tiles ${cls}">${s.split('').map((ch, i) => `<span style="--i:${i}">${ch === '_' ? '' : escHtml(ch)}</span>`).join('')}</div>`;
function anFound(list) {
  return list.length ? list.map((f, i) => `<div class="pill ok">${['🥇', '🥈', '🥉'][i] || '✅'} ${escHtml(f.name)} +${f.points}</div>`).join('') : '<small class="hint">Personne n\'a encore trouvé…</small>';
}
function renderAnagram(data) {
  clearInterval(cgTicker);
  const badge = roundBadge(`🔀 Anagrammes Express · ${data.index} / ${data.total}`);
  const key = `${data.phase}|${data.index}`;
  const same = key === anLastKey;
  if (data.phase === 'answer') {
    app.innerHTML = `${QD_LOGO}${badge}
      <div class="card wide en-card">
        <div class="ec-time"><i data-hv-bar="${data.deadline}" data-hv-total="${data.answerMs}"></i></div>
        <p class="en-ask">${escHtml(data.icon)} Thème : <b>${escHtml(data.theme)}</b> · ${data.mixed.length} lettres ${HVUi.levelChip(data.level)}</p>
        ${anTiles(data.mixed)}
        <div id="anHint">${anTiles('_'.repeat(data.mixed.length), 'hint')}</div>
        <div class="player-grid" id="anFound">${anFound(data.found || [])}</div>
      </div>
      <div class="toolbar" style="justify-content:center"><button class="secondary" onclick="hostAction('skipPhase')">⏭️ Révéler</button></div>`;
  } else if (data.phase === 'reveal') {
    app.innerHTML = `${QD_LOGO}${badge}
      <div class="card wide en-card">
        <p class="en-ask">${escHtml(data.icon)} ${escHtml(data.theme)}</p>
        ${anTiles(data.mixed, 'sm')}
        ${anTiles(data.letters, 'ok')}
        <h2 class="an-word">${escHtml(data.word)}</h2>
        <div class="player-grid">${data.found.length ? data.found.map((f, i) => `<div class="pill ok">${['🥇', '🥈', '🥉'][i] || '✅'} ${escHtml(f.name)} · ${(f.ms / 1000).toFixed(1)} s · +${f.points}</div>`).join('') : '<p class="es-lead">😶 Personne n\'a trouvé.</p>'}</div>
      </div>
      <div class="toolbar" style="justify-content:center"><button class="secondary" onclick="hostAction('skipPhase')">⏭️ ${data.isLast ? 'Résultats' : 'Mot suivant'}</button></div>`;
    if (!same && window.HVSfx) HVSfx.play(data.found.length ? 'good' : 'bad', 200);
  }
  if (same) app.querySelectorAll('.card, .logo').forEach(el => { el.style.animation = 'none'; el.classList.add('hv-still'); });
  anLastKey = key;
}
function updateAnagram(data) {
  if (data.kind === 'hint') { const h = document.getElementById('anHint'); if (h) h.innerHTML = anTiles(data.mask, 'hint'); return; }
  if (data.kind === 'found') { const f = document.getElementById('anFound'); if (f) f.innerHTML = anFound(data.found); if (window.HVSfx) HVSfx.play('tick', 150); }
}
function revealAnagram(data) {
  if (data.phase !== 'end') return;
  clearInterval(cgTicker);
  if (!data.error) confetti(70);
  app.innerHTML = `${QD_LOGO}
    ${roundBadge('🔀 Anagrammes Express · résultat')}
    <div class="card wide">
      ${data.error ? `<h2 class="title-font">${escHtml(data.error)}</h2>` : (data.ranking[0] && data.ranking[0].points > 0 ? `<h2 class="title-font" style="color:var(--yellow)">🔀 As des lettres : ${escHtml(data.ranking[0].name)}</h2>` : `<h2 class="title-font">😅 Personne n'a marqué de point</h2>`) + ``}
      ${!data.error && data.ranking.length ? hvGamePodium(data.ranking) : ''}
      ${data.error ? '' : `<table class="cg-stats hv-stats"><thead><tr><th>Joueur</th><th>✅ Mots trouvés</th><th>🥇 Premier</th><th>⚡ Plus rapide</th><th>Points</th></tr></thead><tbody>
        ${data.ranking.map(r => `<tr><td>${escHtml(r.name)}</td><td>${r.found} / ${data.total}</td><td>${r.firsts}</td><td>${r.fastest !== null ? (r.fastest / 1000).toFixed(1) + ' s' : '—'}</td><td><b>${r.points}</b></td></tr>`).join('')}
      </tbody></table>`}
    </div>`;
  addButton('yellow', '🏁 Terminer', () => hostAction('finish'));
}
// ============================================================
// OÙ EST-CE ? — écran TV : la carte, puis la bonne position, les épingles et les distances
// ============================================================
let geLastKey = '';
let geMap = null;
const GE_COLORS = ['#E8B84A', '#5aa9ff', '#ff7a9a', '#b98cff', '#ffa24d', '#4dd6e0', '#f5e663', '#ff6b6b', '#9be15d', '#ffffff'];
const geKm = (km) => km === 0 ? 'dans le mille' : km < 1 ? '< 1 km' : `${km.toLocaleString('fr-FR')} km`;
function renderGeo(data) {
  clearInterval(cgTicker);
  const key = `${data.phase}|${data.index}`;
  if (key === geLastKey && document.getElementById('geMapTv')) return;
  geLastKey = key;
  if (geMap) { geMap.destroy(); geMap = null; }
  const badge = roundBadge(`🌍 Où est-ce ? · ${data.index} / ${data.total}`);
  const lvl = window.HVUi && HVUi.levelChip ? HVUi.levelChip(data.level) : '';
  if (data.phase === 'pick') {
    app.innerHTML = `${QD_LOGO}${roundBadge(`🌍 Où est-ce ? · choix du thème`)}
      <div class="card wide">
        <div class="ec-time"><i data-hv-bar="${data.deadline}" data-hv-total="${data.pickMs}"></i></div>
        <p style="font-size:1.35rem">🎯 <b style="color:var(--gold-2)">${escHtml(data.chooserName)}</b> choisit le thème des ${data.perTheme > 1 ? `${data.perTheme} prochains lieux` : 'prochain lieu'} :</p>
        <div class="matchup">${data.options.map(o => `<div class="answer-card theme-card" style="width:260px"><span class="theme-ico">${escHtml(o.icon)}</span>${escHtml(o.name)}</div>`).join('')}</div>
      </div>
      <div class="toolbar" style="justify-content:center"><button class="secondary" onclick="hostAction('skipPhase')">🎲 Au hasard</button></div>`;
    return;
  }
  const title = `<div class="ge-head"><span class="ge-ask">${escHtml(data.icon || '🌍')} ${escHtml(data.prompt || `Où se trouve ${data.ask}`)} ${lvl}</span>${data.chosenBy && data.phase === 'answer' ? `<small class="ge-chosen">🎯 Thème « ${escHtml(data.pack)} » choisi par ${escHtml(data.chosenBy)}</small>` : ''}
    <h2 class="ge-name">${escHtml(data.name)}</h2>${data.hint ? `<p class="ge-hint">${escHtml(data.hint)}</p>` : ''}${data.phase === 'reveal' && data.note ? `<p class="ge-note">📍 ${escHtml(data.note)}</p>` : ''}</div>`;
  if (data.phase === 'answer') {
    app.innerHTML = `${QD_LOGO}${badge}
      <div class="card wide ge-card">
        <div class="ec-time"><i data-hv-bar="${data.deadline}" data-hv-total="${data.answerMs}"></i></div>
        ${title}
        <div class="ge-map" id="geMapTv"></div>
        <div class="bf-progress"><div class="bar"><span id="geprog" style="width:${Math.round(100 * data.received / Math.max(1, data.expected))}%"></span></div><small id="getxt">${data.received} / ${data.expected} épingle(s)</small></div>
      </div>
      <div class="toolbar" style="justify-content:center"><button class="secondary" onclick="hostAction('skipPhase')">⏭️ Révéler</button></div>`;
    geMap = new HVMap(document.getElementById('geMapTv'), { ...data.map, view: data.view, hideCities: data.hideCities, hideLabels: data.hideLabels });
  } else if (data.phase === 'reveal') {
    const rs = data.results.slice().sort((a, b) => (b.points - a.points) || ((a.km ?? 1e9) - (b.km ?? 1e9)));
    const colorOf = {}; data.results.forEach((r, i) => { colorOf[r.id] = GE_COLORS[i % GE_COLORS.length]; });
    app.innerHTML = `${QD_LOGO}${badge}
      <div class="card wide ge-card">
        ${title}
        <div class="ge-map" id="geMapTv"></div>
        <p class="es-lead">${data.best ? `🎯 Le plus proche : <b>${escHtml(data.best.name)}</b> (${geKm(data.best.km)})` : 'Personne n\'a posé d\'épingle.'}</p>
        <div class="player-grid">${rs.map(r => `<div class="pill ${r.points >= 100 ? 'ok' : r.answered ? '' : 'ko'}"><i class="ge-dot" style="background:${colorOf[r.id]}"></i>${escHtml(r.name)}${r.answered ? ` · ${geKm(r.km)} · <b>+${r.points}</b>` : ' · pas d\'épingle'}</div>`).join('')}</div>
      </div>
      <div class="toolbar" style="justify-content:center"><button class="secondary" onclick="hostAction('skipPhase')">⏭️ ${data.isLast ? 'Résultats' : 'Suivante'}</button></div>`;
    const t = data.target;
    geMap = new HVMap(document.getElementById('geMapTv'), { ...data.map, labels: data.map.labels, view: data.view, highlight: t.country || null });
    const pins = data.results.filter(r => r.answered);
    geMap.setLines(pins.filter(r => !r.inside).map(r => [[r.lon, r.lat], [t.lon, t.lat], colorOf[r.id]]));
    geMap.setMarkers([...pins.map(r => ({ lon: r.lon, lat: r.lat, color: colorOf[r.id], label: r.name })), { lon: t.lon, lat: t.lat, kind: 'target', label: data.name }]);
    geMap.fitPoints([[t.lon, t.lat], ...pins.map(r => [r.lon, r.lat])], t.country ? 12 : 3);
    if (window.HVSfx) HVSfx.play('good', 200);
  }
}
function updateGeo(data) {
  if (data.kind !== 'progress') return;
  const bar = document.getElementById('geprog'), txt = document.getElementById('getxt');
  if (bar) bar.style.width = `${Math.round((data.received / Math.max(1, data.expected)) * 100)}%`;
  if (txt) txt.textContent = `${data.received} / ${data.expected} épingle(s)`;
}
function revealGeo(data) {
  if (data.phase !== 'end') return;
  clearInterval(cgTicker);
  if (geMap) { geMap.destroy(); geMap = null; }
  geLastKey = '';
  if (!data.error) confetti(60);
  app.innerHTML = `${QD_LOGO}
    ${roundBadge('🌍 Où est-ce ? · résultat')}
    <div class="card wide">
      ${data.error ? `<h2 class="title-font">${escHtml(data.error)}</h2>` : (data.ranking[0] && data.ranking[0].points > 0 ? `<h2 class="title-font" style="color:var(--yellow)">🧭 Globe-trotteur du jour : ${escHtml(data.ranking[0].name)}</h2>` : `<h2 class="title-font">😅 Personne n'a marqué de point</h2>`)}
      ${!data.error && data.ranking.length ? hvGamePodium(data.ranking) : ''}
      ${data.error ? '' : `<table class="cg-stats hv-stats"><thead><tr><th>Joueur</th><th>🎯 Tout près</th><th>📏 Distance moyenne</th><th>Points</th></tr></thead><tbody>
        ${data.ranking.map(r => `<tr><td>${escHtml(r.name)}</td><td>${r.close} / ${data.total}</td><td>${r.avgKm !== null ? `${r.avgKm.toLocaleString('fr-FR')} km` : '—'}</td><td><b>${r.points}</b></td></tr>`).join('')}
      </tbody></table>`}
    </div>`;
  addButton('yellow', '🏁 Terminer', () => hostAction('finish'));
}
// ============================================================
// MOT INTERDIT — écran TV (le mot n'y apparaît jamais : les devineurs regardent la TV !)
// ============================================================
let miLastKey = '';
function miCounters(d) {
  return `<div class="mi-count"><span>✅ <b id="miF">${d.found}</b> trouvé(s)</span><span>⏭️ <b id="miP">${d.passed}</b> passé(s)</span><span>🚫 <b id="miB">${d.buzzed}</b> faute(s)</span></div>`;
}
function renderMotinterdit(data) {
  clearInterval(cgTicker);
  const key = `${data.phase}|${data.index}`;
  if (key === miLastKey && document.querySelector('.mi-card')) return;
  miLastKey = key;
  const badge = roundBadge(`🚫 Mot interdit · tour ${data.index} / ${data.total}`);
  if (data.phase === 'ready') {
    app.innerHTML = `${QD_LOGO}${badge}
      <div class="card wide mi-card">
        <p class="en-ask">Prochain orateur</p>
        <h2 class="mi-who">🎙️ ${escHtml(data.speakerName)}</h2>
        <p class="es-lead">Fais deviner un maximum de mots <b>sans dire les mots interdits</b>.<br>
        ⚖️ Arbitre : <b>${escHtml(data.refereeName)}</b> (il voit la carte et buzze en cas de faute).<br>Les autres : criez vos réponses !</p>
        <p class="hint">${escHtml(data.speakerName)} lance le chrono depuis son téléphone.</p>
      </div>
      <div class="toolbar" style="justify-content:center"><button class="secondary" onclick="hostAction('skipPhase')">▶️ Lancer le chrono</button></div>`;
  } else if (data.phase === 'play') {
    app.innerHTML = `${QD_LOGO}${badge}
      <div class="card wide mi-card">
        <h2 class="mi-who sm">🎙️ ${escHtml(data.speakerName)} fait deviner</h2>
        <div class="timer-ring mi-ring" data-hv-deadline="${data.deadline}" data-hv-total="${data.turnMs}" data-hv-format="n" data-hv-low="10"></div>
        ${miCounters(data)}
        <p class="mi-last" id="miLast">⚖️ Arbitre : ${escHtml(data.refereeName)}</p>
      </div>
      <div class="toolbar" style="justify-content:center"><button class="secondary" onclick="hostAction('skipPhase')">⏹️ Fin du tour</button></div>`;
    if (window.HVSfx) HVSfx.play('tick', 0);
  } else if (data.phase === 'turnEnd') {
    const lab = { found: '✅', pass: '⏭️', buzz: '🚫', left: '⏱️' };
    app.innerHTML = `${QD_LOGO}${badge}
      <div class="card wide mi-card">
        <h2 class="mi-who sm">${escHtml(data.speakerName)} : ${data.found} mot(s) trouvé(s) · +${data.points}</h2>
        <div class="mi-log">${data.log.map(e => `<div class="mi-e ${e.kind}">${lab[e.kind]} <b>${escHtml(e.word)}</b>${e.kind === 'found' && e.by ? ` <small>par ${escHtml(e.by)}</small>` : e.kind === 'buzz' ? ' <small>mot interdit prononcé</small>' : e.kind === 'pass' ? ' <small>passé</small>' : e.kind === 'left' ? ' <small>temps écoulé</small>' : ''}</div>`).join('') || '<p class="hint">Aucune carte jouée.</p>'}</div>
      </div>
      <div class="toolbar" style="justify-content:center"><button class="secondary" onclick="hostAction('skipPhase')">⏭️ ${data.isLast ? 'Résultats' : 'Tour suivant'}</button></div>`;
    if (window.HVSfx) HVSfx.play('good', 200);
  }
}
function updateMotinterdit(data) {
  if (data.kind !== 'score') return;
  const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
  set('miF', data.found); set('miP', data.passed); set('miB', data.buzzed);
  const last = document.getElementById('miLast'), e = data.last;
  if (last && e) {
    last.className = `mi-last flash ${e.kind}`;
    last.innerHTML = e.kind === 'found' ? `✅ Trouvé${e.by ? ` par <b>${escHtml(e.by)}</b>` : ''} : <b>${escHtml(e.word)}</b>` : e.kind === 'buzz' ? `🚫 Mot interdit ! Carte perdue : <b>${escHtml(e.word)}</b>` : `⏭️ Passé : <b>${escHtml(e.word)}</b>`;
    void last.offsetWidth;
  }
  if (window.HVSfx) HVSfx.play(e && e.kind === 'found' ? 'good' : 'bad', 100);
}
function revealMotinterdit(data) {
  if (data.phase !== 'end') return;
  clearInterval(cgTicker); miLastKey = '';
  if (!data.error) confetti(60);
  app.innerHTML = `${QD_LOGO}${roundBadge('🚫 Mot interdit · résultat')}
    <div class="card wide">
      ${data.error ? `<h2 class="title-font">${escHtml(data.error)}</h2>` : (data.ranking[0] && data.ranking[0].points > 0 ? `<h2 class="title-font" style="color:var(--yellow)">🎙️ Roi de la périphrase : ${escHtml(data.ranking[0].name)}</h2>` : `<h2 class="title-font">😅 Personne n'a marqué de point</h2>`)}
      ${!data.error && data.ranking.length ? hvGamePodium(data.ranking) : ''}
      ${data.error ? '' : `<table class="cg-stats hv-stats"><thead><tr><th>Joueur</th><th>🎙️ Mots fait deviner</th><th>💡 Mots trouvés</th><th>Points</th></tr></thead><tbody>
        ${data.ranking.map(r => `<tr><td>${escHtml(r.name)}</td><td>${r.made}</td><td>${r.guessed}</td><td><b>${r.points}</b></td></tr>`).join('')}</tbody></table>`}
    </div>`;
  addButton('yellow', '🏁 Terminer', () => hostAction('finish'));
}
// ============================================================
// L'INTRUS CACHÉ — écran TV : qui interroge qui, vote, dernière chance, révélation
// ============================================================
let inLastKey = '';
function renderIntrus(data) {
  clearInterval(cgTicker);
  const key = `${data.phase}|${data.index}|${data.asks || 0}`;
  if (key === inLastKey && document.querySelector('.in-card')) return;
  inLastKey = key;
  const badge = roundBadge(`🕵️ L'Intrus caché · manche ${data.index} / ${data.total}`);
  if (data.phase === 'discuss') {
    app.innerHTML = `${QD_LOGO}${badge}
      <div class="card wide in-card">
        <div class="ec-time"><i data-hv-bar="${data.deadline}" data-hv-total="${data.discussMs}"></i></div>
        <p class="es-lead">Tout le monde connaît le lieu secret… <b>sauf l'intrus</b>. Posez-vous des questions pour le démasquer, sans trop en dire !</p>
        ${data.asks ? `<div class="in-ask"><b>${escHtml(data.lastAskerName)}</b><span>➜</span><b>${escHtml(data.targetName)}</b></div><p class="hint">${escHtml(data.targetName)} répond… puis pose à son tour une question à quelqu'un.</p>`
          : `<div class="in-ask"><b>${escHtml(data.askerName)}</b><span>❓</span></div><p class="hint">${escHtml(data.askerName)} ouvre le bal : choisis sur ton téléphone qui tu interroges.</p>`}
        <p class="hint" id="inWant">🗳️ ${data.wantVote} / ${data.expected} veulent passer au vote</p>
      </div>
      <div class="toolbar" style="justify-content:center"><button class="secondary" onclick="hostAction('skipPhase')">🗳️ Passer au vote</button></div>`;
    if (window.HVSfx) HVSfx.play('tick', 300);
  } else if (data.phase === 'vote') {
    app.innerHTML = `${QD_LOGO}${badge}
      <div class="card wide in-card">
        <div class="ec-time"><i data-hv-bar="${data.deadline}" data-hv-total="${data.voteMs}"></i></div>
        <h2 class="in-big">🗳️ Qui est l'intrus ?</h2>
        <p class="es-lead">Votez sur votre téléphone. En cas d'égalité, personne n'est accusé !</p>
        <div class="bf-progress"><div class="bar"><span id="inprog" style="width:${Math.round(100 * data.received / Math.max(1, data.expected))}%"></span></div><small id="intxt">${data.received} / ${data.expected} vote(s)</small></div>
      </div>
      <div class="toolbar" style="justify-content:center"><button class="secondary" onclick="hostAction('skipPhase')">⏭️ Dépouiller</button></div>`;
  } else if (data.phase === 'guess') {
    app.innerHTML = `${QD_LOGO}${badge}
      <div class="card wide in-card">
        <div class="ec-time"><i data-hv-bar="${data.deadline}" data-hv-total="${data.guessMs}"></i></div>
        <h2 class="in-big ${data.caught ? 'ok' : 'ko'}">${data.caught ? `🎯 Démasqué : ${escHtml(data.intrusName)} !` : `😈 Raté ! L'intrus était ${escHtml(data.intrusName)}`}</h2>
        ${!data.caught ? `<p class="es-lead">${data.accusedName ? `Vous avez accusé ${escHtml(data.accusedName)}…` : 'Égalité : personne n\'a été accusé…'}</p>` : ''}
        <p class="es-lead">Dernière chance pour ${escHtml(data.intrusName)} : <b>deviner le lieu secret</b>…</p>
      </div>
      <div class="toolbar" style="justify-content:center"><button class="secondary" onclick="hostAction('skipPhase')">⏭️ Révéler</button></div>`;
    if (window.HVSfx) HVSfx.play(data.caught ? 'good' : 'bad', 200);
  } else if (data.phase === 'reveal') {
    app.innerHTML = `${QD_LOGO}${badge}
      <div class="card wide in-card">
        <p class="en-ask">Le lieu secret était</p>
        <h2 class="in-place">${escHtml(data.place.icon)} ${escHtml(data.place.name)}</h2>
        <p class="es-lead">🕵️ Intrus : <b>${escHtml(data.intrusName)}</b> · ${data.caught ? 'démasqué' : 'pas démasqué (+200)'} · ${data.guess ? (data.found ? `a deviné le lieu ! (+150)` : `a répondu « ${escHtml(data.guess)} »`) : 'n\'a pas tenté de deviner'}</p>
        <div class="player-grid">${data.votes.map(v => `<div class="pill ${v.intrus ? 'ko' : ''}">${v.intrus ? '🕵️ ' : ''}${escHtml(v.name)} · ${v.votes} vote(s)</div>`).join('')}</div>
        ${data.gains.length ? `<div class="player-grid" style="margin-top:10px">${data.gains.map(g => `<div class="pill ok">${escHtml(g.name)} +${g.points}</div>`).join('')}</div>` : ''}
      </div>
      <div class="toolbar" style="justify-content:center"><button class="secondary" onclick="hostAction('skipPhase')">⏭️ ${data.isLast ? 'Résultats' : 'Manche suivante'}</button></div>`;
  }
}
function updateIntrus(data) {
  if (data.kind === 'wantVote') { const el = document.getElementById('inWant'); if (el) el.textContent = `🗳️ ${data.wantVote} / ${data.expected} veulent passer au vote`; }
  if (data.kind === 'progress') {
    const bar = document.getElementById('inprog'), txt = document.getElementById('intxt');
    if (bar) bar.style.width = `${Math.round((data.received / Math.max(1, data.expected)) * 100)}%`;
    if (txt) txt.textContent = `${data.received} / ${data.expected} vote(s)`;
  }
}
function revealIntrus(data) {
  if (data.phase !== 'end') return;
  clearInterval(cgTicker); inLastKey = '';
  if (!data.error) confetti(60);
  app.innerHTML = `${QD_LOGO}${roundBadge('🕵️ L\'Intrus caché · résultat')}
    <div class="card wide">
      ${data.error ? `<h2 class="title-font">${escHtml(data.error)}</h2>` : (data.ranking[0] && data.ranking[0].points > 0 ? `<h2 class="title-font" style="color:var(--yellow)">🔎 Fin limier : ${escHtml(data.ranking[0].name)}</h2>` : `<h2 class="title-font">😅 Personne n'a marqué de point</h2>`)}
      ${!data.error && data.ranking.length ? hvGamePodium(data.ranking) : ''}
      ${data.error ? '' : `<table class="cg-stats hv-stats"><thead><tr><th>Joueur</th><th>🎯 Intrus démasqués</th><th>😈 Évasions</th><th>📍 Lieux devinés</th><th>Points</th></tr></thead><tbody>
        ${data.ranking.map(r => `<tr><td>${escHtml(r.name)}</td><td>${r.caught}</td><td>${r.escaped}</td><td>${r.found}</td><td><b>${r.points}</b></td></tr>`).join('')}</tbody></table>`}
    </div>`;
  addButton('yellow', '🏁 Terminer', () => hostAction('finish'));
}
// ============================================================
// PLUS OU MOINS — écran TV : deux cartes face à face, puis les valeurs
// ============================================================
let pmLastKey = '';
function pmFmt(v, kind, unit) {
  if (kind === 'year') return v < 0 ? `${-v} av. J.-C.` : String(v);
  const s = Math.abs(v) < 10 && v % 1 ? String(v).replace('.', ',') : Number(v).toLocaleString('fr-FR');
  return unit ? `${s} ${unit}` : s;
}
function renderPlusmoins(data) {
  clearInterval(cgTicker);
  const key = `${data.phase}|${data.index}`;
  if (key === pmLastKey && document.querySelector('.pm-duel')) return;
  pmLastKey = key;
  const badge = roundBadge(`⚖️ Plus ou moins · ${data.index} / ${data.total}`);
  if (data.phase === 'answer') {
    app.innerHTML = `${QD_LOGO}${badge}
      <div class="card wide pm-card">
        <div class="ec-time"><i data-hv-bar="${data.deadline}" data-hv-total="${data.answerMs}"></i></div>
        <p class="en-ask">${escHtml(data.icon)} ${escHtml(data.pack)}</p>
        <h2 class="pm-q">${escHtml(data.question)}</h2>
        <div class="pm-duel">${data.items.map((it, k) => `<div class="pm-side s${k}"><span class="pm-l">${k ? 'B' : 'A'}</span><b>${escHtml(it.name)}</b></div>`).join('<div class="pm-vs">VS</div>')}</div>
        <div class="bf-progress"><div class="bar"><span id="pmprog" style="width:${Math.round(100 * data.received / Math.max(1, data.expected))}%"></span></div><small id="pmtxt">${data.received} / ${data.expected} réponse(s)</small></div>
      </div>
      <div class="toolbar" style="justify-content:center"><button class="secondary" onclick="hostAction('skipPhase')">⏭️ Révéler</button></div>`;
  } else if (data.phase === 'reveal') {
    const rs = data.results.slice().sort((a, b) => b.points - a.points);
    app.innerHTML = `${QD_LOGO}${badge}
      <div class="card wide pm-card">
        <h2 class="pm-q sm">${escHtml(data.question)}</h2>
        <div class="pm-duel">${data.items.map((it, k) => `<div class="pm-side s${k} ${k === data.winner ? 'win' : 'lose'}"><span class="pm-l">${k === data.winner ? '✓' : (k ? 'B' : 'A')}</span><b>${escHtml(it.name)}</b><em>${pmFmt(it.value, data.kind, data.unit)}</em>${it.note ? `<small>${escHtml(it.note)}</small>` : ''}</div>`).join('<div class="pm-vs">VS</div>')}</div>
        ${data.packNote ? `<p class="hint">${escHtml(data.packNote)}</p>` : ''}
        <div class="player-grid">${rs.map(r => `<div class="pill ${r.ok ? 'ok' : r.answered ? 'ko' : ''}">${escHtml(r.name)}${r.ok ? ` · +${r.points}${r.streak >= 2 ? ` · 🔥${r.streak}` : ''}` : r.answered ? ' · ✗' : ' ·'}</div>`).join('')}</div>
      </div>
      <div class="toolbar" style="justify-content:center"><button class="secondary" onclick="hostAction('skipPhase')">⏭️ ${data.isLast ? 'Résultats' : 'Suivant'}</button></div>`;
    if (window.HVSfx) HVSfx.play('good', 200);
  }
}
function updatePlusmoins(data) {
  if (data.kind !== 'progress') return;
  const bar = document.getElementById('pmprog'), txt = document.getElementById('pmtxt');
  if (bar) bar.style.width = `${Math.round((data.received / Math.max(1, data.expected)) * 100)}%`;
  if (txt) txt.textContent = `${data.received} / ${data.expected} réponse(s)`;
}
function revealPlusmoins(data) {
  if (data.phase !== 'end') return;
  clearInterval(cgTicker); pmLastKey = '';
  if (!data.error) confetti(60);
  app.innerHTML = `${QD_LOGO}${roundBadge('⚖️ Plus ou moins · résultat')}
    <div class="card wide">
      ${data.error ? `<h2 class="title-font">${escHtml(data.error)}</h2>` : (data.ranking[0] && data.ranking[0].points > 0 ? `<h2 class="title-font" style="color:var(--yellow)">⚖️ Fine balance : ${escHtml(data.ranking[0].name)}</h2>` : `<h2 class="title-font">😅 Personne n'a marqué de point</h2>`)}
      ${!data.error && data.ranking.length ? hvGamePodium(data.ranking) : ''}
      ${data.error ? '' : `<table class="cg-stats hv-stats"><thead><tr><th>Joueur</th><th>✅ Bonnes réponses</th><th>🔥 Meilleure série</th><th>Points</th></tr></thead><tbody>
        ${data.ranking.map(r => `<tr><td>${escHtml(r.name)}</td><td>${r.correct} / ${data.total}</td><td>${r.best}</td><td><b>${r.points}</b></td></tr>`).join('')}</tbody></table>`}
    </div>`;
  addButton('yellow', '🏁 Terminer', () => hostAction('finish'));
}
// ============================================================
// PLAIDOIRIE — écran TV : la motion, les avocats, leurs procédés imposés, le verdict
// ============================================================
let pdLastKey = '';
function pdSide(s, opts = {}) {
  return `<div class="pl-side ${s.side === 'Pour' ? 'pour' : 'contre'} ${opts.active ? 'act' : ''} ${opts.dim ? 'dim' : ''}">
    <span class="pl-tag">${s.side === 'Pour' ? '👍 POUR' : '👎 CONTRE'}</span><b>${escHtml(s.name)}</b>
    ${s.device ? `<div class="pl-dev"><small>Procédé imposé</small><strong>${escHtml(s.device.name)}</strong><i>${escHtml(s.device.def)}</i><em>${escHtml(s.device.ex)}</em></div>` : ''}
    ${opts.extra || ''}</div>`;
}
function renderPlaidoirie(data) {
  clearInterval(cgTicker);
  const key = `${data.phase}|${data.index}|${data.speaker ?? ''}`;
  if (key === pdLastKey && document.querySelector('.pl-card')) return;
  pdLastKey = key;
  const badge = roundBadge(`⚖️ Plaidoirie · ${data.index} / ${data.total}`);
  const motion = `<p class="en-ask">${escHtml(data.icon)} La cour examine la motion</p><h2 class="pl-motion">« ${escHtml(data.motion)} »</h2>`;
  if (data.phase === 'prep') {
    app.innerHTML = `${QD_LOGO}${badge}
      <div class="card wide pl-card">
        <div class="ec-time"><i data-hv-bar="${data.deadline}" data-hv-total="${data.prepMs}"></i></div>
        ${motion}
        <div class="pl-sides">${data.sides.map(s => pdSide(s)).join('')}</div>
        <p class="es-lead">Préparez vos arguments ! Chaque avocat doit glisser son procédé dans sa plaidoirie.</p>
      </div>
      <div class="toolbar" style="justify-content:center"><button class="secondary" onclick="hostAction('skipPhase')">▶️ Commencer</button></div>`;
  } else if (data.phase === 'plead') {
    app.innerHTML = `${QD_LOGO}${badge}
      <div class="card wide pl-card">
        ${motion}
        <div class="pl-sides">${data.sides.map((s, k) => pdSide(s, { active: k === data.speaker, dim: k !== data.speaker, extra: k === data.speaker ? `<div class="timer-ring" data-hv-deadline="${data.deadline}" data-hv-total="${data.pleadMs}" data-hv-low="10"></div>` : '' })).join('')}</div>
        <p class="es-lead">🎤 Silence dans la salle : <b>${escHtml(data.sides[data.speaker].name)}</b> a la parole.</p>
      </div>
      <div class="toolbar" style="justify-content:center"><button class="secondary" onclick="hostAction('skipPhase')">⏭️ ${data.speaker === 0 ? 'Au tour de la défense' : 'Passer au vote'}</button></div>`;
    if (window.HVSfx) HVSfx.play('tick', 0);
  } else if (data.phase === 'vote') {
    app.innerHTML = `${QD_LOGO}${badge}
      <div class="card wide pl-card">
        <div class="ec-time"><i data-hv-bar="${data.deadline}" data-hv-total="${data.voteMs}"></i></div>
        ${motion}
        <h2 class="in-big">⚖️ Le public délibère…</h2>
        <p class="es-lead">Qui a été le plus convaincant ? Et chaque procédé a-t-il été bien placé ?</p>
        <div class="bf-progress"><div class="bar"><span id="plprog" style="width:${Math.round(100 * data.received / Math.max(1, data.expected))}%"></span></div><small id="pltxt">${data.received} / ${data.expected} vote(s)</small></div>
      </div>
      <div class="toolbar" style="justify-content:center"><button class="secondary" onclick="hostAction('skipPhase')">⏭️ Verdict</button></div>`;
  } else if (data.phase === 'reveal') {
    app.innerHTML = `${QD_LOGO}${badge}
      <div class="card wide pl-card">
        ${motion}
        <h2 class="in-big ok">${data.winner === null ? '🤝 Égalité parfaite !' : `🏆 La cour donne raison à ${escHtml(data.results[data.winner].name)} !`}</h2>
        <div class="pl-sides">${data.results.map((r, k) => pdSide({ ...data.sides[k], device: null }, { active: k === data.winner, extra: `<p class="pl-res">🗳️ ${r.votes} vote(s)${r.device ? `<br>${r.devOk ? '✅' : '❌'} ${escHtml(r.device.name)} (${r.devYes}/${data.voters})` : ''}</p><p class="pl-pts">+${r.points}</p>` })).join('')}</div>
      </div>
      <div class="toolbar" style="justify-content:center"><button class="secondary" onclick="hostAction('skipPhase')">⏭️ ${data.isLast ? 'Résultats' : 'Affaire suivante'}</button></div>`;
    if (window.HVSfx) HVSfx.play('good', 200);
  }
}
function updatePlaidoirie(data) {
  if (data.kind !== 'progress') return;
  const bar = document.getElementById('plprog'), txt = document.getElementById('pltxt');
  if (bar) bar.style.width = `${Math.round((data.received / Math.max(1, data.expected)) * 100)}%`;
  if (txt) txt.textContent = `${data.received} / ${data.expected} vote(s)`;
}
function revealPlaidoirie(data) {
  if (data.phase !== 'end') return;
  clearInterval(cgTicker); pdLastKey = '';
  if (!data.error) confetti(60);
  app.innerHTML = `${QD_LOGO}${roundBadge('⚖️ Plaidoirie · résultat')}
    <div class="card wide">
      ${data.error ? `<h2 class="title-font">${escHtml(data.error)}</h2>` : (data.ranking[0] && data.ranking[0].points > 0 ? `<h2 class="title-font" style="color:var(--yellow)">⚖️ Ténor du barreau : ${escHtml(data.ranking[0].name)}</h2>` : `<h2 class="title-font">😅 Personne n'a marqué de point</h2>`)}
      ${!data.error && data.ranking.length ? hvGamePodium(data.ranking) : ''}
      ${data.error ? '' : `<table class="cg-stats hv-stats"><thead><tr><th>Joueur</th><th>🎤 Plaidoiries</th><th>🗳️ Votes reçus</th><th>🎯 Procédés réussis</th><th>Points</th></tr></thead><tbody>
        ${data.ranking.map(r => `<tr><td>${escHtml(r.name)}</td><td>${r.pleas}</td><td>${r.votes}</td><td>${r.devices}</td><td><b>${r.points}</b></td></tr>`).join('')}</tbody></table>`}
    </div>`;
  addButton('yellow', '🏁 Terminer', () => hostAction('finish'));
}

const qdIcon = (data, name) => (data.icons && data.icons[name]) || '';

// --- Pilotage automatique : compte à rebours, pause, passer ---------------------------
let qdAutoRaf = null;
let qdAuto = null; // { kind: 'next' | 'nextRound' | 'confirmTeams', label }
function qdAutoBar(data, kind, label) {
  qdAuto = { kind, label };
  if (!data.autoMode) {
    return `<div class="qz-auto"><button class="green" onclick="hostAction('${kind}')" style="padding:12px 26px;font-size:1rem">${label} →</button></div>`;
  }
  return `<div class="qz-auto" id="qdAuto"></div>`;
}
function qdAutoStart(nextAt, paused) {
  cancelAnimationFrame(qdAutoRaf);
  const el = document.getElementById('qdAuto');
  if (!el || !qdAuto) return;
  if (paused || !nextAt) {
    el.innerHTML = `<span>⏸️ En pause</span><button class="green" onclick="hostAction('resume')">▶ Reprendre</button>
      <button class="secondary" onclick="hostAction('${qdAuto.kind}')">${qdAuto.label} ⏭</button>`;
    return;
  }
  const total = Math.max(1000, nextAt - Date.now());
  el.innerHTML = `<span id="qdAutoTxt"></span><span class="qz-countdown"><span id="qdAutoFill"></span></span>
    <button class="secondary" onclick="hostAction('pause')">⏸ Pause</button>
    <button class="secondary" onclick="hostAction('${qdAuto.kind}')">Passer ⏭</button>`;
  const txt = document.getElementById('qdAutoTxt'), fill = document.getElementById('qdAutoFill');
  const tick = () => {
    if (!document.body.contains(fill)) return;
    const left = Math.max(0, nextAt - Date.now());
    txt.textContent = `${qdAuto.label} dans ${Math.ceil(left / 1000)} s`;
    fill.style.transform = `scaleX(${left / total})`;
    if (left > 0) qdAutoRaf = requestAnimationFrame(tick);
  };
  tick();
}

// Podium du Quiz Duel : le podium commun.
function qdPodium(list) { return hvPodium(list); }

function renderQuizduel(data) {
  document.body.classList.add('hv-ingame');
  cancelAnimationFrame(qdAutoRaf);
  qdAuto = null;
  if (data.phase === 'teams') {
    const teamsHtml = data.teams.map(t => `
      <div class="admin-section" style="text-align:left">
        <h2>${escHtml(t.name)}</h2>
        <div class="player-grid" style="justify-content:flex-start">${t.members.map(m => `<div class="player-chip">${escHtml(m)}</div>`).join('')}</div>
      </div>`).join('');
    app.innerHTML = `
      ${QD_LOGO}
      ${roundBadge('⚡ Quiz Duel · les équipes')}
      <div class="card wide">
        ${teamsHtml}
        <div class="toolbar" style="justify-content:center">
          <button class="secondary" id="qzReshuffleBtn">🔀 Mélanger les équipes</button>
          ${data.autoMode ? '' : '<button class="green" id="qzConfirmBtn">Lancer la partie 🎉</button>'}
        </div>
        ${data.autoMode ? qdAutoBar(data, 'confirmTeams', 'Début de la partie') : ''}
      </div>`;
    document.getElementById('qzReshuffleBtn').onclick = () => hostAction('reshuffleTeams');
    const c = document.getElementById('qzConfirmBtn');
    if (c) c.onclick = () => hostAction('confirmTeams');
    if (data.autoMode) qdAutoStart(data.nextAt, data.paused);
  } else if (data.phase === 'draft') {
    const icons = data.icons || {};
    app.innerHTML = `
      ${QD_LOGO}
      ${roundBadge('⚡ Quiz Duel · choix des thèmes')}
      <div class="card wide">
        <div class="timer-ring" id="miscTimer">--:--</div>
        <p style="font-size:1.3rem">📱 ${data.teamMode ? 'Chaque équipe vote' : 'Chacun vote'} pour ${data.themesPerPlayer} thème${data.themesPerPlayer > 1 ? 's' : ''} sur son téléphone</p>
        <div class="theme-cloud">${(data.allThemes || []).map(t => `<span>${icons[t] || ''} ${escHtml(t)}</span>`).join('')}</div>
        <div class="progress-wrap"><div class="progress-bar" id="qzdprog"></div></div>
        <p class="hint" id="qzdtxt"></p>
        <button id="qzSkipBtn" class="secondary">⏭️ Passer maintenant</button>
      </div>`;
    startMiscTimer('miscTimer', data.deadline, data.totalMs);
    document.getElementById('qzSkipBtn').onclick = () => hostAction('skipPhase');
  } else if (data.phase === 'pick') {
    const who = data.teamMode ? data.pickerTeamName : data.pickerName;
    app.innerHTML = `
      ${QD_LOGO}
      ${roundBadge(`⚡ Quiz Duel · manche ${data.round} / ${data.totalRounds}`)}
      <div class="card wide">
        <div class="timer-ring" id="miscTimer">--:--</div>
        <p style="font-size:1.35rem">🎯 <b style="color:var(--gold-2)">${escHtml(who || '')}</b> choisit le thème :</p>
        <div class="matchup">
          ${data.options.map(t => `<div class="answer-card theme-card" style="width:250px"><span class="theme-ico">${qdIcon(data, t)}</span>${escHtml(t)}</div>`).join('')}
        </div>
        <button id="qzSkipBtn" class="secondary">🎲 Choisir au hasard</button>
      </div>`;
    startMiscTimer('miscTimer', data.deadline, data.totalMs);
    document.getElementById('qzSkipBtn').onclick = () => hostAction('skipPhase');
  } else if (data.phase === 'question') {
    app.innerHTML = `
      ${QD_LOGO}
      ${roundBadge(`${data.themeIcon || '⚡'} ${escHtml(data.themeName)} · question ${data.questionIndex + 1} / ${data.totalQuestions}`)}
      <div style="margin:-4px 0 8px">${HVUi.levelChip(!!data.hard)}</div>
      <div class="card wide">
        <div class="timer-ring" id="miscTimer">--:--</div>
        ${qzTypeHint(data)}
        <div class="prompt-box">${data.question}</div>
        ${qzQuestionBody(data)}
        <div class="progress-wrap"><div class="progress-bar" id="qzprog"></div></div>
        <p class="hint" id="qztxt">0 / 0 réponses reçues</p>
        <button id="qzSkipBtn" class="secondary">⏭️ Révéler maintenant</button>
      </div>`;
    startMiscTimer('miscTimer', data.deadline, data.totalMs);
    document.getElementById('qzSkipBtn').onclick = () => hostAction('skipPhase');
  } else if (data.phase === 'results') {
    const players = data.gains.map(g => ({ name: g.name, score: g.total, rank: g.rank, gained: g.gained }));
    const teams = data.teams ? data.teams.map(t => ({ name: t.name, score: t.score, rank: t.rank })) : null;
    app.innerHTML = `
      ${QD_LOGO}
      ${roundBadge(data.isFinal ? '🏆 Classement final du Quiz Duel' : `🏆 Podium · manche ${data.round} / ${data.totalRounds}`)}
      <div class="card wide">
        <p class="hint">${data.isFinal ? 'Dernière manche jouée' : 'Thème joué'} : ${escHtml(data.themeName || '')}</p>
        ${teams ? `<h3 style="margin:10px 0 0">Équipes</h3>${qdPodium(teams)}<h3 style="margin:22px 0 0">Joueurs</h3>` : ''}
        ${qdPodium(players)}
        ${qdAutoBar(data, 'nextRound', data.isFinal ? 'Fin du Quiz Duel' : 'Manche suivante')}
      </div>`;
    if (data.gains.length) confetti(data.isFinal ? 90 : 40);
    if (data.autoMode) qdAutoStart(data.nextAt, data.paused);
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
    // Grille régulière : 2 colonnes pour 4 choix (2 + 2 au lieu de 3 + 1), une seule ligne pour 2 ou 3.
    const n = v.choices.length;
    return `<div class="qz-choices" style="--cols:${n === 4 || n > 4 ? 2 : n}">${v.choices.map((c, i) => `<div class="answer-card" id="qzc${i}"><span class="qz-letter">${v.type === 'qcm' ? String.fromCharCode(65 + i) : i === 0 ? '✓' : '✗'}</span><span class="qz-txt">${c}</span></div>`).join('')}</div>`;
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
  } else if (data.kind === 'paused') {
    qdAutoStart(data.nextAt, data.paused);
  }
}

// Correction : bonne réponse en vert, mauvais choix en rouge (avec qui les a choisis), explication.
function revealQuizduel(data) {
  clearInterval(miscTimerInterval);
  const good = data.correctIndexes || (data.correct !== null && data.correct !== undefined ? [data.correct] : []);
  const pickedBy = {};
  data.results.forEach(r => {
    const picks = r.choices || (Number.isInteger(r.choice) ? [r.choice] : []);
    picks.forEach(i => { (pickedBy[i] = pickedBy[i] || []).push(r.name); });
  });
  document.querySelectorAll('[id^="qzc"]').forEach(el => {
    const i = Number(el.id.slice(3));
    const who = pickedBy[i] || [];
    if (good.includes(i)) { el.classList.add('is-right'); el.insertAdjacentHTML('afterbegin', '<span class="ac-tag">Bonne réponse</span>'); }
    else if (who.length) el.classList.add('is-wrong');
    else el.classList.add('is-dim');
    if (who.length) el.insertAdjacentHTML('beforeend', `<span class="ac-who">${who.map(escHtml).join(', ')}</span>`);
  });
  if (data.results.some(r => r.correct)) { confetti(30); }
  const card = document.querySelector('.card');
  const skipBtn = document.getElementById('qzSkipBtn');
  if (skipBtn) skipBtn.remove();
  ['qzprog', 'qztxt'].forEach(id => { const el = document.getElementById(id); if (el) (el.closest('.progress-wrap') || el).remove(); });
  const ring = document.getElementById('miscTimer'); if (ring) ring.remove();
  const div = document.createElement('div');
  div.style.marginTop = '16px';
  const answerHtml = data.answerDisplay && !(data.questionType === 'qcm' && good.length === 1) && data.questionType !== 'vrai_faux'
    ? `<p style="font-size:1.25rem">✅ <b>Réponse :</b> ${escHtml(data.answerDisplay)}</p>` : '';
  const explainHtml = data.explication ? `<div class="qz-explain"><b>💡 Le savais-tu ?</b>${escHtml(data.explication)}</div>` : '';
  const gainsHtml = `<div class="player-grid">${data.results.filter(r => r.answered).map(r =>
    `<div class="pill" style="${r.correct ? 'border-color:var(--ok);color:var(--ok)' : r.partial ? 'border-color:var(--amber);color:var(--amber)' : 'border-color:var(--ko);color:var(--ko)'}">${r.correct ? '✅' : r.partial ? '🟡' : '❌'} ${escHtml(r.name)}${r.answer && !['qcm', 'vrai_faux'].includes(data.questionType) ? ` — ${escHtml(r.answer)}` : ''} : +${r.points}</div>`).join('')
    || '<p class="hint">Personne n\'a répondu.</p>'}</div>`;
  const teamsHtml = data.teams ? `<div class="player-grid">${data.teams.map(t => `<div class="pill">${escHtml(t.name)} : ${t.score} pts</div>`).join('')}</div>` : '';
  const votesHtml = data.questionVotes ? '<p id="qzVotes" class="hint" style="font-size:1.05rem">Votez sur vos téléphones : cette question était-elle bonne ? 👍 / 👎</p>' : '';
  div.innerHTML = `${answerHtml}${explainHtml}${gainsHtml}${teamsHtml}${votesHtml}
    ${qdAutoBar(data, 'next', data.isLast ? 'Podium de la manche' : 'Question suivante')}`;
  card.appendChild(div);
  if (data.autoMode) qdAutoStart(data.nextAt, data.paused);
}

// ============================================================
// TÊTE EN L'AIR (Heads Up)
// ============================================================
let huTimerInterval = null;
let huTimeLeft = 0;

function renderHeadsup(data) {
  if (data.phase === 'ready') {
    app.innerHTML = `
      <div class="logo small"><span class="hv-mark"><b>HV</b></span><span class="hv-word"><strong>HVLT</strong><small>Party</small></span></div>
      ${roundBadge('Tête en l\'air — préparation')}
      <div class="card wide">
        <p style="font-size:1.2rem">Les noms viennent uniquement du paquet choisi (ajout de noms perso désactivé).</p>
        <button id="startTurnsBtn" class="green">Commencer les tours ▶</button>
      </div>`;
    document.getElementById('startTurnsBtn').onclick = () => hostAction('startTurns');
  } else if (data.phase === 'collect') {
    app.innerHTML = `
      <div class="logo small"><span class="hv-mark"><b>HV</b></span><span class="hv-word"><strong>HVLT</strong><small>Party</small></span></div>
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
      <div class="logo small"><span class="hv-mark"><b>HV</b></span><span class="hv-word"><strong>HVLT</strong><small>Party</small></span></div>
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
      <div class="logo small"><span class="hv-mark"><b>HV</b></span><span class="hv-word"><strong>HVLT</strong><small>Party</small></span></div>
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
    <div class="logo small"><span class="hv-mark"><b>HV</b></span><span class="hv-word"><strong>HVLT</strong><small>Party</small></span></div>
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
      <div class="logo small"><span class="hv-mark"><b>HV</b></span><span class="hv-word"><strong>HVLT</strong><small>Party</small></span></div>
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
      <div class="logo small"><span class="hv-mark"><b>HV</b></span><span class="hv-word"><strong>HVLT</strong><small>Party</small></span></div>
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
      <div class="logo small"><span class="hv-mark"><b>HV</b></span><span class="hv-word"><strong>HVLT</strong><small>Party</small></span></div>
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
      <div class="logo small"><span class="hv-mark"><b>HV</b></span><span class="hv-word"><strong>HVLT</strong><small>Party</small></span></div>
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
    <div class="logo small"><span class="hv-mark"><b>HV</b></span><span class="hv-word"><strong>HVLT</strong><small>Party</small></span></div>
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
      <div class="logo small"><span class="hv-mark"><b>HV</b></span><span class="hv-word"><strong>HVLT</strong><small>Party</small></span></div>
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
      <div class="logo small"><span class="hv-mark"><b>HV</b></span><span class="hv-word"><strong>HVLT</strong><small>Party</small></span></div>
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
      ${data.phase === 'roundIntro' ? `<div class="screen-title">${tuEsc(data.roundLabel)}</div>` : `<div class="logo small"><span class="hv-mark"><b>HV</b></span><span class="hv-word"><strong>HVLT</strong><small>Party</small></span></div>${roundBadge(data.roundLabel)}`}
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
      <div class="logo small"><span class="hv-mark"><b>HV</b></span><span class="hv-word"><strong>HVLT</strong><small>Party</small></span></div>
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
  const bar = document.getElementById(id);
  if (!deadline || !duration || !bar) return;
  // La barre se vide en continu (animation du navigateur) ; seule la couleur change par paliers.
  bar.style.width = '100%';
  bar.style.transition = 'background .4s';
  bar.dataset.hvBar = deadline;
  bar.dataset.hvTotal = duration * 1000;
  const tick = () => {
    const el = document.getElementById(id);
    if (!el) { clearInterval(tuBarInterval); return; }
    const ratio = Math.max(0, Math.min(1, (deadline - HVTime.now()) / (duration * 1000)));
    el.style.background = ratio > 0.5 ? '' : ratio > 0.2 ? '#ffb703' : '#e63946';
  };
  HVTime.kick();
  tick();
  tuBarInterval = setInterval(tick, 500);
}

// Carte affichée sur l'écran hôte (partie sur un seul écran / manette unique)
function revealTimesup(data) {
  if (data.kind !== 'card') return;
  const el = document.getElementById('tuCard');
  if (!el) return;
  if (TV_MODE) { el.innerHTML = '<p class="hint" style="font-size:1.2rem">🤫 Carte affichée sur l\'écran du décrivant</p>'; return; }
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
      <div class="logo small"><span class="hv-mark"><b>HV</b></span><span class="hv-word"><strong>HVLT</strong><small>Party</small></span></div>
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
      <div class="logo small"><span class="hv-mark"><b>HV</b></span><span class="hv-word"><strong>HVLT</strong><small>Party</small></span></div>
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
    <div class="logo small"><span class="hv-mark"><b>HV</b></span><span class="hv-word"><strong>HVLT</strong><small>Party</small></span></div>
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
