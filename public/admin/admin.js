const app = document.getElementById('app');
let overview = [];

function api(path, opts) {
  return fetch('/api/admin' + path, { credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, ...opts })
    .then(async r => {
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(data.error || 'Erreur serveur');
      return data;
    });
}

function shell(inner) {
  if (window.HVApps) HVApps.mountNav({ label: 'Coulisses · contenu des jeux' });
  app.innerHTML = `
    <div class="logo small"><span class="hv-mark"><b>HV</b></span><span class="hv-word"><strong>HVLT</strong><small>Party · Coulisses</small></span></div>
    <div class="card admin-app">${inner}</div>`;
}
let adminTab = null;     // type de jeu affiché, ou 'ratings'
let adminSearch = '';

// ============================================================
// AUTH
// ============================================================
function boot() {
  api('/session').then(({ authenticated }) => authenticated ? loadDashboard() : renderLogin());
}

function renderLogin(error) {
  shell(`
    <p>Connecte-toi pour gérer le contenu des mini-jeux.</p>
    <input type="password" id="pwd" placeholder="Mot de passe admin">
    <button id="loginBtn" class="green">Se connecter</button>
    ${error ? `<p class="error-msg">${error}</p>` : ''}
  `);
  document.getElementById('loginBtn').onclick = () => {
    const password = document.getElementById('pwd').value;
    api('/login', { method: 'POST', body: JSON.stringify({ password }) })
      .then(loadDashboard)
      .catch(e => renderLogin(e.message));
  };
  document.getElementById('pwd').addEventListener('keydown', e => { if (e.key === 'Enter') document.getElementById('loginBtn').click(); });
}

function logout() {
  api('/logout', { method: 'POST' }).then(renderLogin);
}

// ============================================================
// DASHBOARD
// ============================================================
let ratings = [];
function loadDashboard() {
  Promise.all([api('/content'), api('/ratings/quizduel').catch(() => [])])
    .then(([data, r]) => { overview = data; ratings = r; renderDashboard(); });
}

// Avis des joueurs sur les questions de Quiz Duel (vote 👍/👎 activé au lancement par l'hôte).
function ratingsSection() {
  const title = '<h2>👍 / 👎 Avis des joueurs (Quiz Duel)</h2>';
  if (!ratings.length) return `<div class="admin-section">${title}
    <p class="hint">Aucun avis pour l'instant. Coche « Vote 👍 / 👎 sur chaque question » au lancement d'un Quiz Duel.</p></div>`;
  const rows = ratings.slice(0, 40).map(r => `<div class="pack-row">
      <div><span class="pr-name">${escapeAttr(r.question)}</span><div class="hint">${escapeAttr(r.pack)}</div></div>
      <div class="pr-actions"><span class="pill" title="Bonne question">👍 ${r.up}</span>
        <span class="pill" title="À revoir" style="${r.down > r.up ? 'background:var(--ko);color:#fff' : ''}">👎 ${r.down}</span>
        <button class="secondary" onclick="openEditor('quizduel','${escapeAttr(r.file)}')">✏️ Corriger</button></div></div>`).join('');
  const n = ratings.length;
  return `<div class="admin-section">${title}
    <p class="hint">Les questions les plus contestées en premier (${n} question${n > 1 ? 's' : ''} notée${n > 1 ? 's' : ''}). « Corriger » ouvre le paquet de la question.</p>${rows}</div>`;
}

const ITEM_WORD = { quiz: 'question', text: 'élément', pair: 'paire', taboo: 'carte', blancmanger: 'carte', bluff: 'mot', estimation: 'question', frise: 'événement', eclair: 'affirmation', citation: 'citation', english: 'phrase', revision: 'fiche', thermo: 'question', rebus: 'rébus' };

