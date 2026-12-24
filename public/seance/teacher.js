// =====================================================================
// Auth guard
// =====================================================================
let ME = null;
// Échappement HTML : tout texte venant d'un élève (nom invité, commentaire) ou d'un import CSV
// passe par ici avant d'être injecté dans le DOM.
function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
async function checkAuth() {
  const res = await fetch('/api/seance/auth/me', { credentials: 'include' });
  const data = await res.json();
  if (!data.authenticated) { window.location.href = '/connexion?next=/seance'; return false; }
  ME = data;
  document.getElementById('me-label').textContent = `Connecté : ${data.username}`;
  if (data.mustChangePassword) {
    // Compte créé avec un mot de passe par défaut / provisoire : on envoie direct sur l'onglet Compte.
    setTimeout(() => {
      document.querySelector('.tab-btn[data-tab="compte"]')?.click();
      alert('Pour sécuriser ton compte, choisis un nouveau mot de passe (8 caractères minimum).');
    }, 300);
  }
  return true;
}
document.getElementById('btn-logout').addEventListener('click', async () => {
  await fetch('/api/seance/auth/logout', { method: 'POST', credentials: 'include' });
  window.location.href = '/connexion?next=/seance';
});

async function api(path, options = {}) {
  const res = await fetch(path, {
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });
  if (res.status === 401) { window.location.href = '/connexion?next=/seance'; throw new Error('auth'); }
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'error');
  const ct = res.headers.get('content-type') || '';
  return ct.includes('application/json') ? res.json() : res.text();
}

// =====================================================================
// Onglets
// =====================================================================
document.querySelectorAll('.tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
    document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById(`tab-${btn.dataset.tab}`).classList.add('active');
  });
});

// =====================================================================
// État global
// =====================================================================
let classes = [];
let tps = [];
let badgesCatalog = { categories: [], badges: [] };
let sessionsList = [];
let currentSession = null;
let currentRoster = null;
const socket = io('/seance');

