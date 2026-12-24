const socket = io('/seance');
let sessionInfo = null;
let badgesCatalog = { badges: [] };
let sessionId = null;
let sessionCode = null;
let registered = false;
let checklist = [];
let taskStatus = {};
const flags = { blocked: false, hand: false, finished: false };
let handSeen = false;
let extraPct = 0;
let lastState = null;

const els = {
  joinScreen: document.getElementById('join-screen'),
  nameScreen: document.getElementById('name-screen'),
  taskScreen: document.getElementById('task-screen'),
  codeInput: document.getElementById('code-input'),
  joinError: document.getElementById('join-error'),
  studentSelectField: document.getElementById('student-select-field'),
  studentSelect: document.getElementById('student-select'),
  studentNameField: document.getElementById('student-name-field'),
  studentNameInput: document.getElementById('student-name-input'),
  nameSessionTitle: document.getElementById('name-session-title'),
  nameSessionInstruction: document.getElementById('name-session-instruction'),
  taskSessionTitle: document.getElementById('task-session-title'),
  taskSessionInstruction: document.getElementById('task-session-instruction'),
  taskTime: document.getElementById('task-time'),
  taskStatus: document.getElementById('task-status'),
  taskBadges: document.getElementById('task-badges'),
  taskList: document.getElementById('task-list'),
  comment: document.getElementById('comment'),
};

