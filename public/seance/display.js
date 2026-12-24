const CIRC = 2 * Math.PI * 88;
const params = new URLSearchParams(window.location.search);
let sessionId = params.get('session');

const els = {
  pickerScreen: document.getElementById('picker-screen'),
  pickerSelect: document.getElementById('picker-select'),
  pickerGo: document.getElementById('picker-go'),
  content: document.getElementById('display-content'),
  title: document.getElementById('title'),
  clock: document.getElementById('clock'),
  instruction: document.getElementById('instruction'),
  arc: document.getElementById('arc'),
  time: document.getElementById('time'),
  elapsed: document.getElementById('elapsed'),
  modeLabel: document.getElementById('mode-label'),
  endTime: document.getElementById('end-time'),
  statusLabel: document.getElementById('status-label'),
  badges: document.getElementById('badges'),
  noBadges: document.getElementById('no-badges'),
  synthesisPanel: document.getElementById('synthesis-panel'),
  synConnected: document.getElementById('syn-connected'),
  synFinished: document.getElementById('syn-finished'),
  synAvg: document.getElementById('syn-avg'),
  synTasks: document.getElementById('syn-tasks'),
  synFinishedList: document.getElementById('syn-finished-list'),
  alertFlash: document.getElementById('alert-flash'),
  themeToggle: document.getElementById('theme-toggle'),
  conn: document.getElementById('conn'),
  ticks: document.getElementById('ticks'),
};

let catalog = { categories: [], badges: [] };
function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
let lastAnonymizeMode = 'nominatif';

// --- Cadran : traits comme une horloge d'instrument -----------------
(function drawTicks() {
  const cx = 100, cy = 100, rOuter = 88, rInner = 80;
  for (let i = 0; i < 60; i++) {
    const angle = (i / 60) * 2 * Math.PI - Math.PI / 2;
    const major = i % 5 === 0;
    const rI = major ? rInner - 4 : rInner;
    const x1 = cx + rOuter * Math.cos(angle), y1 = cy + rOuter * Math.sin(angle);
    const x2 = cx + rI * Math.cos(angle), y2 = cy + rI * Math.sin(angle);
    const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    line.setAttribute('x1', x1); line.setAttribute('y1', y1);
    line.setAttribute('x2', x2); line.setAttribute('y2', y2);
    line.setAttribute('stroke', 'var(--dial-track)');
    line.setAttribute('stroke-width', major ? 2 : 1);
    els.ticks.appendChild(line);
  }
})();

function fmt(totalSeconds) {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`;
}
function fmtClock(ms) { return new Date(ms).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }); }

function updateClock() { els.clock.textContent = new Date().toLocaleTimeString('fr-FR'); }
setInterval(updateClock, 1000);
updateClock();

function renderBadges(state) {
  els.badges.innerHTML = '';
  let activeCount = 0;
  for (const cat of catalog.categories) {
    const items = catalog.badges.filter((b) => b.category === cat.id);
    const activeTiles = [];
    for (const b of items) {
      const val = state.badges[b.id];
      let active = false, color = null, label = b.label;
      if (b.kind === 'toggle') { active = Boolean(val); color = b.color; }
      else if (val && val !== 'off') {
        active = true;
        const st = (b.states || []).find((s) => s.value === val);
        if (st) { color = st.color; label = `${b.label} : ${st.label}`; }
      }
      if (!active) continue;
      activeCount++;
      const tile = document.createElement('div');
      tile.className = `badge-tile active ${color}`;
      tile.innerHTML = `<span class="dot"></span><span>${esc(b.icon)} ${esc(label)}</span>`;
      activeTiles.push(tile);
    }
    if (activeTiles.length) {
      const group = document.createElement('div');
      group.className = 'badge-category-group';
      activeTiles.forEach((t) => group.appendChild(t));
      els.badges.appendChild(group);
    }
  }
  els.noBadges.style.display = activeCount === 0 ? 'block' : 'none';
}

function renderState(state) {
  els.title.textContent = state.title || 'Séance';
  els.instruction.textContent = state.instruction || '';
  lastAnonymizeMode = state.anonymizeMode || 'nominatif';

  if (state.mode === 'countdown') {
    els.modeLabel.textContent = 'Compte à rebours';
    els.time.textContent = fmt(state.remainingSeconds);
    els.endTime.textContent = (state.endAt && state.remainingSeconds > 0 ? `Fin prévue à ${fmtClock(state.endAt)}` : '')
      + (state.extraEndAt ? `${state.remainingSeconds > 0 ? ' · ' : ''}⅓ tiers-temps jusqu'à ${fmtClock(state.extraEndAt)}` : '');
    const pct = state.percentElapsed ?? 0;
    els.arc.setAttribute('stroke-dasharray', CIRC.toFixed(2));
    els.arc.setAttribute('stroke-dashoffset', (CIRC * (1 - pct / 100)).toFixed(2));
    els.arc.style.stroke = pct >= 90 ? 'var(--red)' : pct >= 75 ? 'var(--orange)' : 'var(--accent)';
  } else {
    els.modeLabel.textContent = 'Chronomètre';
    els.time.textContent = fmt(state.elapsedSeconds);
    els.endTime.textContent = '';
    els.arc.setAttribute('stroke-dashoffset', CIRC.toFixed(2));
  }
  els.elapsed.textContent = `écoulé : ${Math.floor(state.elapsedSeconds / 60)} min`;

  const statusMap = { idle: 'En attente', running: '', paused: 'En pause', finished: 'Temps écoulé', ended: 'Séance terminée' };
  els.statusLabel.textContent = statusMap[state.status] || '';

  els.synthesisPanel.style.display = state.displaySynthesis ? 'block' : 'none';
  renderMessage(state.message);
  renderBadges(state);
}