function fmt(totalSeconds) {
  const s = Math.max(0, Math.floor(totalSeconds ?? 0));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`;
}
function fmtClock(ms) {
  return new Date(ms).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
}
function timeAgo(iso) {
  const diff = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (diff < 60) return "à l'instant";
  if (diff < 3600) return `il y a ${Math.floor(diff / 60)} min`;
  return `il y a ${Math.floor(diff / 3600)} h`;
}

// =====================================================================
// Chargement des données de référence
// =====================================================================
async function loadReferenceData() {
  [classes, tps, badgesCatalog, sessionsList] = await Promise.all([
    api('/api/seance/classes'), api('/api/seance/tps'), api('/api/seance/badges'), api('/api/seance/sessions'),
  ]);
  renderClassSelects();
  renderTpSelect();
  renderTpsTable();
  renderClassesTable();
  renderBadgesEditor();
  renderSessionSelect();
}

function renderClassSelects() {
  const opts = classes.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('');
  document.getElementById('ns-class').innerHTML = opts || '<option value="">Aucune classe</option>';
  document.getElementById('students-class-select').innerHTML = opts || '<option value="">Aucune classe</option>';
}
function renderTpSelect() {
  document.getElementById('ns-tp').innerHTML = tps.map((t) => `<option value="${t.id}">${esc(t.title)}</option>`).join('') || '<option value="">Aucun TP</option>';
}
function renderSessionSelect() {
  const sel = document.getElementById('session-select');
  const current = sel.value;
  sel.innerHTML = '<option value="">— Choisir une séance —</option>' + sessionsList.map((s) =>
    `<option value="${s.id}">${esc(s.title)} — ${esc(s.className || 'sans classe')} — ${s.code} (${({ idle: 'pas démarrée', running: 'en cours', paused: 'en pause', ended: 'terminée' })[s.status] || s.status})</option>`).join('');
  if (current) sel.value = current;
}

// =====================================================================
// Séance : sélection / création
// =====================================================================
document.getElementById('btn-new-session').addEventListener('click', () => {
  const form = document.getElementById('new-session-form');
  form.style.display = form.style.display === 'none' ? 'block' : 'none';
});

document.getElementById('btn-create-session').addEventListener('click', async () => {
  const tpId = document.getElementById('ns-tp').value || null;
  const classId = document.getElementById('ns-class').value || null;
  const mode = document.getElementById('ns-mode').value;
  const durationSeconds = Math.max(60, Math.round(Number(document.getElementById('ns-duration').value || 60) * 60));
  const session = await api('/api/seance/sessions', { method: 'POST', body: JSON.stringify({ tpId, classId, mode, durationSeconds }) });
  sessionsList = await api('/api/seance/sessions');
  renderSessionSelect();
  document.getElementById('session-select').value = session.id;
  document.getElementById('new-session-form').style.display = 'none';
  await selectSession(session.id);
});

document.getElementById('session-select').addEventListener('change', (e) => {
  if (e.target.value) selectSession(e.target.value);
  else { currentSession = null; document.getElementById('session-detail').style.display = 'none'; }
});

async function selectSession(id) {
  currentSession = await api(`/api/seance/sessions/${id}`);
  try { localStorage.setItem('seance-last-session', String(currentSession.id)); } catch (e) { /* ignore */ }
  document.getElementById('session-detail').style.display = 'block';
  socket.emit('teacher:watch', { sessionId: currentSession.id });
  renderSessionDetail();
}

function renderSessionDetail() {
  const s = currentSession;
  if (!s) return;
  document.getElementById('session-code').textContent = s.code;
  const link = `${window.location.origin}/seance/join?code=${s.code}`;
  document.getElementById('session-link').value = link;
  document.getElementById('session-qr').src = `/api/seance/sessions/${s.id}/qrcode.png`;
  document.getElementById('btn-open-display').href = `/seance/display?session=${s.id}`;

  document.getElementById('cfg-title').value = s.title;
  document.getElementById('cfg-instruction').value = s.instruction;
  document.getElementById('cfg-mode').value = s.mode;
  document.getElementById('cfg-duration').value = Math.round(s.durationSeconds / 60);
  document.querySelectorAll('#alert-thresholds input').forEach((cb) => {
    cb.checked = s.alertThresholds.includes(Number(cb.value));
  });

  document.getElementById('cfg-synthesis').checked = s.displaySynthesis;
  document.getElementById('cfg-anonymize').value = s.anonymizeMode;

  document.getElementById('btn-export').href = `/api/seance/sessions/${s.id}/export.csv`;

  renderLiveTimer(s);
  renderSessionBadges(s);
  renderMessage(s);
}

function renderLiveTimer(s) {
  const timeEl = document.getElementById('live-time');
  const elapsedEl = document.getElementById('live-elapsed');
  const endEl = document.getElementById('live-end');
  if (s.mode === 'countdown') {
    timeEl.textContent = fmt(s.remainingSeconds);
    endEl.textContent = (s.endAt ? `Fin prévue à ${fmtClock(s.endAt)}` : '') + (s.extraEndAt ? ` · tiers-temps jusqu'à ${fmtClock(s.extraEndAt)}` : '');
  } else {
    timeEl.textContent = fmt(s.elapsedSeconds);
    endEl.textContent = '';
  }
  elapsedEl.textContent = `écoulé : ${fmt(s.elapsedSeconds)} (${Math.floor(s.elapsedSeconds / 60)} min)`;
}

// ---- Config ----
document.getElementById('btn-apply-config').addEventListener('click', () => {
  if (!currentSession) return;
  const alertThresholds = Array.from(document.querySelectorAll('#alert-thresholds input:checked')).map((cb) => Number(cb.value));
  socket.emit('session:configure', {
    sessionId: currentSession.id,
    title: document.getElementById('cfg-title').value,
    instruction: document.getElementById('cfg-instruction').value,
    mode: document.getElementById('cfg-mode').value,
    durationSeconds: Math.max(60, Math.round(Number(document.getElementById('cfg-duration').value || 60) * 60)),
    alertThresholds,
  });
});