function renderDashboard() {
  if (!adminTab || (adminTab !== 'ratings' && !overview.some(s => s.gameType === adminTab))) adminTab = (overview.find(s => s.gameType === 'quizduel') || overview[0] || {}).gameType;
  const toDo = ratings.filter(r => r.down > r.up).length;
  const tabs = overview.map(s => `<button class="adm-tab ${adminTab === s.gameType ? 'on' : ''}" onclick="adminTab='${s.gameType}';renderDashboard()">
      ${s.label}<small>${s.packs.length} paquet${s.packs.length > 1 ? 's' : ''} · ${s.packs.reduce((n, p) => n + p.count, 0)} ${ITEM_WORD[s.itemType] || 'élément'}s</small></button>`).join('')
    + `<button class="adm-tab ${adminTab === 'ratings' ? 'on' : ''}" onclick="adminTab='ratings';renderDashboard()">👍 / 👎 Avis des joueurs<small>${ratings.length} question${ratings.length > 1 ? 's' : ''} notée${ratings.length > 1 ? 's' : ''}${toDo ? ` · <b style="color:var(--ko)">${toDo} à revoir</b>` : ''}</small></button>`;

  let body;
  if (adminTab === 'ratings') body = ratingsSection();
  else {
    const section = overview.find(s => s.gameType === adminTab);
    const word = ITEM_WORD[section.itemType] || 'élément';
    const q = adminSearch.trim().toLowerCase();
    const packs = section.packs.filter(p => !q || p.name.toLowerCase().includes(q) || (p.tags || []).some(t => t.includes(q)));
    body = `<div class="adm-head"><h2>${section.label}</h2>
        <div class="pack-tools"><input type="text" id="admSearch" placeholder="🔎 Chercher un paquet ou un tag…" value="${escapeAttr(adminSearch)}">
        <button class="green" onclick="createPack('${section.gameType}')">➕ Nouveau paquet</button></div></div>
      <div class="adm-grid">${packs.map(p => `
        <div class="adm-pack" onclick="openEditor('${section.gameType}','${p.file}')">
          <div class="ap-ico">${p.icon || (section.gameType === 'quizduel' ? '❓' : '🗂️')}</div>
          <div class="ap-name">${escapeAttr(p.name)}</div>
          <div class="hint" style="margin:2px 0 0">${p.count} ${word}${p.count > 1 ? 's' : ''}${p.count < 10 && section.gameType === 'quizduel' ? ' · <b style="color:var(--amber)">un peu court</b>' : ''}</div>
          ${p.tags && p.tags.length ? `<div class="ap-tags">${p.tags.map(t => `<span>${escapeAttr(t)}</span>`).join('')}</div>` : ''}
          <div class="ap-actions"><button class="secondary" onclick="event.stopPropagation();openEditor('${section.gameType}','${p.file}')">✏️ Éditer</button>
            <button class="del" title="Supprimer" onclick="event.stopPropagation();deletePack('${section.gameType}','${p.file}')">🗑️</button></div>
        </div>`).join('') || '<p class="hint">Aucun paquet ne correspond.</p>'}</div>`;
  }

  shell(`
    <div class="adm-top"><div><h1 style="margin:0;font-size:1.7rem">Contenu des jeux</h1>
      <p class="hint" style="margin:2px 0 0">Choisis un jeu, puis un paquet à modifier. Les changements sont pris en compte à la prochaine partie.</p></div>
      <button class="secondary" onclick="logout()">Se déconnecter</button></div>
    <div class="adm-layout"><nav class="adm-tabs">${tabs}</nav><div class="adm-body">${body}</div></div>
  `);
  const search = document.getElementById('admSearch');
  if (search) {
    search.oninput = () => { adminSearch = search.value; const pos = search.selectionStart; renderDashboard(); const s2 = document.getElementById('admSearch'); s2.focus(); s2.setSelectionRange(pos, pos); };
  }
}

function createPack(gameType) {
  const name = prompt('Nom du nouveau paquet :');
  if (!name) return;
  api('/content/' + gameType, { method: 'POST', body: JSON.stringify({ name }) })
    .then(res => openEditor(gameType, res.file))
    .catch(e => alert(e.message));
}

function deletePack(gameType, file) {
  if (!confirm('Supprimer ce paquet définitivement ?')) return;
  api(`/content/${gameType}/${file}`, { method: 'DELETE' }).then(loadDashboard).catch(e => alert(e.message));
}

// ============================================================
// ÉDITEUR (générique selon le type d'items)
// ============================================================
function openEditor(gameType, file) {
  const section = overview.find(s => s.gameType === gameType);
  if (gameType === 'blancmanger') {
    api(`/content/${gameType}/${file}`).then(({ name, tags, blackCards, whiteCards }) => renderBlancmangerEditor(file, name, tags || [], blackCards || [], whiteCards || []));
    return;
  }
  api(`/content/${gameType}/${file}`).then(({ name, tags, icon, items }) => renderEditor(gameType, file, section.itemType, name, tags || [], items, icon || ''));
}

function renderBlancmangerEditor(file, name, tags, blackCards, whiteCards) {
  shell(`
    <span class="back-link" onclick="loadDashboard()">⬅️ Retour</span>
    <label class="hint">Nom du paquet</label>
    <input type="text" id="packName" value="${escapeAttr(name)}">
    <label class="hint">Thèmes / tags (séparés par des virgules)</label>
    <input type="text" id="packTags" value="${escapeAttr(tags.join(', '))}">
    <h2 class="title-font" style="color:var(--yellow);margin-top:16px">Cartes noires (avec ______ pour le trou)</h2>
    <div id="blackWrap"></div>
    <button class="yellow" id="addBlackBtn">➕ Ajouter une carte noire</button>
    <h2 class="title-font" style="color:var(--yellow);margin-top:20px">Cartes blanches</h2>
    <div id="whiteWrap"></div>
    <button class="yellow" id="addWhiteBtn">➕ Ajouter une carte blanche</button>
    <div class="toolbar"><button class="green" id="saveBtn">💾 Enregistrer</button></div>
    <p class="hint" id="saveMsg"></p>
  `);
  const blackWrap = document.getElementById('blackWrap');
  const whiteWrap = document.getElementById('whiteWrap');

  function addRow(wrap, value) {
    const row = document.createElement('div');
    row.className = 'item-row';
    row.innerHTML = `<input type="text" value="${escapeAttr(value || '')}"><button class="del">✕</button>`;
    row.querySelector('.del').onclick = () => row.remove();
    wrap.appendChild(row);
  }

  blackCards.forEach(c => addRow(blackWrap, c));
  if (!blackCards.length) addRow(blackWrap, '');
  whiteCards.forEach(c => addRow(whiteWrap, c));
  if (!whiteCards.length) addRow(whiteWrap, '');
  document.getElementById('addBlackBtn').onclick = () => addRow(blackWrap, '');
  document.getElementById('addWhiteBtn').onclick = () => addRow(whiteWrap, '');

  document.getElementById('saveBtn').onclick = () => {
    const name2 = document.getElementById('packName').value.trim();
    const tags2 = document.getElementById('packTags').value.split(',').map(t => t.trim()).filter(Boolean);
    const blackCards2 = [...blackWrap.children].map(r => r.querySelector('input').value.trim()).filter(Boolean);
    const whiteCards2 = [...whiteWrap.children].map(r => r.querySelector('input').value.trim()).filter(Boolean);
    api(`/content/blancmanger/${file}`, { method: 'PUT', body: JSON.stringify({ name: name2, tags: tags2, blackCards: blackCards2, whiteCards: whiteCards2 }) })
      .then(() => { document.getElementById('saveMsg').textContent = '✅ Enregistré !'; loadDashboardSilently(); })
      .catch(e => { document.getElementById('saveMsg').textContent = '❌ ' + e.message; });
  };
}