function renderSynthesis(data) {
  const { synthesis, finishedNames } = data;
  els.synConnected.textContent = synthesis.connected;
  els.synFinished.textContent = synthesis.finished;
  els.synAvg.textContent = `${synthesis.avgProgress}%`;

  els.synTasks.innerHTML = synthesis.taskProgress.map((t) => {
    const pct = t.total ? Math.round((t.done / t.total) * 100) : 0;
    return `<div class="task-bar-row">
      <span class="task-label">${esc(t.label)}</span>
      <span class="progress-bar"><span style="width:${pct}%"></span></span>
      <span>${t.done}/${t.total}</span>
    </div>`;
  }).join('');

  // Le serveur applique déjà le mode d'anonymat choisi par l'enseignant.
  els.synFinishedList.innerHTML = '';
  (finishedNames || []).forEach((label) => {
    const pill = document.createElement('span');
    pill.className = 'pill green';
    pill.textContent = `✓ ${label}`;
    els.synFinishedList.appendChild(pill);
  });
}

// --- Message de l'enseignant : bandeau sous la consigne ----------------
let lastMessageAt = null;
function renderMessage(m) {
  const box = document.getElementById('display-message');
  box.hidden = !m;
  if (!m) { lastMessageAt = null; return; }
  document.getElementById('display-message-text').textContent = m.text;
  if (m.at !== lastMessageAt) { box.classList.remove('flash'); void box.offsetWidth; box.classList.add('flash'); if (lastMessageAt !== null) beep(); }
  lastMessageAt = m.at;
}
// --- Alertes : bannière + bip sonore ---------------------------------
let audioCtx;
function beep() {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const o = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    o.type = 'sine'; o.frequency.value = 880;
    g.gain.setValueAtTime(0.0001, audioCtx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.35, audioCtx.currentTime + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + 0.5);
    o.connect(g).connect(audioCtx.destination);
    o.start(); o.stop(audioCtx.currentTime + 0.55);
  } catch (e) { /* audio non disponible */ }
}
function showAlert(label) {
  els.alertFlash.textContent = label;
  els.alertFlash.classList.add('show');
  beep();
  setTimeout(() => els.alertFlash.classList.remove('show'), 3200);
}

els.themeToggle.addEventListener('click', () => {
  const isLight = document.documentElement.dataset.theme === 'light';
  document.documentElement.dataset.theme = isLight ? 'dark' : 'light';
  els.themeToggle.textContent = isLight ? 'Thème clair' : 'Thème sombre';
});

// --- Sélecteur de séance (si aucun ?session= dans l'URL) -----------------
async function showPicker() {
  els.pickerScreen.style.display = 'block';
  document.body.style.display = 'block';
  const res = await fetch('/api/seance/sessions/live', { credentials: 'include' });
  if (res.status === 401) {
    els.pickerSelect.innerHTML = '<option value="">Connecte-toi d\'abord à l\'espace enseignant (/seance), ou ouvre la projection depuis une séance</option>';
    return;
  }
  const sessions = await res.json();
  if (!sessions.length) {
    els.pickerSelect.innerHTML = '<option value="">Aucune séance active — crée-en une depuis l\'espace enseignant</option>';
    return;
  }
  els.pickerSelect.innerHTML = sessions.map((s) => `<option value="${s.id}">${esc(s.title)} — ${esc(s.className || 'sans classe')} (${s.code})</option>`).join('');
}
els.pickerGo.addEventListener('click', () => {
  const id = els.pickerSelect.value;
  if (id) window.location.href = `/seance/display?session=${id}`;
});

// --- Connexion temps réel ----------------------------------------------
const socket = io('/seance');
socket.on('connect', () => {
  els.conn.classList.remove('offline'); els.conn.lastChild.textContent = ' Connecté';
  if (sessionId) socket.emit('display:watch', { sessionId }); // (ré)abonnement, y compris après coupure
});
socket.on('disconnect', () => { els.conn.classList.add('offline'); els.conn.lastChild.textContent = ' Hors ligne'; });
socket.on('state:update', (s) => { if (String(s.id) === String(sessionId)) renderState(s); });
socket.on('synthesis:update', (data) => renderSynthesis(data));
socket.on('alert', ({ label }) => showAlert(label));
socket.on('message', (m) => renderMessage(m));

(async function init() {
  if (!sessionId) { await showPicker(); return; }
  document.body.style.display = 'flex';
  els.content.style.display = 'flex';
  catalog = await fetch('/api/seance/badges').then((r) => r.json());
  if (socket.connected) socket.emit('display:watch', { sessionId });
})();