// ---- Timer ----
function minuteStepSeconds() {
  return Math.max(1, Number(document.getElementById('minute-step').value || 5)) * 60;
}
document.getElementById('btn-start').addEventListener('click', () => currentSession && socket.emit('timer:start', { sessionId: currentSession.id }));
document.getElementById('btn-pause').addEventListener('click', () => currentSession && socket.emit('timer:pause', { sessionId: currentSession.id }));
document.getElementById('btn-resume').addEventListener('click', () => currentSession && socket.emit('timer:resume', { sessionId: currentSession.id }));
document.getElementById('btn-add').addEventListener('click', () => currentSession && socket.emit('timer:add', { sessionId: currentSession.id, seconds: minuteStepSeconds() }));
document.getElementById('btn-remove').addEventListener('click', () => currentSession && socket.emit('timer:remove', { sessionId: currentSession.id, seconds: minuteStepSeconds() }));
document.getElementById('btn-reset').addEventListener('click', () => {
  if (currentSession && confirm('Réinitialiser le minuteur de cette séance ?')) socket.emit('timer:reset', { sessionId: currentSession.id });
});

// ---- Display settings ----
function applyDisplaySettings() {
  if (!currentSession) return;
  socket.emit('display:settings', {
    sessionId: currentSession.id,
    displaySynthesis: document.getElementById('cfg-synthesis').checked,
    anonymizeMode: document.getElementById('cfg-anonymize').value,
  });
}
document.getElementById('cfg-synthesis').addEventListener('change', applyDisplaySettings);
document.getElementById('cfg-anonymize').addEventListener('change', applyDisplaySettings);

// ---- Badges (contrôle de la séance) ----
function renderSessionBadges(s) {
  const container = document.getElementById('session-badges-grid');
  container.innerHTML = '';
  for (const cat of badgesCatalog.categories) {
    const items = badgesCatalog.badges.filter((b) => b.category === cat.id);
    if (!items.length) continue;
    const block = document.createElement('div');
    block.className = 'badge-category-block';
    block.innerHTML = `<h3>${esc(cat.label)}</h3>`;
    for (const b of items) {
      const currentVal = s.badges[b.id] ?? (b.kind === 'toggle' ? false : 'off');
      const row = document.createElement('div');
      row.className = 'badge-row';
      const controls = document.createElement('div');
      controls.className = 'controls-inline';
      if (b.kind === 'toggle') {
        const btn = document.createElement('button');
        btn.className = `opt-btn ${currentVal ? `sel ${b.color}` : ''}`;
        btn.textContent = currentVal ? 'Activé' : 'Désactivé';
        btn.addEventListener('click', () => socket.emit('badge:set', { sessionId: s.id, id: b.id, value: !currentVal }));
        controls.appendChild(btn);
      } else {
        const offBtn = document.createElement('button');
        offBtn.className = `opt-btn ${currentVal === 'off' ? 'sel' : ''}`;
        offBtn.textContent = 'Masqué';
        offBtn.addEventListener('click', () => socket.emit('badge:set', { sessionId: s.id, id: b.id, value: 'off' }));
        controls.appendChild(offBtn);
        for (const st of (b.states || [])) {
          const btn = document.createElement('button');
          btn.className = `opt-btn ${currentVal === st.value ? `sel ${st.color}` : ''}`;
          btn.textContent = st.label;
          btn.addEventListener('click', () => socket.emit('badge:set', { sessionId: s.id, id: b.id, value: st.value }));
          controls.appendChild(btn);
        }
      }
      row.innerHTML = `<span class="icon">${esc(b.icon)}</span><span class="label">${esc(b.label)}</span>`;
      row.appendChild(controls);
      block.appendChild(row);
    }
    container.appendChild(block);
  }
}

