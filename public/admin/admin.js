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
  app.innerHTML = `
    <div class="logo title-font" style="font-size:2.6rem">PARTY CLASH — ADMIN</div>
    <div class="card admin-app">${inner}</div>`;
}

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
        <span class="pill" title="À revoir" style="${r.down > r.up ? 'background:#e63946;color:#fff' : ''}">👎 ${r.down}</span>
        <button class="secondary" onclick="openEditor('quizduel','${escapeAttr(r.file)}')">✏️ Corriger</button></div></div>`).join('');
  const n = ratings.length;
  return `<div class="admin-section">${title}
    <p class="hint">Les questions les plus contestées en premier (${n} question${n > 1 ? 's' : ''} notée${n > 1 ? 's' : ''}).</p>${rows}</div>`;
}

function renderDashboard() {
  const sections = overview.map(section => `
    <div class="admin-section">
      <h2>${section.label}</h2>
      ${section.packs.map(p => `
        <div class="pack-row">
          <div><span class="pr-name">${p.name}</span><span class="pr-count">(${p.count} élément${p.count > 1 ? 's' : ''})</span>${p.tags && p.tags.length ? `<div class="hint">${p.tags.join(', ')}</div>` : ''}</div>
          <div class="pr-actions">
            <button class="secondary" onclick="openEditor('${section.gameType}','${p.file}')">✏️ Éditer</button>
            <button class="del" onclick="deletePack('${section.gameType}','${p.file}')" style="background:#e63946;box-shadow:0 4px 0 #a12630">🗑️</button>
          </div>
        </div>`).join('') || '<p class="hint">Aucun paquet pour l\'instant.</p>'}
      <button class="yellow" onclick="createPack('${section.gameType}')">➕ Nouveau paquet</button>
    </div>`).join('');

  shell(`
    ${ratingsSection()}
    ${sections}
    <button class="secondary" onclick="logout()" style="margin-top:10px">Se déconnecter</button>
  `);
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
  api(`/content/${gameType}/${file}`).then(({ name, tags, items }) => renderEditor(gameType, file, section.itemType, name, tags || [], items));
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

function renderEditor(gameType, file, itemType, name, tags, items) {
  shell(`
    <span class="back-link" onclick="loadDashboard()">⬅️ Retour</span>
    <label class="hint">Nom du paquet</label>
    <input type="text" id="packName" value="${escapeAttr(name)}">
    <label class="hint">Thèmes / tags (séparés par des virgules — utilisés comme filtres côté hôte)</label>
    <input type="text" id="packTags" placeholder="ex: culture générale, sport, facile" value="${escapeAttr(tags.join(', '))}">
    <div id="itemsWrap"></div>
    <div class="toolbar">
      <button class="yellow" id="addItemBtn">➕ Ajouter</button>
      <button class="green" id="saveBtn">💾 Enregistrer</button>
    </div>
    <p class="hint" id="saveMsg"></p>
  `);

  const wrap = document.getElementById('itemsWrap');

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
        <button class="del">✕</button></div>
      ${ratingBadge(file, q.q)}
      <input type="text" class="qb-question" placeholder="Intitulé de la question" value="${escapeAttr(q.q || '')}">
      <div class="qb-fields"></div>`;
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
  } else if (itemType === 'taboo') {
    items.forEach(c => addTabooRow(c));
    if (!items.length) addTabooRow();
    document.getElementById('addItemBtn').onclick = () => addTabooRow();
  } else if (itemType === 'quiz') {
    items.forEach(q => addQuizBlock(q));
    if (!items.length) addQuizBlock();
    document.getElementById('addItemBtn').onclick = () => addQuizBlock();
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
    } else if (itemType === 'taboo') {
      newItems = [...wrap.children].map(r => ({
        word: r.querySelector('.tb-word').value.trim(),
        forbidden: r.querySelector('.tb-forbidden').value.split(',').map(f => f.trim()).filter(Boolean)
      })).filter(c => c.word);
    } else if (itemType === 'quiz') {
      // Blocs sans intitulé ignorés ; le serveur valide le reste et signale les erreurs.
      newItems = [...wrap.children]
        .map(block => ({ q: block.querySelector('.qb-question').value.trim(), ...block._collect() }))
        .filter(q => q.q);
    }

    api(`/content/${gameType}/${file}`, { method: 'PUT', body: JSON.stringify({ name: name2, tags: tags2, items: newItems }) })
      .then(() => { document.getElementById('saveMsg').textContent = '✅ Enregistré !'; loadDashboardSilently(); })
      .catch(e => { document.getElementById('saveMsg').textContent = '❌ ' + e.message; });
  };
}

function ratingBadge(file, question) {
  const r = ratings.find(x => x.file === file && x.question === question);
  if (!r) return '';
  const warn = r.down > r.up ? ' — <b style="color:#e63946">question à revoir</b>' : '';
  return `<div class="hint" style="margin:4px 0">Avis des joueurs : 👍 ${r.up} · 👎 ${r.down}${warn}</div>`;
}

function loadDashboardSilently() {
  api('/content').then(data => { overview = data; });
}

function escapeAttr(s) {
  return String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

boot();