function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function fmt(totalSeconds) {
  const s = Math.max(0, Math.floor(totalSeconds ?? 0));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`;
}

// Jeton privé par séance, gardé dans le navigateur : permet de retrouver sa place
// après un rafraîchissement, une mise en veille ou un changement de réseau.
const tokenKey = (code) => `seance-token:${code}`;
const saveToken = (token) => { try { localStorage.setItem(tokenKey(sessionCode), token); } catch (e) { /* navigation privée */ } };
const loadToken = () => { try { return localStorage.getItem(tokenKey(sessionCode)); } catch (e) { return null; } };
const clearToken = () => { try { localStorage.removeItem(tokenKey(sessionCode)); } catch (e) { /* ignore */ } };

async function fetchSession(code) {
  els.joinError.textContent = '';
  try {
    const res = await fetch(`/api/seance/join/${encodeURIComponent(code)}`);
    if (!res.ok) { els.joinError.textContent = 'Code de séance introuvable ou séance terminée.'; return; }
    sessionInfo = await res.json();
    sessionId = sessionInfo.session.id;
    sessionCode = sessionInfo.session.code;
    history.replaceState(null, '', `/seance/join?code=${sessionCode}`);
    badgesCatalog = await fetch('/api/seance/badges').then((r) => r.json());
    const token = loadToken();
    if (token) {
      socket.emit('student:resume', { sessionId, token }, (r) => {
        if (r && r.ok) return;
        clearToken();
        showNameScreen();
      });
    } else {
      showNameScreen();
    }
  } catch (e) {
    els.joinError.textContent = 'Erreur de connexion au serveur.';
  }
}

function showNameScreen() {
  els.joinScreen.style.display = 'none';
  els.nameScreen.style.display = 'block';
  els.nameSessionTitle.textContent = sessionInfo.session.title;
  els.nameSessionInstruction.textContent = sessionInfo.session.instruction || '';
  if (sessionInfo.students && sessionInfo.students.length) {
    els.studentSelectField.style.display = 'block';
    els.studentSelect.innerHTML = sessionInfo.students
      .map((s) => `<option value="${s.id}">${esc(s.first_name)} ${esc(s.last_name)}</option>`).join('')
      + '<option value="__other__">Autre / invité</option>';
    els.studentNameField.style.display = 'none';
  } else {
    els.studentSelectField.style.display = 'none';
    els.studentNameField.style.display = 'block';
  }
}
els.studentSelect.addEventListener('change', () => {
  els.studentNameField.style.display = els.studentSelect.value === '__other__' ? 'block' : 'none';
});

document.getElementById('btn-fetch-session').addEventListener('click', () => {
  const code = els.codeInput.value.trim().toUpperCase();
  if (code) fetchSession(code);
});
els.codeInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') document.getElementById('btn-fetch-session').click(); });

document.getElementById('btn-join').addEventListener('click', () => {
  let studentId = null, displayName = '';
  if (sessionInfo.students && sessionInfo.students.length && els.studentSelect.value !== '__other__') {
    studentId = Number(els.studentSelect.value);
  } else {
    displayName = els.studentNameInput.value.trim();
    if (!displayName) return alert('Merci de saisir ton prénom et nom.');
  }
  socket.emit('student:join', { sessionId, studentId, displayName }, (r) => {
    if (r && r.error) alert(r.error);
  });
});

socket.on('student:registered', (data) => {
  registered = true;
  saveToken(data.token);
  taskStatus = data.taskStatus || {};
  flags.blocked = data.blocked; flags.hand = data.handRaised; flags.finished = data.finished;
  handSeen = Boolean(data.handSeen); extraPct = data.extraPct || 0;
  syncToggleButtons();
  if (lastState) renderTime(lastState);
  els.joinScreen.style.display = 'none';
  els.nameScreen.style.display = 'none';
  els.taskScreen.style.display = 'block';
  renderTasks();
});

// Reconnexion réseau : on reprend automatiquement sa place avec le jeton.
socket.on('connect', () => {
  if (!registered || !sessionId) return;
  const token = loadToken();
  if (token) socket.emit('student:resume', { sessionId, token });
});

socket.on('state:update', (s) => {
  if (s.id !== sessionId) return;
  els.taskSessionTitle.textContent = s.title;
  els.taskSessionInstruction.textContent = s.instruction || '';
  // On ne redessine la checklist que si elle a changé : le minuteur envoie un état chaque
  // seconde, et redessiner à chaque fois pouvait faire « rater » un tap sur téléphone.
  const checklistChanged = JSON.stringify(s.checklist) !== JSON.stringify(checklist);
  checklist = s.checklist;
  lastState = s;
  renderTime(s);
  renderMessage(s.message);
  const badgesKey = JSON.stringify(s.badges);
  if (badgesKey !== lastBadgesKey) { lastBadgesKey = badgesKey; renderBadgesMini(s.badges); }
  if (checklistChanged) renderTasks();
});
let lastBadgesKey = null;

// Temps affiché : celui de l'élève (majoré s'il a un tiers-temps).
function renderTime(s) {
  const statusMap = { idle: 'En attente', running: 'En cours', paused: 'En pause', finished: 'Temps écoulé', ended: 'Séance terminée' };
  const box = document.getElementById('st-extra');
  if (s.mode === 'countdown') {
    const own = s.durationSeconds * (1 + extraPct / 100);
    const left = Math.max(0, own - s.elapsedSeconds);
    els.taskTime.textContent = fmt(left);
    const status = left <= 0 ? 'Temps écoulé' : s.status === 'finished' && extraPct ? 'En cours' : statusMap[s.status] || '';
    els.taskStatus.textContent = `${status} — temps restant`;
    box.hidden = !extraPct;
    if (extraPct) {
      const end = s.status === 'running' ? ` · fin à ${new Date(Date.now() + left * 1000).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}` : '';
      box.textContent = `⅓ Tiers-temps : +${extraPct} %, soit ${Math.round(s.durationSeconds * extraPct / 6000)} min de plus${end}`;
    }
  } else {
    els.taskTime.textContent = fmt(s.elapsedSeconds);
    els.taskStatus.textContent = `${statusMap[s.status] || ''} — temps écoulé`;
    box.hidden = true;
  }
  if (s.status === 'ended') els.taskStatus.textContent = statusMap.ended;
}

let lastMessageAt = null;
function renderMessage(m) {
  const box = document.getElementById('st-message');
  box.hidden = !m;
  if (!m) { lastMessageAt = null; return; }
  document.getElementById('st-message-text').textContent = m.text;
  if (lastMessageAt !== null && m.at !== lastMessageAt) notify();
  lastMessageAt = m.at;
}
function notify() {
  if (navigator.vibrate) navigator.vibrate([120, 80, 120]);
  const box = document.getElementById('st-message');
  box.classList.remove('flash'); void box.offsetWidth; box.classList.add('flash');
}
socket.on('message', ({ text, at }) => { renderMessage({ text, at }); });
socket.on('student:extra', (d) => { extraPct = d.extraPct || 0; if (lastState) renderTime(lastState); });
socket.on('student:hand-state', (d) => {
  flags.hand = d.handRaised; handSeen = d.seen;
  if (d.resolved) flags.blocked = false;
  if (d.seen && navigator.vibrate) navigator.vibrate(200);
  syncToggleButtons();
});

socket.on('alert', ({ label, key }) => {
  // La fin du temps normal ne concerne pas l'élève en tiers-temps.
  if (key === 'end' && extraPct) return;
  if (navigator.vibrate) navigator.vibrate(200);
  els.taskStatus.textContent = label;
});

function renderBadgesMini(sessionBadges) {
  els.taskBadges.innerHTML = '';
  for (const b of badgesCatalog.badges || []) {
    const val = sessionBadges[b.id];
    let active = false, color = null, label = b.label;
    if (b.kind === 'toggle') { active = Boolean(val); color = b.color; }
    else if (val && val !== 'off') {
      active = true;
      const st = (b.states || []).find((x) => x.value === val);
      if (st) { color = st.color; label = `${b.label} : ${st.label}`; }
    }
    if (!active) continue;
    const tile = document.createElement('div');
    tile.className = `badge-tile active ${color || ''}`;
    tile.innerHTML = `<span>${esc(b.icon)}</span><span>${esc(label)}</span>`;
    els.taskBadges.appendChild(tile);
  }
}

function renderTasks() {
  els.taskList.innerHTML = checklist.map((t) => {
    const done = Boolean(taskStatus[t.id]);
    return `<div class="task-item ${done ? 'done' : ''}" data-task-id="${esc(t.id)}">
      <div class="check">${done ? '✓' : ''}</div>
      <div class="label">${esc(t.label)}</div>
    </div>`;
  }).join('') || '<div class="empty-hint">Aucune étape définie pour ce TP.</div>';
  els.taskList.querySelectorAll('.task-item').forEach((el) => {
    el.addEventListener('click', () => {
      const taskId = el.dataset.taskId;
      const done = !taskStatus[taskId];
      taskStatus[taskId] = done;
      socket.emit('student:task-toggle', { taskId, done });
      renderTasks();
    });
  });
}

document.getElementById('btn-send-comment').addEventListener('click', () => {
  socket.emit('student:comment', { comment: els.comment.value });
  els.comment.value = '';
  document.getElementById('btn-send-comment').textContent = 'Envoyé ✓';
  setTimeout(() => { document.getElementById('btn-send-comment').textContent = 'Envoyer'; }, 1500);
});

const TOGGLES = [
  { id: 'btn-blocked', event: 'student:blocked', flag: 'blocked', cls: 'blocked' },
  { id: 'btn-hand', event: 'student:hand', flag: 'hand', cls: 'hand' },
  { id: 'btn-finished', event: 'student:finished', flag: 'finished', cls: 'finished' },
];
function syncToggleButtons() {
  for (const t of TOGGLES) {
    const btn = document.getElementById(t.id);
    btn.classList.toggle('active', Boolean(flags[t.flag]));
    btn.classList.toggle(t.cls, Boolean(flags[t.flag]));
  }
  document.getElementById('btn-hand').textContent = flags.hand ? '🙋 Baisser la main' : '🙋 Lever la main';
  const info = document.getElementById('hand-info');
  info.hidden = !flags.hand;
  info.className = `hand-info ${handSeen ? 'seen' : ''}`;
  info.textContent = handSeen ? '👀 Ton enseignant arrive !' : '🙋 Main levée : tu es dans la file d\'attente, ton enseignant passe dans l\'ordre d\'arrivée.';
}
for (const t of TOGGLES) {
  document.getElementById(t.id).addEventListener('click', () => {
    flags[t.flag] = !flags[t.flag];
    if (t.flag === 'hand') handSeen = false;
    syncToggleButtons();
    socket.emit(t.event, { value: flags[t.flag] });
  });
}

// --- Démarrage : code déjà présent dans l'URL ? -------------------------
(function init() {
  const code = new URLSearchParams(window.location.search).get('code');
  if (code) { els.codeInput.value = code.toUpperCase(); fetchSession(code.toUpperCase()); }
})();