// ---- Roster / tableau de bord ----
function renderRoster(data) {
  currentRoster = data;
  const body = document.getElementById('roster-body');
  const empty = document.getElementById('roster-empty');
  body.innerHTML = '';
  if (!data.roster.length) { empty.style.display = 'block'; return; }
  empty.style.display = 'none';
  for (const r of data.roster) {
    const tr = document.createElement('tr');
    const statusPills = [];
    if (r.blocked) statusPills.push('<span class="pill red">Bloqué</span>');
    if (r.handRaised) statusPills.push('<span class="pill orange">Main levée</span>');
    if (r.finished) statusPills.push('<span class="pill green">Terminé</span>');
    if (!statusPills.length) statusPills.push('<span class="pill neutral">En cours</span>');
    tr.innerHTML = `
      <td class="roster-name">${r.online ? '🟢' : '⚪'} ${esc(r.displayName)}${r.comment ? `<div class="hint" style="color:var(--text-dim); font-size:0.78rem;">💬 ${esc(r.comment)}</div>` : ''}</td>
      <td><span class="progress-bar"><span style="width:${r.progressPct}%"></span></span> ${r.progressPct}%</td>
      <td>${r.tasksDone}/${r.tasksTotal}</td>
      <td>${statusPills.join(' ')}</td>
      <td><button class="btn small extra-btn ${r.extraPct ? 'on' : ''}" data-extra="${r.id}" data-pct="${r.extraPct}" title="Activer / retirer le tiers-temps">${r.extraPct ? `⅓ +${r.extraPct} %${extraEnd(r.extraPct)}` : '+ ⅓ temps'}</button></td>
      <td>${timeAgo(r.lastActivityAt)}</td>`;
    body.appendChild(tr);
  }
  body.querySelectorAll('[data-extra]').forEach((b) => b.addEventListener('click', () => {
    socket.emit('student:extra', { sessionId: currentSession.id, studentId: Number(b.dataset.extra), pct: Number(b.dataset.pct) ? 0 : 33 });
  }));
  renderHands(data);
}

// Fin individuelle d'un élève en tiers-temps (compte à rebours démarré seulement).
function extraEnd(pct) {
  const s = currentSession;
  if (!s || s.mode !== 'countdown' || s.status === 'idle') return '';
  const left = s.durationSeconds * (1 + pct / 100) - s.elapsedSeconds;
  return ` · fin ${fmtClock(Date.now() + Math.max(0, left) * 1000)}`;
}

// ---- File des mains levées : ordre d'arrivée et temps d'attente ----
function waitLabel(ms) {
  const s = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')}`;
}
function renderHands(data) {
  const queue = (data.roster || []).filter((r) => r.handRaised).sort((a, b) => (a.handRaisedAt || 0) - (b.handRaisedAt || 0));
  document.getElementById('hands-count').textContent = queue.length;
  document.getElementById('hands-empty').style.display = queue.length ? 'none' : 'block';
  document.getElementById('hands-queue').innerHTML = queue.map((r, i) => `<li class="${r.handSeenAt ? 'seen' : ''} ${r.blocked ? 'blocked' : ''}">
      <span class="hq-rank">${i + 1}</span>
      <span class="hq-name">${esc(r.displayName)}${r.blocked ? ' <span class="pill red">Bloqué</span>' : ''}${r.comment ? `<small>💬 ${esc(r.comment)}</small>` : ''}</span>
      <span class="hq-wait tabular" data-since="${r.handRaisedAt || Date.now()}">${waitLabel(r.handRaisedAt || Date.now())}</span>
      ${r.handSeenAt ? '<span class="pill blue">J\'arrive</span>' : `<button class="btn small" data-visit="${r.id}">👀 Je passe voir</button>`}
      <button class="btn small primary" data-resolve="${r.id}">✓ Résolu</button></li>`).join('');
  document.querySelectorAll('[data-visit]').forEach((b) => b.addEventListener('click', () => socket.emit('hand:visit', { sessionId: currentSession.id, studentId: Number(b.dataset.visit) })));
  document.querySelectorAll('[data-resolve]').forEach((b) => b.addEventListener('click', () => socket.emit('hand:resolve', { sessionId: currentSession.id, studentId: Number(b.dataset.resolve) })));
}
setInterval(() => document.querySelectorAll('.hq-wait').forEach((el) => { el.textContent = waitLabel(Number(el.dataset.since)); }), 1000);