function renderEditor(gameType, file, itemType, name, tags, items, icon) {
  const isQuiz = itemType === 'quiz';
  shell(`
    <div class="ed-bar">
      <span class="back-link" style="margin:0" onclick="loadDashboard()">← Tous les paquets</span>
      <span class="hint" id="edCount" style="margin:0"></span>
      <span style="flex:1"></span>
      <span class="hint" id="saveMsg" style="margin:0"></span>
      <button class="secondary" id="addItemBtn">➕ Ajouter</button>
      <button class="green" id="saveBtn">💾 Enregistrer</button>
    </div>
    <div class="ed-head">
      ${isQuiz ? `<label class="ed-ico"><span class="hint">Icône</span><input type="text" id="packIcon" maxlength="8" value="${escapeAttr(icon)}" placeholder="❓"></label>` : ''}
      <label style="flex:1"><span class="hint">Nom du paquet (affiché aux joueurs)</span><input type="text" id="packName" value="${escapeAttr(name)}"></label>
    </div>
    <label><span class="hint">Tags, séparés par des virgules (servent de filtres au lancement d'une soirée)</span>
      <input type="text" id="packTags" placeholder="ex: culture générale, sport, facile" value="${escapeAttr(tags.join(', '))}"></label>
    ${isQuiz ? '<input type="text" id="edSearch" placeholder="🔎 Chercher une question…" style="margin-top:14px">' : ''}
    <div id="itemsWrap"></div>
  `);

  const wrap = document.getElementById('itemsWrap');
  const updateCount = () => { const n = wrap.children.length; document.getElementById('edCount').textContent = `${n} ${ITEM_WORD[itemType] || 'élément'}${n > 1 ? 's' : ''}`; };
  new MutationObserver(updateCount).observe(wrap, { childList: true });
  const edSearch = document.getElementById('edSearch');
  if (edSearch) edSearch.oninput = () => {
    const q = edSearch.value.trim().toLowerCase();
    [...wrap.children].forEach(b => { b.style.display = !q || b.textContent.toLowerCase().includes(q) || [...b.querySelectorAll('input,textarea')].some(i => i.value.toLowerCase().includes(q)) ? '' : 'none'; });
  };

  function addTextRow(value) {
    const row = document.createElement('div');
    row.className = 'item-row';
    row.innerHTML = `<input type="text" value="${escapeAttr(value || '')}"><button class="del">✕</button>`;
    row.querySelector('.del').onclick = () => row.remove();
    wrap.appendChild(row);
  }

  function addPairRow(a, b) {
    const row = document.createElement('div');
    row.className = 'item-row';
    row.innerHTML = `<input type="text" placeholder="Mot civil" value="${escapeAttr(a || '')}">
                      <input type="text" placeholder="Mot imposteur" value="${escapeAttr(b || '')}">
                      <button class="del">✕</button>`;
    row.querySelector('.del').onclick = () => row.remove();
    wrap.appendChild(row);
  }

  // Time's Up : un mot à faire deviner + ses mots interdits (séparés par des virgules)
  function addTabooRow(card) {
    card = typeof card === 'string' ? { word: card, forbidden: [] } : (card || { word: '', forbidden: [] });
    const row = document.createElement('div');
    row.className = 'item-row';
    row.innerHTML = `<input type="text" class="tb-word" placeholder="Mot à deviner (ex: Climatisation)" value="${escapeAttr(card.word || '')}">
                      <input type="text" class="tb-forbidden" placeholder="Mots interdits, séparés par des virgules (ex: refroidir, ventiler)" value="${escapeAttr((card.forbidden || []).join(', '))}">
                      <button class="del">✕</button>`;
    row.querySelector('.del').onclick = () => row.remove();
    wrap.appendChild(row);
  }

  // Qui a dit ça ? (célébrités) : citation, auteur, faux auteurs séparés par des virgules, source.
  function addCitationRow(it) {
    it = it || {};
    const row = document.createElement('div');
    row.className = 'item-row';
    row.style.flexWrap = 'wrap';
    row.innerHTML = `<input type="text" class="cit-q" placeholder="Citation" value="${escapeAttr(it.q || '')}" style="flex:1 1 100%">
      <input type="text" class="cit-a" placeholder="Auteur (la bonne réponse)" value="${escapeAttr(it.author || '')}" style="flex:1">
      <input type="text" class="cit-o" placeholder="5 faux auteurs, séparés par des virgules" value="${escapeAttr((it.others || []).join(', '))}" style="flex:2">
      <input type="text" class="cit-s" placeholder="Source (œuvre, date…)" value="${escapeAttr(it.source || '')}" style="flex:1.5">
      <button class="del">✕</button>`;
    row.querySelector('.del').onclick = () => row.remove();
    wrap.appendChild(row);
  }

  // So British ! : une phrase en français, la bonne version anglaise, 3 pièges, une explication.
  function addEnglishRow(it) {
    it = it || {};
    const t = it.traps || [];
    const row = document.createElement('div');
    row.className = 'item-row';
    row.style.flexWrap = 'wrap';
    row.innerHTML = `<input type="text" class="en-f" placeholder="Phrase en français" value="${escapeAttr(it.fr || '')}" style="flex:2 1 300px">
      <input type="text" class="en-e" placeholder="✅ Bonne version anglaise" value="${escapeAttr(it.en || '')}" style="flex:2 1 300px">
      <select class="en-l" title="Difficulté">${[[1, '🟢 Facile'], [2, '🟡 Moyen'], [3, '🔴 Difficile']].map(([v, l]) => `<option value="${v}" ${Number(it.level || 2) === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
      ${[0, 1, 2].map(k => `<input type="text" class="en-t" placeholder="❌ Piège ${k + 1}" value="${escapeAttr(t[k] || '')}" style="flex:1 1 200px">`).join('')}
      <input type="text" class="en-n" placeholder="Explication affichée à la révélation (facultatif)" value="${escapeAttr(it.note || '')}" style="flex:1 1 100%">
      <button class="del">✕</button>`;
    row.querySelector('.del').onclick = () => row.remove();
    wrap.appendChild(row);
  }

  // Révisions Flash : une fiche (notion, idée clé, auteur, année, exemple, niveau).
  function addRevisionRow(it) {
    it = it || {};
    const row = document.createElement('div');
    row.className = 'item-row';
    row.style.flexWrap = 'wrap';
    row.innerHTML = `<input type="text" class="rv-c" placeholder="Notion (ex. La main invisible)" value="${escapeAttr(it.concept || '')}" style="flex:2 1 260px">
      <input type="text" class="rv-a" placeholder="Auteur (facultatif)" value="${escapeAttr(it.author || '')}" style="flex:1 1 180px">
      <input type="text" class="rv-y" placeholder="Année" value="${escapeAttr(it.year || '')}" style="flex:0 1 110px">
      <select class="rv-l" title="Difficulté">${[[1, '🟢 Facile'], [2, '🟡 Moyen'], [3, '🔴 Difficile']].map(([v, l]) => `<option value="${v}" ${Number(it.level || 2) === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
      <input type="text" class="rv-i" placeholder="Idée clé, en une ou deux phrases" value="${escapeAttr(it.idea || '')}" style="flex:1 1 100%">
      <input type="text" class="rv-e" placeholder="Exemple concret (facultatif)" value="${escapeAttr(it.example || '')}" style="flex:1 1 100%">
      <button class="del">✕</button>`;
    row.querySelector('.del').onclick = () => row.remove();
    wrap.appendChild(row);
  }

  // Rébus.
  function addRebusRow(it) {
    it = it || {};
    const row = document.createElement('div');
    row.className = 'item-row';
    row.style.flexWrap = 'wrap';
    row.innerHTML = `<input type="text" class="rb-e" placeholder="Emojis (ex. 🦁👑)" value="${escapeAttr(it.emoji || '')}" style="flex:1 1 140px">
      <input type="text" class="rb-a" placeholder="Réponse (ex. Le Roi lion)" value="${escapeAttr(it.answer || '')}" style="flex:2 1 240px">
      <select class="rb-l" title="Difficulté">${[[1, '🟢 Facile'], [2, '🟡 Moyen'], [3, '🔴 Difficile']].map(([v, l]) => `<option value="${v}" ${Number(it.level || 2) === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
      <input type="text" class="rb-alt" placeholder="Autres réponses acceptées, séparées par des virgules (facultatif)" value="${escapeAttr((it.alts || []).join(', '))}" style="flex:1 1 100%">
      <button class="del">✕</button>`;
    row.querySelector('.del').onclick = () => row.remove();
    wrap.appendChild(row);
  }

  // Question.
  function addThermoRow(it) {
    it = it || {};
    const row = document.createElement('div');
    row.className = 'item-row';
    row.style.flexWrap = 'wrap';
    row.innerHTML = `<input type="text" class="th-aq" placeholder="Question (ex. La pizza à l'ananas, c'est acceptable ?)" value="${escapeAttr(it.q || '')}" style="flex:1 1 100%">
      <input type="text" class="th-alo" placeholder="Libellé du 0 (ex. Crime culinaire)" value="${escapeAttr(it.low || '')}" style="flex:1 1 200px">
      <input type="text" class="th-ahi" placeholder="Libellé du 10 (ex. Chef-d'œuvre)" value="${escapeAttr(it.high || '')}" style="flex:1 1 200px">
      <button class="del">✕</button>`;
    row.querySelector('.del').onclick = () => row.remove();
    wrap.appendChild(row);
  }

  // Vrai ou Faux Éclair : une affirmation, vraie ou fausse, et une explication courte.
  function addEclairRow(it) {
    it = it || {};
    const row = document.createElement('div');
    row.className = 'item-row';
    row.innerHTML = `<input type="text" class="eca-q" placeholder="Affirmation" value="${escapeAttr(it.q || '')}" style="flex:4">
      <select class="eca-c"><option value="true" ${it.correct !== false ? 'selected' : ''}>Vrai</option><option value="false" ${it.correct === false ? 'selected' : ''}>Faux</option></select>
      <input type="text" class="eca-e" placeholder="Explication (facultatif)" value="${escapeAttr(it.explication || '')}" style="flex:3">
      <button class="del">✕</button>`;
    row.querySelector('.del').onclick = () => row.remove();
    wrap.appendChild(row);
  }

  // Frise Express : un événement et son année (négative avant J.-C.).
  function addFriseRow(it) {
    it = it || {};
    const row = document.createElement('div');
    row.className = 'item-row';
    row.innerHTML = `<input type="text" class="fr-l" placeholder="Événement (sans la date !)" value="${escapeAttr(it.label || '')}" style="flex:4">
      <input type="text" class="fr-y" inputmode="numeric" placeholder="Année (ex : 1789, -52)" value="${escapeAttr(it.year === undefined ? '' : String(it.year))}" style="flex:1">
      <button class="del">✕</button>`;
    row.querySelector('.del').onclick = () => row.remove();
    wrap.appendChild(row);
  }

  // À Vue de Nez : une question, sa réponse numérique, l'unité et une note affichée à la révélation.
  function addEstimationRow(it) {
    it = it || {};
    const row = document.createElement('div');
    row.className = 'item-row est-row';
    row.style.flexWrap = 'wrap';
    row.innerHTML = `<input type="text" class="es-q" placeholder="Question (ex : Combien de marches compte la tour Eiffel ?)" value="${escapeAttr(it.q || '')}" style="flex:3 1 360px">
      <input type="text" class="es-a" inputmode="decimal" placeholder="Réponse (nombre)" value="${escapeAttr(it.answer === undefined ? '' : String(it.answer))}" style="flex:1 1 120px">
      <input type="text" class="es-u" placeholder="Unité (km, ans…)" value="${escapeAttr(it.unit || '')}" style="flex:1 1 120px">
      <input type="text" class="es-n" placeholder="Note affichée à la révélation (facultatif)" value="${escapeAttr(it.note || '')}" style="flex:3 1 360px">
      <select class="es-l" title="Difficulté">${[[1, '🟢 Facile'], [2, '🟡 Moyen'], [3, '🔴 Difficile']].map(([v, l]) => `<option value="${v}" ${Number(it.level || 2) === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
      <button class="del">✕</button>`;
    row.querySelector('.del').onclick = () => row.remove();
    wrap.appendChild(row);
  }

  // Faux-Semblant : un mot rare, sa vraie définition et des fausses définitions crédibles.
  function addBluffRow(w) {
    w = Array.isArray(w) ? w : [];
    const row = document.createElement('div');
    row.className = 'item-row bluff-row';
    row.style.flexWrap = 'wrap';
    row.innerHTML = `<input type="text" class="bf-word" placeholder="Mot rare (ex : Callipyge)" value="${escapeAttr(w[0] || '')}" style="flex:1 1 180px">
      <input type="text" class="bf-real" placeholder="✅ Vraie définition" value="${escapeAttr(w[1] || '')}" style="flex:3 1 320px">
      ${[0, 1, 2].map(i => `<input type="text" class="bf-fake" placeholder="❌ Fausse définition ${i + 1}" value="${escapeAttr(w[2 + i] || '')}" style="flex:1 1 220px">`).join('')}
      <button class="del">✕</button>`;
    row.querySelector('.del').onclick = () => row.remove();
    wrap.appendChild(row);
  }

  // Quiz Duel : une question = un type (QCM par défaut, format historique) + ses champs propres.
  const QUIZ_TYPES = [
    ['qcm', 'QCM'], ['vrai_faux', 'Vrai / Faux'], ['texte_libre', 'Réponse à écrire'],
    ['curseur', 'Curseur'], ['puzzle', 'Remettre dans l\'ordre'], ['association', 'Associer les paires'],
  ];

  function addQuizBlock(q) {
    q = q || { q: '', choices: ['', '', '', ''], correct: 0 };
    const block = document.createElement('div');
    block.className = 'quiz-block';
    block.innerHTML = `
      <div class="qb-top"><b>Question</b>
        <select class="qb-type" style="width:auto;margin:0 8px">${QUIZ_TYPES.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select>
        <select class="qb-niveau" style="width:auto;margin:0 8px" title="Niveau de la question"><option value="">Normale</option><option value="difficile" ${q.niveau === 'difficile' ? 'selected' : ''}>🔥 Difficile</option></select>
        <button class="del">✕</button></div>
      ${ratingBadge(file, q.q)}
      <input type="text" class="qb-question" placeholder="Intitulé de la question" value="${escapeAttr(q.q || '')}">
      <div class="qb-fields"></div>
      <label><span class="hint">💡 Explication affichée à la correction (facultatif)</span>
        <textarea class="qb-explication" rows="2" placeholder="Le savais-tu ? Une ou deux phrases qui expliquent la réponse.">${escapeAttr(q.explication || '')}</textarea></label>`;
    block.querySelector('.del').onclick = () => block.remove();
    const typeSel = block.querySelector('.qb-type');
    const fields = block.querySelector('.qb-fields');
    typeSel.value = q.type || 'qcm';

    function choiceRow(text, checked) {
      const row = document.createElement('div');
      row.className = 'qb-choice';
      row.innerHTML = `<input type="checkbox" class="qb-correct" ${checked ? 'checked' : ''} title="Bonne réponse">
        <input type="text" class="qb-choice-input" placeholder="Choix" value="${escapeAttr(text || '')}"><button class="del">✕</button>`;
      row.querySelector('.del').onclick = () => row.remove();
      return row;
    }
    function pairRow(left, right) {
      const row = document.createElement('div');
      row.className = 'qb-choice';
      row.innerHTML = `<input type="text" class="qb-left" placeholder="Élément" value="${escapeAttr(left || '')}">
        <input type="text" class="qb-right" placeholder="Associé à" value="${escapeAttr(right || '')}"><button class="del">✕</button>`;
      row.querySelector('.del').onclick = () => row.remove();
      return row;
    }
    const num = (cls, label, val) => `<label class="hint" style="display:inline-block;margin-right:10px">${label}
      <input type="text" class="${cls}" style="width:80px;display:inline-block" value="${val === undefined || val === null ? '' : escapeAttr(val)}"></label>`;

    function draw(type, src) {
      fields.innerHTML = '';
      if (type === 'qcm') {
        const list = document.createElement('div');
        const correct = Array.isArray(src.correct) ? src.correct : [src.correct];
        const choices = Array.isArray(src.choices) && src.choices.length ? src.choices : ['', '', '', ''];
        choices.forEach((c, i) => list.appendChild(choiceRow(c, correct.includes(i))));
        const add = document.createElement('button');
        add.className = 'secondary'; add.textContent = '➕ Choix';
        add.onclick = () => { if (list.children.length < 6) list.appendChild(choiceRow('', false)); };
        fields.append(list, add);
        fields.insertAdjacentHTML('beforeend', '<p class="hint">Coche la ou les bonnes réponses (2 à 6 choix).</p>');
        block._collect = () => {
          const rows = [...list.children];
          const correctIdx = rows.map((r, i) => (r.querySelector('.qb-correct').checked ? i : -1)).filter(i => i >= 0);
          return { type: 'qcm', choices: rows.map(r => r.querySelector('.qb-choice-input').value.trim()), correct: correctIdx.length === 1 ? correctIdx[0] : correctIdx };
        };
      } else if (type === 'vrai_faux') {
        const rid = 'vf' + Math.random().toString(36).slice(2);
        fields.innerHTML = `<label class="hint"><input type="radio" name="${rid}" value="1" ${src.correct !== false ? 'checked' : ''}> Vrai</label>
          <label class="hint" style="margin-left:16px"><input type="radio" name="${rid}" value="0" ${src.correct === false ? 'checked' : ''}> Faux</label>`;
        block._collect = () => ({ type, correct: fields.querySelector('input:checked').value === '1' });
      } else if (type === 'texte_libre') {
        fields.innerHTML = `<textarea class="qb-answers" rows="3" placeholder="Une réponse acceptée par ligne">${escapeAttr((src.answers || []).join('\n'))}</textarea>
          <p class="hint">La casse, les accents et les espaces en trop ne comptent pas.</p>`;
        block._collect = () => ({ type, answers: fields.querySelector('.qb-answers').value.split('\n').map(a => a.trim()).filter(Boolean) });
      } else if (type === 'curseur') {
        fields.innerHTML = num('qb-min', 'Min', src.min ?? 0) + num('qb-max', 'Max', src.max ?? 100) + num('qb-correct-val', 'Bonne valeur', src.correct === undefined || typeof src.correct !== 'number' ? '' : src.correct)
          + num('qb-tol', 'Tolérance ±', src.tolerance ?? 0) + num('qb-step', 'Pas', src.step ?? 1) + num('qb-unit', 'Unité', src.unit || '')
          + '<p class="hint">Points complets dans la tolérance, puis dégressifs (crédit partiel).</p>';
        const val = (cls) => fields.querySelector('.' + cls).value.trim();
        block._collect = () => {
          const out = { type, min: Number(val('qb-min')), max: Number(val('qb-max')), correct: val('qb-correct-val') === '' ? NaN : Number(val('qb-correct-val')), tolerance: Number(val('qb-tol')) || 0, step: Number(val('qb-step')) || 1 };
          if (val('qb-unit')) out.unit = val('qb-unit');
          return out;
        };
      } else if (type === 'puzzle') {
        fields.innerHTML = `<textarea class="qb-items" rows="4" placeholder="Un élément par ligne, DANS LE BON ORDRE">${escapeAttr((src.items || []).join('\n'))}</textarea>
          <p class="hint">Les éléments seront mélangés pour les joueurs (2 à 8).</p>`;
        block._collect = () => ({ type, items: fields.querySelector('.qb-items').value.split('\n').map(a => a.trim()).filter(Boolean) });
      } else if (type === 'association') {
        const list = document.createElement('div');
        const pairs = Array.isArray(src.pairs) && src.pairs.length ? src.pairs : [{}, {}, {}];
        pairs.forEach(pr => list.appendChild(pairRow(pr.left, pr.right)));
        const add = document.createElement('button');
        add.className = 'secondary'; add.textContent = '➕ Paire';
        add.onclick = () => { if (list.children.length < 8) list.appendChild(pairRow('', '')); };
        fields.append(list, add);
        block._collect = () => ({ type, pairs: [...list.children].map(r => ({ left: r.querySelector('.qb-left').value.trim(), right: r.querySelector('.qb-right').value.trim() })).filter(p => p.left || p.right) });
      }
    }
    draw(typeSel.value, q);
    typeSel.onchange = () => draw(typeSel.value, {});
    wrap.appendChild(block);
  }

  if (itemType === 'text') {
    items.forEach(v => addTextRow(v));
    if (!items.length) addTextRow('');
    document.getElementById('addItemBtn').onclick = () => addTextRow('');
  } else if (itemType === 'pair') {
    items.forEach(p => addPairRow(p[0], p[1]));
    if (!items.length) addPairRow('', '');
    document.getElementById('addItemBtn').onclick = () => addPairRow('', '');
  } else if (itemType === 'citation') {
    items.forEach(it => addCitationRow(it));
    if (!items.length) addCitationRow();
    document.getElementById('addItemBtn').onclick = () => addCitationRow();
  } else if (itemType === 'english') {
    items.forEach(it => addEnglishRow(it));
    if (!items.length) addEnglishRow();
    document.getElementById('addItemBtn').onclick = () => addEnglishRow();
  } else if (itemType === 'revision') {
    items.forEach(it => addRevisionRow(it));
    if (!items.length) addRevisionRow();
    document.getElementById('addItemBtn').onclick = () => addRevisionRow();
  } else if (itemType === 'rebus') {
    items.forEach(it => addRebusRow(it));
    if (!items.length) addRebusRow();
    document.getElementById('addItemBtn').onclick = () => addRebusRow();
  } else if (itemType === 'thermo') {
    items.forEach(it => addThermoRow(it));
    if (!items.length) addThermoRow();
    document.getElementById('addItemBtn').onclick = () => addThermoRow();
  } else if (itemType === 'eclair') {
    items.forEach(it => addEclairRow(it));
    if (!items.length) addEclairRow();
    document.getElementById('addItemBtn').onclick = () => addEclairRow();
  } else if (itemType === 'frise') {
    items.forEach(it => addFriseRow(it));
    if (!items.length) addFriseRow();
    document.getElementById('addItemBtn').onclick = () => addFriseRow();
  } else if (itemType === 'estimation') {
    items.forEach(it => addEstimationRow(it));
    if (!items.length) addEstimationRow();
    document.getElementById('addItemBtn').onclick = () => addEstimationRow();
  } else if (itemType === 'bluff') {
    items.forEach(w => addBluffRow(w));
    if (!items.length) addBluffRow();
    document.getElementById('addItemBtn').onclick = () => addBluffRow();
  } else if (itemType === 'taboo') {
    items.forEach(c => addTabooRow(c));
    if (!items.length) addTabooRow();
    document.getElementById('addItemBtn').onclick = () => addTabooRow();
  } else if (itemType === 'quiz') {
    items.forEach(q => addQuizBlock(q));
    if (!items.length) addQuizBlock();
    document.getElementById('addItemBtn').onclick = () => {
      addQuizBlock();
      const last = wrap.lastElementChild;
      last.scrollIntoView({ behavior: 'smooth', block: 'center' });
      last.querySelector('.qb-question').focus();
    };
  }

  document.getElementById('saveBtn').onclick = () => {
    const name2 = document.getElementById('packName').value.trim();
    const tags2 = document.getElementById('packTags').value.split(',').map(t => t.trim()).filter(Boolean);
    let newItems = [];
    if (itemType === 'text') {
      newItems = [...wrap.children].map(r => r.querySelector('input').value.trim()).filter(Boolean);
    } else if (itemType === 'pair') {
      newItems = [...wrap.children].map(r => {
        const inputs = r.querySelectorAll('input[type=text]');
        return [inputs[0].value.trim(), inputs[1].value.trim()];
      }).filter(p => p[0] && p[1]);
    } else if (itemType === 'citation') {
      newItems = [...wrap.children].map(r => ({ q: r.querySelector('.cit-q').value.trim(), author: r.querySelector('.cit-a').value.trim(), others: r.querySelector('.cit-o').value.split(',').map(x => x.trim()).filter(Boolean), source: r.querySelector('.cit-s').value.trim() })).filter(it => it.q);
    } else if (itemType === 'english') {
      newItems = [...wrap.children].map(r => ({ fr: r.querySelector('.en-f').value.trim(), en: r.querySelector('.en-e').value.trim(), traps: [...r.querySelectorAll('.en-t')].map(x => x.value.trim()).filter(Boolean), note: r.querySelector('.en-n').value.trim(), level: Number(r.querySelector('.en-l').value) })).filter(it => it.fr);
    } else if (itemType === 'revision') {
      newItems = [...wrap.children].map(r => ({ concept: r.querySelector('.rv-c').value.trim(), idea: r.querySelector('.rv-i').value.trim(), author: r.querySelector('.rv-a').value.trim(), year: r.querySelector('.rv-y').value.trim(), example: r.querySelector('.rv-e').value.trim(), level: Number(r.querySelector('.rv-l').value) })).filter(it => it.concept || it.idea);
    } else if (itemType === 'rebus') {
      newItems = [...wrap.children].map(r => ({ emoji: r.querySelector('.rb-e').value.trim(), answer: r.querySelector('.rb-a').value.trim(), level: Number(r.querySelector('.rb-l').value), alts: r.querySelector('.rb-alt').value.split(',').map(x => x.trim()).filter(Boolean) })).filter(it => it.emoji || it.answer);
    } else if (itemType === 'thermo') {
      newItems = [...wrap.children].map(r => ({ q: r.querySelector('.th-aq').value.trim(), low: r.querySelector('.th-alo').value.trim(), high: r.querySelector('.th-ahi').value.trim() })).filter(it => it.q);
    } else if (itemType === 'eclair') {
      newItems = [...wrap.children].map(r => ({ q: r.querySelector('.eca-q').value.trim(), correct: r.querySelector('.eca-c').value === 'true', explication: r.querySelector('.eca-e').value.trim() })).filter(it => it.q);
    } else if (itemType === 'frise') {
      newItems = [...wrap.children].map(r => ({ label: r.querySelector('.fr-l').value.trim(), year: r.querySelector('.fr-y').value.trim() })).filter(it => it.label);
    } else if (itemType === 'estimation') {
      newItems = [...wrap.children].map(r => ({
        q: r.querySelector('.es-q').value.trim(), answer: r.querySelector('.es-a').value.trim(),
        unit: r.querySelector('.es-u').value.trim(), note: r.querySelector('.es-n').value.trim(),
        level: Number(r.querySelector('.es-l').value),
      })).filter(it => it.q);
    } else if (itemType === 'bluff') {
      newItems = [...wrap.children].map(r => [
        r.querySelector('.bf-word').value.trim(), r.querySelector('.bf-real').value.trim(),
        ...[...r.querySelectorAll('.bf-fake')].map(i => i.value.trim()).filter(Boolean),
      ]).filter(w => w[0] && w[1]);
    } else if (itemType === 'taboo') {
      newItems = [...wrap.children].map(r => ({
        word: r.querySelector('.tb-word').value.trim(),
        forbidden: r.querySelector('.tb-forbidden').value.split(',').map(f => f.trim()).filter(Boolean)
      })).filter(c => c.word);
    } else if (itemType === 'quiz') {
      // Blocs sans intitulé ignorés ; le serveur valide le reste et signale les erreurs.
      newItems = [...wrap.children]
        .map(block => ({ q: block.querySelector('.qb-question').value.trim(), ...block._collect(), explication: block.querySelector('.qb-explication').value.trim(), niveau: block.querySelector('.qb-niveau').value }))
        .filter(q => q.q);
    }

    const icon2 = (document.getElementById('packIcon') || {}).value || '';
    api(`/content/${gameType}/${file}`, { method: 'PUT', body: JSON.stringify({ name: name2, tags: tags2, icon: icon2, items: newItems }) })
      .then(() => { document.getElementById('saveMsg').textContent = '✅ Enregistré !'; loadDashboardSilently(); })
      .catch(e => { document.getElementById('saveMsg').textContent = '❌ ' + e.message; });
  };
}

function ratingBadge(file, question) {
  const r = ratings.find(x => x.file === file && x.question === question);
  if (!r) return '';
  const warn = r.down > r.up ? ' — <b style="color:var(--ko)">question à revoir</b>' : '';
  return `<div class="hint" style="margin:4px 0">Avis des joueurs : 👍 ${r.up} · 👎 ${r.down}${warn}</div>`;
}

function loadDashboardSilently() {
  api('/content').then(data => { overview = data; });
}

function escapeAttr(s) {
  return String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

boot();