// ---- Message à la classe ----
const QUICK_MESSAGES = ['Pensez à sauvegarder votre travail', 'Plus que 10 minutes', 'Rangez le matériel', 'Regardez le tableau'];
document.getElementById('msg-quick').innerHTML = QUICK_MESSAGES.map((m) => `<button class="btn small" type="button">${esc(m)}</button>`).join('');
document.querySelectorAll('#msg-quick button').forEach((b) => b.addEventListener('click', () => { document.getElementById('msg-text').value = b.textContent; sendMessage(); }));
function sendMessage() {
  if (!currentSession) return;
  socket.emit('message:send', { sessionId: currentSession.id, text: document.getElementById('msg-text').value });
}
document.getElementById('btn-msg-send').addEventListener('click', sendMessage);
document.getElementById('msg-text').addEventListener('keydown', (e) => { if (e.key === 'Enter') sendMessage(); });
document.getElementById('btn-msg-clear').addEventListener('click', () => {
  if (!currentSession) return;
  document.getElementById('msg-text').value = '';
  socket.emit('message:send', { sessionId: currentSession.id, text: '' });
});
function renderMessage(s) {
  document.getElementById('msg-current').textContent = s.message ? `Bandeau affiché depuis ${fmtClock(s.message.at)} : « ${s.message.text} »` : 'Aucun bandeau affiché.';
}

// ---- Actions séance ----
document.getElementById('btn-close-session').addEventListener('click', async () => {
  if (!currentSession) return;
  await api(`/api/seance/sessions/${currentSession.id}/close`, { method: 'POST' });
  sessionsList = await api('/api/seance/sessions');
  renderSessionSelect();
});
document.getElementById('btn-delete-session').addEventListener('click', async () => {
  if (!currentSession) return;
  if (!confirm('Supprimer définitivement cette séance et son suivi étudiant ?')) return;
  await api(`/api/seance/sessions/${currentSession.id}`, { method: 'DELETE' });
  currentSession = null;
  document.getElementById('session-detail').style.display = 'none';
  sessionsList = await api('/api/seance/sessions');
  renderSessionSelect();
});

// ---- Socket events ----
// Après une coupure réseau, Socket.IO reconnecte avec un nouveau socket : on se réabonne.
socket.on('connect', () => { if (currentSession) socket.emit('teacher:watch', { sessionId: currentSession.id }); });
socket.on('state:update', (s) => {
  if (!currentSession || s.id !== currentSession.id) return;
  currentSession = s;
  renderLiveTimer(s);
  renderSessionBadges(s);
  renderMessage(s);
});
socket.on('roster:update', (data) => {
  if (!currentSession) return;
  renderRoster(data);
});

setInterval(() => { if (currentSession) renderLiveTimer(currentSession); }, 1000);

// =====================================================================
// TP (bibliothèque)
// =====================================================================
let tpChecklistItems = [];

function renderTpsTable() {
  const body = document.getElementById('tps-body');
  body.innerHTML = tps.map((t) => `
    <tr>
      <td>${esc(t.title)}</td>
      <td>${t.checklist.length}</td>
      <td>${new Date(t.updated_at).toLocaleDateString('fr-FR')}</td>
      <td>
        <button class="btn small" onclick="editTp(${t.id})">Modifier</button>
        <button class="btn small danger" onclick="deleteTp(${t.id})">Supprimer</button>
      </td>
    </tr>`).join('');
}

function renderChecklistEditor() {
  const list = document.getElementById('tp-checklist-list');
  list.innerHTML = tpChecklistItems.map((item, i) => `
    <div class="row" style="margin-bottom:6px;">
      <input type="text" value="${esc(item.label)}" data-idx="${i}" class="checklist-item-input field" style="flex:1;" />
      <button class="btn small danger" type="button" onclick="removeChecklistItem(${i})">✕</button>
    </div>`).join('');
  list.querySelectorAll('.checklist-item-input').forEach((input) => {
    input.addEventListener('input', (e) => { tpChecklistItems[Number(e.target.dataset.idx)].label = e.target.value; });
  });
}
function removeChecklistItem(i) { tpChecklistItems.splice(i, 1); renderChecklistEditor(); }
document.getElementById('btn-add-checklist-item').addEventListener('click', () => {
  tpChecklistItems.push({ label: '' });
  renderChecklistEditor();
});

window.editTp = function (id) {
  const t = tps.find((x) => x.id === id);
  if (!t) return;
  document.getElementById('tp-id').value = t.id;
  document.getElementById('tp-title').value = t.title;
  document.getElementById('tp-instruction').value = t.instruction;
  tpChecklistItems = t.checklist.map((c) => ({ ...c }));
  renderChecklistEditor();
  document.getElementById('tp-form-title').textContent = `Modifier : ${t.title}`;
  window.scrollTo({ top: document.getElementById('tp-form-title').offsetTop - 20, behavior: 'smooth' });
};
window.deleteTp = async function (id) {
  if (!confirm('Supprimer ce TP ?')) return;
  await api(`/api/seance/tps/${id}`, { method: 'DELETE' });
  tps = await api('/api/seance/tps');
  renderTpsTable(); renderTpSelect();
};

document.getElementById('btn-clear-tp').addEventListener('click', () => {
  document.getElementById('tp-id').value = '';
  document.getElementById('tp-title').value = '';
  document.getElementById('tp-instruction').value = '';
  tpChecklistItems = [];
  renderChecklistEditor();
  document.getElementById('tp-form-title').textContent = 'Nouveau TP';
});

document.getElementById('btn-save-tp').addEventListener('click', async () => {
  const id = document.getElementById('tp-id').value;
  const title = document.getElementById('tp-title').value.trim();
  if (!title) return alert('Le titre est obligatoire.');
  const instruction = document.getElementById('tp-instruction').value;
  const checklist = tpChecklistItems.filter((c) => c.label.trim());
  if (id) await api(`/api/seance/tps/${id}`, { method: 'PUT', body: JSON.stringify({ title, instruction, checklist }) });
  else await api('/api/seance/tps', { method: 'POST', body: JSON.stringify({ title, instruction, checklist }) });
  tps = await api('/api/seance/tps');
  renderTpsTable(); renderTpSelect();
  document.getElementById('btn-clear-tp').click();
});

// =====================================================================
// Classes & étudiants
// =====================================================================
function renderClassesTable() {
  document.getElementById('classes-body').innerHTML = classes.map((c) => `
    <tr>
      <td>${esc(c.name)}</td>
      <td>${c.studentCount}</td>
      <td><button class="btn small danger" onclick="deleteClass(${c.id})">Supprimer</button></td>
    </tr>`).join('');
}
window.deleteClass = async function (id) {
  if (!confirm('Supprimer cette classe ? Les étudiants associés perdront leur classe.')) return;
  await api(`/api/seance/classes/${id}`, { method: 'DELETE' });
  classes = await api('/api/seance/classes');
  renderClassesTable(); renderClassSelects();
};

document.getElementById('btn-add-class').addEventListener('click', async () => {
  const name = document.getElementById('new-class-name').value.trim();
  if (!name) return;
  await api('/api/seance/classes', { method: 'POST', body: JSON.stringify({ name }) });
  document.getElementById('new-class-name').value = '';
  classes = await api('/api/seance/classes');
  renderClassesTable(); renderClassSelects();
});

async function loadStudents() {
  const classId = document.getElementById('students-class-select').value;
  if (!classId) { document.getElementById('students-body').innerHTML = ''; return; }
  const students = await api(`/api/seance/students?classId=${classId}`);
  document.getElementById('students-body').innerHTML = students.map((s) => `
    <tr>
      <td>${esc(s.first_name)}</td><td>${esc(s.last_name)}</td>
      <td><button class="btn small danger" onclick="deleteStudent(${s.id})">Supprimer</button></td>
    </tr>`).join('') || '<tr><td colspan="3" class="empty-hint">Aucun étudiant dans cette classe.</td></tr>';
}
window.deleteStudent = async function (id) {
  await api(`/api/seance/students/${id}`, { method: 'DELETE' });
  loadStudents();
};
document.getElementById('students-class-select').addEventListener('change', loadStudents);

document.getElementById('btn-add-student').addEventListener('click', async () => {
  const classId = document.getElementById('students-class-select').value;
  const firstName = document.getElementById('new-student-first').value.trim();
  const lastName = document.getElementById('new-student-last').value.trim();
  if (!classId) return alert('Choisis une classe.');
  if (!firstName || !lastName) return;
  await api('/api/seance/students', { method: 'POST', body: JSON.stringify({ firstName, lastName, classId }) });
  document.getElementById('new-student-first').value = '';
  document.getElementById('new-student-last').value = '';
  classes = await api('/api/seance/classes'); renderClassesTable();
  loadStudents();
});

document.getElementById('csv-file').addEventListener('change', (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => { document.getElementById('csv-text').value = reader.result; };
  reader.readAsText(file, 'utf-8');
});

document.getElementById('btn-import-csv').addEventListener('click', async () => {
  const classId = document.getElementById('students-class-select').value;
  const csvText = document.getElementById('csv-text').value;
  if (!classId) return alert('Choisis une classe.');
  if (!csvText.trim()) return alert('Aucun contenu CSV.');
  const result = await api('/api/seance/students/import', { method: 'POST', body: JSON.stringify({ classId, csvText }) });
  document.getElementById('import-result').textContent = `${result.imported} étudiant(s) importé(s).`;
  document.getElementById('csv-text').value = '';
  document.getElementById('csv-file').value = '';
  classes = await api('/api/seance/classes'); renderClassesTable();
  loadStudents();
});

// =====================================================================
// Badges (éditeur)
// =====================================================================
function renderBadgesEditor() {
  const container = document.getElementById('badges-editor');
  container.innerHTML = '';
  for (const cat of badgesCatalog.categories) {
    const items = badgesCatalog.badges.filter((b) => b.category === cat.id).sort((a, b) => a.sortOrder - b.sortOrder);
    const block = document.createElement('div');
    block.className = 'badge-category-block';
    block.innerHTML = `<h3>${esc(cat.label)}</h3>`;
    if (!items.length) block.innerHTML += `<div class="empty-hint">Aucun badge dans cette catégorie.</div>`;
    items.forEach((b, i) => {
      const row = document.createElement('div');
      row.className = 'badge-row';
      row.innerHTML = `
        <input class="icon-input" value="${esc(b.icon)}" data-badge-id="${b.id}" />
        <input class="label" value="${esc(b.label)}" data-badge-id="${b.id}" style="background:transparent;border:none;color:var(--text);font-weight:600;font-size:0.9rem;" />
        <div class="controls-inline">
          <button class="icon-btn" title="Monter" data-move="up" data-badge-id="${b.id}" data-cat="${cat.id}">▲</button>
          <button class="icon-btn" title="Descendre" data-move="down" data-badge-id="${b.id}" data-cat="${cat.id}">▼</button>
          <button class="icon-btn" title="Supprimer" data-delete="${b.id}">🗑️</button>
        </div>`;
      block.appendChild(row);
    });
    container.appendChild(block);
  }

  container.querySelectorAll('.icon-input').forEach((input) => {
    input.addEventListener('change', (e) => updateBadge(e.target.dataset.badgeId, { icon: e.target.value }));
  });
  container.querySelectorAll('.label').forEach((input) => {
    input.addEventListener('change', (e) => updateBadge(e.target.dataset.badgeId, { label: e.target.value }));
  });
  container.querySelectorAll('[data-delete]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!confirm('Supprimer ce badge ?')) return;
      await api(`/api/seance/badges/${btn.dataset.delete}`, { method: 'DELETE' });
      badgesCatalog = await api('/api/seance/badges');
      renderBadgesEditor();
      if (currentSession) renderSessionBadges(currentSession);
    });
  });
  container.querySelectorAll('[data-move]').forEach((btn) => {
    btn.addEventListener('click', () => moveBadge(btn.dataset.badgeId, btn.dataset.cat, btn.dataset.move));
  });
}

async function updateBadge(id, patch) {
  await api(`/api/seance/badges/${id}`, { method: 'PUT', body: JSON.stringify(patch) });
  badgesCatalog = await api('/api/seance/badges');
  if (currentSession) renderSessionBadges(currentSession);
}

async function moveBadge(id, categoryId, direction) {
  const items = badgesCatalog.badges.filter((b) => b.category === categoryId).sort((a, b) => a.sortOrder - b.sortOrder);
  const idx = items.findIndex((b) => b.id === id);
  const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
  if (swapIdx < 0 || swapIdx >= items.length) return;
  [items[idx].sortOrder, items[swapIdx].sortOrder] = [items[swapIdx].sortOrder, items[idx].sortOrder];
  await api('/api/seance/badges/reorder', {
    method: 'POST',
    body: JSON.stringify({ order: items.map((b) => ({ id: b.id, category: b.category, sortOrder: b.sortOrder })) }),
  });
  badgesCatalog = await api('/api/seance/badges');
  renderBadgesEditor();
}

document.getElementById('nb-kind').addEventListener('change', (e) => {
  document.getElementById('nb-color-field').style.display = e.target.value === 'toggle' ? 'flex' : 'none';
});

document.getElementById('btn-add-badge').addEventListener('click', async () => {
  const label = document.getElementById('nb-label').value.trim();
  const icon = document.getElementById('nb-icon').value.trim() || '🏷️';
  const category = document.getElementById('nb-category').value;
  const kind = document.getElementById('nb-kind').value;
  if (!label) return alert('Le libellé est obligatoire.');
  const payload = { label, icon, category, kind };
  if (kind === 'toggle') payload.color = document.getElementById('nb-color').value;
  else payload.states = [{ value: 'allowed', label: 'Autorisé', color: 'green' }, { value: 'forbidden', label: 'Interdit', color: 'red' }];
  await api('/api/seance/badges', { method: 'POST', body: JSON.stringify(payload) });
  document.getElementById('nb-label').value = '';
  badgesCatalog = await api('/api/seance/badges');
  renderBadgesEditor();
  if (currentSession) renderSessionBadges(currentSession);
});

// =====================================================================
// Compte
// =====================================================================
document.getElementById('btn-change-password').addEventListener('click', async () => {
  const oldPassword = document.getElementById('pwd-old').value;
  const newPassword = document.getElementById('pwd-new').value;
  const resultEl = document.getElementById('pwd-result');
  try {
    await api('/api/seance/auth/change-password', { method: 'POST', body: JSON.stringify({ oldPassword, newPassword }) });
    resultEl.textContent = 'Mot de passe mis à jour.';
    document.getElementById('pwd-old').value = ''; document.getElementById('pwd-new').value = '';
  } catch (e) {
    resultEl.textContent = 'Erreur : vérifie ton mot de passe actuel (min. 8 caractères pour le nouveau).';
  }
});

async function loadTeachers() {
  const teachers = await api('/api/seance/teachers');
  document.getElementById('teachers-body').innerHTML = teachers.map((t) => `
    <tr><td>${esc(t.username)}</td><td>${teachers.length > 1 ? `<button class="btn small danger" onclick="deleteTeacher(${t.id})">Supprimer</button>` : ''}</td></tr>
  `).join('');
}
window.deleteTeacher = async function (id) {
  if (!confirm('Supprimer ce compte enseignant ?')) return;
  await api(`/api/seance/teachers/${id}`, { method: 'DELETE' });
  loadTeachers();
};
document.getElementById('btn-add-teacher').addEventListener('click', async () => {
  const username = document.getElementById('new-teacher-username').value.trim();
  const password = document.getElementById('new-teacher-password').value;
  if (!username || !password) return;
  try {
    await api('/api/seance/teachers', { method: 'POST', body: JSON.stringify({ username, password }) });
    document.getElementById('new-teacher-username').value = '';
    document.getElementById('new-teacher-password').value = '';
    loadTeachers();
  } catch (e) {
    alert("Cet identifiant est déjà pris ou le mot de passe est trop court.");
  }
});

// =====================================================================
// Démarrage
// =====================================================================
(async function init() {
  if (!(await checkAuth())) return;
  await loadReferenceData();
  await loadTeachers();
  renderChecklistEditor();
  // Après un rechargement, on rouvre la dernière séance pilotée si elle est encore ouverte.
  let lastId = null;
  try { lastId = localStorage.getItem('seance-last-session'); } catch (e) { /* ignore */ }
  const last = lastId && sessionsList.find((x) => String(x.id) === lastId && x.status !== 'ended');
  if (last) {
    document.getElementById('session-select').value = last.id;
    await selectSession(last.id).catch(() => {});
  }
})();
