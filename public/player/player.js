const socket = io();
const app = document.getElementById('app');
let roomCode = null;
let myId = null;
let myName = null;

const SESSION_KEY = 'partyclash_player_session'; // {code, playerId, playerToken, name}
let myToken = null;

function playerAction(action, payload) {
  socket.emit('player:action', { code: roomCode, action, payload: payload || {} });
}

function saveSession() { localStorage.setItem(SESSION_KEY, JSON.stringify({ code: roomCode, playerId: myId, playerToken: myToken, name: myName })); }
function loadSession() { try { return JSON.parse(localStorage.getItem(SESSION_KEY) || 'null'); } catch { return null; } }
function clearSession() { localStorage.removeItem(SESSION_KEY); }

// ============================================================
// JOIN / LOBBY / RECONNEXION
// ============================================================

// Toute (re)connexion du socket — chargement initial, refresh de page, ou coupure
// réseau reconnectée automatiquement par Socket.IO — retente de se rattacher à la
// partie en cours avant de proposer l'écran de saisie du code.
socket.on('connect', () => attemptResume());
// Animations : l'hôte peut les couper pour tout le monde.
socket.on('room:prefs', (p) => { if (p) document.body.classList.toggle('no-anim', p.anim === false); });

function updateUrl(code, name) {
  const url = new URL(location.href);
  url.searchParams.set('code', code);
  url.searchParams.set('name', name);
  history.replaceState(null, '', url.toString());
}

function doJoin(code, name) {
  socket.emit('player:join', { code, name }, (res) => {
    if (res.error) return renderJoin(res.error, code, name);
    roomCode = res.code; myId = res.playerId; myToken = res.playerToken; myName = name;
    saveSession();
    updateUrl(res.code, name);
    renderWaiting('En attente que l\'hôte lance la partie…', '⏳');
  });
}

function attemptResume() {
  const params = new URLSearchParams(location.search);
  const prefillCode = (params.get('code') || '').toUpperCase();
  const prefillName = params.get('name') || '';
  const session = loadSession();

  // Code à 6 chiffres = quiz en classe (Quorio) ; 6 caractères avec lettres = séance de cours
  // (les soirées ont des codes à 4 lettres).
  if (/^\d{6}$/.test(prefillCode)) { location.href = `/quiz/jouer?pin=${prefillCode}`; return; }
  if (prefillCode.length === 6) { location.href = `/seance/join?code=${encodeURIComponent(prefillCode)}`; return; }

  // Un lien vers un AUTRE salon que celui de la session enregistrée l'emporte : sinon le
  // téléphone se reconnecterait à l'ancien salon (s'il existe encore) au lieu du nouveau.
  if (session && session.code && prefillCode && prefillCode !== session.code) clearSession();
  if (!loadSession()) {
    // Un lien de partage contenant déjà le code ET le pseudo permet de rejoindre directement.
    if (prefillCode && prefillName) { doJoin(prefillCode, prefillName); return; }
    renderJoin(null, prefillCode, prefillName);
    return;
  }
  renderWaiting('Reconnexion en cours…', '🔄');
  socket.emit('player:reconnect', session, (res) => {
    if (!res || res.error) { clearSession(); renderJoin(res && res.error, prefillCode || session.code, prefillName || session.name); return; }
    roomCode = session.code; myId = session.playerId; myToken = session.playerToken; myName = res.name;
    updateUrl(session.code, res.name);
    if (res.phase === 'LOBBY') renderWaiting('En attente que l\'hôte lance la partie…', '⏳');
    // Pour les autres phases, le serveur repousse automatiquement (resyncTo) l'écran
    // adéquat (game:activate / game:privateData / game:reveal / game:finished / party:end),
    // les handlers déjà branchés plus bas s'occupent de l'affichage.
  });
}

function escAttr(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function renderJoin(error, prefillCode, prefillName) {
  app.innerHTML = `
    <div class="logo"><span class="hv-mark"><b>HV</b></span><span class="hv-word"><strong>HVLT</strong><small>Party</small></span></div>
    <div class="card">
      <input type="text" id="code" placeholder="CODE DE LA PARTIE" maxlength="6" autocapitalize="characters" value="${escAttr(prefillCode)}">
      <input type="text" id="name" placeholder="Ton pseudo" maxlength="16" value="${escAttr(prefillName)}">
      <button id="joinBtn" class="green">Rejoindre 🎮</button>
      ${error ? `<p class="error-msg">${escAttr(error)}</p>` : ''}
      <p class="join-hint">Code à 6 caractères donné en cours (séance ou quiz) ? Saisis-le simplement ici.</p>
    </div>
    <a class="espace-link" href="/arcade">🧠 Quorio · Arcade de quiz</a>
    <a class="espace-link" href="#" id="allAppsLink">☰ Toutes les applis (séance, quiz en classe, épreuves…)</a>`;
  document.body.classList.remove('hv-ingame');
  if (window.HVApps) {
    HVApps.mountNav({ label: 'Manette' });
    document.getElementById('allAppsLink').onclick = (e) => { e.preventDefault(); HVApps.openMenu(); };
  }
  document.getElementById('joinBtn').onclick = () => {
    const code = document.getElementById('code').value.trim().toUpperCase();
    const name = document.getElementById('name').value.trim();
    if (/^\d{6}$/.test(code)) { location.href = `/quiz/jouer?pin=${code}${name ? `&pseudo=${encodeURIComponent(name)}` : ''}`; return; }
    if (code.length === 6) { location.href = `/seance/join?code=${encodeURIComponent(code)}`; return; }
    if (!code || !name) return renderJoin('Entre un code et un pseudo !', code, name);
    doJoin(code, name);
  };
  if (document.getElementById('name')) {
    document.getElementById('name').addEventListener('keydown', e => { if (e.key === 'Enter') document.getElementById('joinBtn').click(); });
  }
}

function renderWaiting(msg, emoji) {
  document.body.classList.add('hv-ingame');
  app.innerHTML = `
    <div class="logo small"><span class="hv-mark"><b>HV</b></span><span class="hv-word"><strong>HVLT</strong><small>Party</small></span></div>
    <div class="card">
      <p style="font-size:1.25rem">${msg}</p>
      <div style="font-size:2.5rem;margin-top:10px">${emoji || '👀'}</div>
    </div>`;
}

socket.on('game:finished', () => renderWaiting('Manche terminée ! Regarde l\'écran pour les scores…', '🏆'));
socket.on('party:end', ({ scores }) => {
  // On garde la session : si l'hôte relance une soirée avec le même code, on y reste.
  const me = scores.find(p => p.id === myId);
  const rank = me ? (me.rank || scores.indexOf(me) + 1) : 0;
  const tied = me && scores.filter(p => p.rank === me.rank).length > 1;
  app.innerHTML = `
    <div class="screen-title">Fin de soirée</div>
    <div class="card">
      <div style="font-size:3rem">${rank === 1 ? '🥇' : rank === 2 ? '🥈' : rank === 3 ? '🥉' : '🎉'}</div>
      <p style="font-size:1.3rem">Tu termines <b>${rank}${rank === 1 ? 'er' : 'ème'}${tied ? ' ex aequo' : ''}</b> avec <b>${me ? me.score : 0}</b> points !</p>
      <p class="hint">⏳ Reste là : si l'hôte relance une soirée, tu y seras automatiquement.</p>
      <button onclick="clearSession(); location.href = location.pathname" class="secondary">Quitter</button>
    </div>`;
});

socket.on('room:reset', () => {
  document.body.classList.remove('hv-ingame');
  renderWaiting('Nouvelle soirée ! En attente que l\'hôte lance la partie…', '🔁');
});

// ============================================================
// DISPATCH générique
// ============================================================
socket.on('game:activate', (data) => {
  document.body.classList.add('hv-ingame');
  ({ quiplash: pQuiplashActivate, undercover: pUndercoverActivate, quizduel: pQuizduelActivate,
     headsup: pHeadsupActivate, drawchain: pDrawchainActivate, dixit: pDixitActivate,
     timesup: pTimesupActivate, blancmanger: pBlancmangerActivate, cagnotte: pCagnotteActivate, bluff: pBluffActivate, pousselettres: pPousseActivate, frise: pFriseActivate, quiadit: pQuiaditActivate, sondage: pSondageActivate, eclair: pEclairActivate, english: pEnglishActivate, revision: pRevisionActivate, rebus: pRebusActivate, buzzer: pBuzzerActivate, verites: pVeritesActivate, thermo: pThermoActivate, pari: pPariActivate, anagram: pAnagramActivate, geo: pGeoActivate, motinterdit: pMotinterditActivate, intrus: pIntrusActivate, plusmoins: pPlusmoinsActivate, plaidoirie: pPlaidoirieActivate, estimation: pEstimationActivate, quatre: pQuatreActivate }[data.type] || (() => {}))(data);
  pLastActivate = data;
  pDecorate();
});
// Certains jeux redessinent l'écran à la réception des données privées : on remet bandeau et minuteur.
let pLastActivate = null;
function pDecorate() {
  const d = pLastActivate;
  if (!d) return;
  if (!app.querySelector('.hv-turn')) pTurnBanner(d);
  pTimerSync(d, false);
}
// 🎬 Présentation du jeu qui arrive (le même écran que la TV, en version compacte).
socket.on('game:intro', (d) => {
  document.body.classList.add('hv-ingame');
  pTimerHide();
  pLastActivate = null;
  const m = String(d.label || '').match(/^(\S+)\s+(.*)$/);
  const icon = m && !/[a-z0-9]/i.test(m[1]) ? m[1] : '🎲', name = m && !/[a-z0-9]/i.test(m[1]) ? m[2] : d.label;
  app.innerHTML = `${P_LOGO}<p class="hint" style="margin:0 0 4px">Jeu ${d.index} / ${d.total}</p>
    <div class="card hv-intro phone">
      <div class="hv-intro-icon">${icon}</div>
      <h2 class="hv-intro-title">${escAttr(name)}</h2>
      ${d.kind ? `<div class="hv-intro-chips"><span>${escAttr(d.kind)}</span></div>` : ''}
      <p class="hv-intro-desc">${escAttr(d.desc).replace(/ ([!?:;»])/g, '\u00a0$1')}</p>
      <div class="hv-intro-go"><span>Prépare-toi !</span><div class="timer-ring hv-intro-ring" data-hv-low="3" data-hv-deadline="${d.startsAt}" data-hv-format="n" data-hv-total="${d.seconds * 1000}"></div></div>
    </div>`;
  HVTime.kick();
});

// ⏱️ Minuteur + 🎯 « à qui de jouer » sur le téléphone, pour tous les jeux (en plus de la TV).
const P_DEADLINE_KEYS = ['deadline', 'roundEndsAt', 'turnDeadline', 'voteDeadline', 'answerDeadline'];
let pTimerDeadline = 0;
let pTimerHideT = null;
function pTimerEl() {
  let el = document.getElementById('hvPhoneTimer');
  if (!el) {
    el = document.createElement('div');
    el.id = 'hvPhoneTimer';
    el.className = 'hv-ptimer';
    document.body.appendChild(el);
  }
  return el;
}
function pTimerHide() { pTimerDeadline = 0; const el = document.getElementById('hvPhoneTimer'); if (el) el.classList.remove('on'); }
function pTimerSync(data, fromPrivate) {
  const dl = P_DEADLINE_KEYS.map(k => Number(data && data[k]) || 0).find(v => v > 0) || 0;
  if (!dl) { if (!fromPrivate) pTimerHide(); return; }
  // Le jeu affiche déjà sa propre barre ou son propre chrono : pas de doublon.
  if (app.querySelector('.ec-time, .timer-ring')) { pTimerHide(); return; }
  const left = dl - HVTime.now();
  if (left <= 0) { pTimerHide(); return; }
  const el = pTimerEl();
  if (dl !== pTimerDeadline) {
    const total = Number(data.answerMs) || (Number(data.duration) ? Number(data.duration) * 1000 : '');
    el.innerHTML = `<div class="hv-ptimer-bar"><i data-hv-bar="${dl}" data-hv-total="${total}"></i></div><span class="hv-ptimer-num" data-hv-deadline="${dl}" data-hv-format="n"></span>`;
    pTimerDeadline = dl;
    HVTime.kick();
  }
  // Le jeu affiche déjà les secondes restantes : on garde seulement la barre.
  el.classList.toggle('bar-only', !!app.querySelector('[data-cg-deadline]'));
  el.classList.add('on');
  clearTimeout(pTimerHideT);
  pTimerHideT = setTimeout(() => { if (pTimerDeadline === dl) pTimerHide(); }, left + 1500);
}
function pTurnBanner(data) {
  const who = HVUi.activeOf(data);
  if (!who) return;
  const mine = who.id === myId;
  const el = document.createElement('div');
  el.className = `hv-turn phone${mine ? ' me' : ''}`;
  el.innerHTML = mine ? '<span class="hv-turn-ico">🎯</span><span><b>C\'est à toi !</b></span>' : `<span class="hv-turn-ico">⏳</span><span>À <b>${escAttr(who.name)}</b> de jouer</span><small>${escAttr(who.verb)}</small>`;
  const logo = app.querySelector('.logo');
  if (logo) logo.after(el); else app.prepend(el);
  if (mine && navigator.vibrate && pTurnBanner.last !== JSON.stringify([data.type, data.phase, data.deadline])) { try { navigator.vibrate(120); } catch (e) { /* */ } }
  pTurnBanner.last = JSON.stringify([data.type, data.phase, data.deadline]);
}
socket.on('room:players', (list) => HVUi.setPlayers(list));
socket.on('game:reveal', () => pTimerHide());
socket.on('game:finished', () => { pTimerHide(); pLastActivate = null; });
socket.on('party:end', () => pTimerHide());
socket.on('room:reset', () => { pTimerHide(); pLastActivate = null; });

socket.on('game:privateData', (data) => {
  ({ quiplash: pQuiplashPrivate, undercover: pUndercoverPrivate, headsup: pHeadsupPrivate,
     drawchain: pDrawchainPrivate, dixit: pDixitPrivate, timesup: pTimesupPrivate,
     blancmanger: pBlancmangerPrivate, bluff: pBluffPrivate, pousselettres: pPoussePrivate, frise: pFrisePrivate, quiadit: pQuiaditPrivate, sondage: pSondagePrivate, eclair: pEclairPrivate, english: pEnglishPrivate, revision: pRevisionPrivate, rebus: pRebusPrivate, verites: pVeritesPrivate, thermo: pThermoPrivate, pari: pPariPrivate, anagram: pAnagramPrivate, geo: pGeoPrivate, motinterdit: pMotinterditPrivate, intrus: pIntrusPrivate, plusmoins: pPlusmoinsPrivate, plaidoirie: pPlaidoiriePrivate, estimation: pEstimationPrivate, quatre: pQuatrePrivate }[data.type] || (() => {}))(data);
  pDecorate();
  pTimerSync(data, true);
});
socket.on('game:update', (data) => {
  ({ rebus: pRebusUpdate, anagram: pAnagramUpdate, motinterdit: pMotinterditUpdate, headsup: pHeadsupUpdate, timesup: pTimesupUpdate }[data.type] || (() => {}))(data);
  if (pLastActivate && ['currentPlayerId', 'activeId', 'captainId', 'describerId', 'estimatorId', 'storytellerId'].some(k => data[k])) {
    pLastActivate = { ...pLastActivate, ...Object.fromEntries(Object.entries(data).filter(([k]) => /(Id|Name)$/.test(k))) };
    app.querySelectorAll('.hv-turn').forEach(el => el.remove());
  }
  pDecorate();
});
socket.on('game:reveal', (data) => {
  ({ quiplash: pQuiplashReveal, undercover: pUndercoverReveal, quizduel: pQuizduelReveal,
     dixit: pDixitReveal, blancmanger: pBlancmangerReveal, cagnotte: pCagnotteReveal, bluff: pBluffReveal, pousselettres: pPousseReveal, frise: pFriseReveal, quiadit: pQuiaditReveal, sondage: pSondageReveal, eclair: pEclairReveal, english: pEnglishReveal, revision: pRevisionReveal, rebus: pRebusReveal, buzzer: pBuzzerReveal, verites: pVeritesReveal, thermo: pThermoReveal, pari: pPariReveal, anagram: pAnagramReveal, geo: pGeoReveal, motinterdit: pMotinterditReveal, intrus: pIntrusReveal, plusmoins: pPlusmoinsReveal, plaidoirie: pPlaidoirieReveal, estimation: pEstimationReveal, quatre: pQuatreReveal }[data.type] || (() => {}))(data);
});

// ============================================================
// QUIPLASH — réponses en lot (à son rythme) puis vote synchrone (une question
// à la fois, en même temps que tout le monde, minuteur par question)
// ============================================================
let qpTimerInterval = null;
let qpItems = [];    // lot de réponses courant
let qpIndex = 0;
let qpVoted = false; // a-t-on déjà voté sur la question de vote en cours ?

function startQpTimer(deadline, onExpire) {
  clearInterval(qpTimerInterval);
  function tick() {
    const el = document.getElementById('qpPlayerTimer');
    const remaining = Math.max(0, Math.round((deadline - Date.now()) / 1000));
    if (el) {
      const m = Math.floor(remaining / 60), s = remaining % 60;
      el.textContent = `${m}:${String(s).padStart(2, '0')}`;
      el.classList.toggle('low', remaining <= 15);
    }
    if (remaining <= 0) { clearInterval(qpTimerInterval); if (onExpire) onExpire(); }
  }
  tick();
  qpTimerInterval = setInterval(tick, 1000);
}

function pQuiplashActivate(data) {
  if (data.phase === 'answering') {
    // Le lot personnel arrive juste après via game:privateData et prend le relais.
    renderWaiting('Prépare-toi à répondre à tes duels…', '✍️');
  } else if (data.phase === 'voting') {
    qpVoted = false;
    const iAmAuthor = data.authors.includes(myId);
    renderQpVoteQuestion(data, iAmAuthor);
  }
}

function pQuiplashPrivate(data) {
  if (data.kind === 'answerBatch') {
    qpItems = data.items;
    qpIndex = qpItems.findIndex(it => !it.answered);
    if (qpIndex === -1) { renderQpWaitingDone(data.deadline, 'réponses'); return; }
    renderQpAnswerStep(data.deadline);
  } else if (data.kind === 'votingState') {
    // Reconnexion en pleine phase de vote : on sait si on a déjà voté ou si on est auteur.
    qpVoted = data.alreadyVoted;
    if (data.isAuthor || data.alreadyVoted) {
      renderWaiting(data.isAuthor ? 'C\'est ta réponse, tu ne votes pas ici 👀' : 'Vote envoyé ! En attente…', '👀');
    }
  }
}

function pQuiplashReveal(data) {
  clearInterval(qpTimerInterval);
  const mine = data.results.find(r => r.id === myId);
  renderWaiting(mine ? `Ta réponse a eu ${mine.votes} vote(s) ! 🎉` : 'Résultats en cours…', '🎉');
}

function renderQpWaitingDone(deadline, label) {
  clearInterval(qpTimerInterval);
  app.innerHTML = `
    <div class="logo small"><span class="hv-mark"><b>HV</b></span><span class="hv-word"><strong>HVLT</strong><small>Party</small></span></div>
    <div class="card">
      <p style="font-size:1.25rem">✅ Tous tes ${label} sont envoyés !</p>
      <p class="hint">En attente des autres joueurs ou de la fin du chrono…</p>
      <div class="timer-ring" id="qpPlayerTimer">--:--</div>
    </div>`;
  if (deadline) startQpTimer(deadline);
}

function renderQpAnswerStep(deadline) {
  const total = qpItems.length;
  const item = qpItems[qpIndex];
  app.innerHTML = `
    <div class="logo small"><span class="hv-mark"><b>HV</b></span><span class="hv-word"><strong>HVLT</strong><small>Party</small></span></div>
    <div class="card">
      <p class="hint">Question ${qpIndex + 1} / ${total}</p>
      <div class="timer-ring" id="qpPlayerTimer">--:--</div>
      <div class="prompt-box">${item.prompt}</div>
      <textarea id="ans" placeholder="Ta réponse la plus drôle…" maxlength="120"></textarea>
      <button id="sendBtn" class="green">Envoyer ✍️</button>
    </div>`;
  startQpTimer(deadline, () => renderQpWaitingDone(deadline, 'réponses'));
  document.getElementById('sendBtn').onclick = () => {
    const text = document.getElementById('ans').value.trim();
    if (!text) return;
    playerAction('answer', { matchupIndex: item.matchupIndex, text });
    item.answered = true;
    const nextIndex = qpItems.findIndex((it, i) => i > qpIndex && !it.answered);
    if (nextIndex === -1) { renderQpWaitingDone(deadline, 'réponses'); return; }
    qpIndex = nextIndex;
    renderQpAnswerStep(deadline);
  };
}

function renderQpVoteQuestion(data, iAmAuthor) {
  app.innerHTML = `
    <div class="logo small"><span class="hv-mark"><b>HV</b></span><span class="hv-word"><strong>HVLT</strong><small>Party</small></span></div>
    <div class="card">
      <p class="hint">Question ${data.index + 1} / ${data.total}</p>
      <div class="timer-ring" id="qpPlayerTimer">--:--</div>
      <div class="prompt-box">${data.prompt}</div>
      ${iAmAuthor ? '<p class="hint">C\'est ta réponse, tu ne votes pas ici 👀</p>' : '<p class="hint">Quelle réponse est la plus drôle ?</p>'}
      <div id="opts"></div>
    </div>`;
  startQpTimer(data.deadline);
  if (iAmAuthor) return;
  const wrap = document.getElementById('opts');
  data.options.forEach(o => {
    const div = document.createElement('div');
    div.className = 'answer-card';
    div.style.margin = '12px auto'; div.style.maxWidth = '100%';
    div.textContent = o.text;
    div.onclick = () => {
      if (qpVoted) return;
      qpVoted = true;
      [...wrap.children].forEach(c => c.classList.add('disabled'));
      div.classList.add('chosen');
      playerAction('vote', { matchupIndex: data.index, choice: o.id });
      setTimeout(() => renderWaiting('Vote envoyé ! En attente des autres…', '👀'), 300);
    };
    wrap.appendChild(div);
  });
}


// ============================================================
// UNDERCOVER
// ============================================================
let ucMyRole = null;

function pUndercoverPrivate(data) {
  ucMyRole = data.role;
  const roleLabel = data.role === 'civilian' ? '🙂 Tu es un CIVIL' : data.role === 'undercover' ? '🕵️ Tu es UNDERCOVER (mot différent, fonds-toi dans la masse !)' : '🎭 Tu es MR. WHITE (tu n\'as aucun mot, bluffe !)';
  app.innerHTML = `
    <div class="logo small"><span class="hv-mark"><b>HV</b></span><span class="hv-word"><strong>HVLT</strong><small>Party</small></span></div>
    <div class="card">
      <p style="font-size:1.1rem">${roleLabel}</p>
      ${data.word ? `<div class="big-word">${data.word}</div>` : '<p class="hint">Écoute les autres pour deviner le mot…</p>'}
      <p class="hint">Ne le dis pas à voix haute ! Donne juste un indice quand c'est ton tour.</p>
    </div>`;
}

function pUndercoverActivate(data) {
  if (data.phase === 'voting') {
    app.innerHTML = `
      <div class="logo small"><span class="hv-mark"><b>HV</b></span><span class="hv-word"><strong>HVLT</strong><small>Party</small></span></div>
      <div class="card">
        <p style="font-size:1.2rem">🗳️ Qui penses-tu être l'imposteur ?</p>
        <div id="ucOpts"></div>
      </div>`;
    const wrap = document.getElementById('ucOpts');
    let voted = false;
    data.candidates.forEach(c => {
      if (c.id === myId) return;
      const div = document.createElement('div');
      div.className = 'answer-card';
      div.style.margin = '10px auto'; div.style.maxWidth = '100%';
      div.textContent = c.name;
      div.onclick = () => {
        if (voted) return;
        voted = true;
        [...wrap.children].forEach(el => el.classList.add('disabled'));
        div.classList.add('chosen');
        playerAction('vote', { target: c.id });
        setTimeout(() => renderWaiting('Vote envoyé ! En attente…', '👀'), 300);
      };
      wrap.appendChild(div);
    });
  } else if (data.phase === 'clues') {
    const isMe = data.currentPlayerId === myId;
    renderWaiting(isMe ? '🎤 C\'est ton tour ! Donne un indice à voix haute.' : `En attente… c'est au tour de ${data.turnOrder.find(p => p.id === data.currentPlayerId)?.name || '...'}`, isMe ? '🎤' : '🕵️');
  }
}

function pUndercoverReveal(data) {
  const stillIn = data.eliminatedId !== myId;
  renderWaiting(data.gameOver
    ? (data.winner === 'civilians' ? '🏆 Les civils ont gagné !' : '🕵️ Les imposteurs ont gagné !')
    : (stillIn ? 'Manche suivante, regarde l\'écran !' : 'Tu as été éliminé(e), continue de regarder le jeu !'), '👀');
}

// ============================================================
// LA CAGNOTTE — sur le téléphone : répondre à son tour, mettre à l'abri, voter
// ============================================================
const P_LOGO = '<div class="logo small"><span class="hv-mark"><b>HV</b></span><span class="hv-word"><strong>HVLT</strong><small>Party</small></span></div>';
let pcgTicker = null;
let pcgVotedRound = null;
let pcgLastKey = '';
function pcgTick() {
  clearInterval(pcgTicker);
  const tick = () => {
    const els = document.querySelectorAll('[data-cg-deadline]');
    if (!els.length) { clearInterval(pcgTicker); return; }
    els.forEach(el => {
      const left = Math.max(0, Math.ceil((Number(el.dataset.cgDeadline) - Date.now()) / 1000));
      el.textContent = `${left}s`;
      el.classList.toggle('low', left <= 5);
    });
  };
  tick();
  pcgTicker = setInterval(tick, 250);
}
function pcgChoices(data, mine) {
  const fb = data.feedback;
  return `<div class="qz-choices">${data.choices.map((c, i) => {
    let cls = '';
    if (fb) cls = i === fb.correct ? 'is-right' : i === fb.choice ? 'is-wrong' : 'is-dim';
    else if (!mine) cls = 'disabled';
    return `<div class="answer-card ${cls}" data-cg-choice="${i}"><span class="qz-letter">${'ABCD'[i] || i + 1}</span><span class="qz-txt">${escAttr(c)}</span></div>`;
  }).join('')}</div>`;
}
function pCagnotteActivate(data) {
  clearInterval(pcgTicker);
  const alive = (data.alive || data.finalists || []).some(p => p.id === myId);
  if (data.phase === 'chain' || data.phase === 'final') {
    const mine = data.activeId === myId && !data.feedback;
    const fb = data.feedback;
    const top = data.phase === 'chain'
      ? `<p class="hint">Chaîne : <b>${data.step ? data.ladder[data.step - 1] : 0}</b> · À l'abri : <b>${data.banked}</b> / ${data.max} 🪙 · <span data-cg-deadline="${data.roundEndsAt}"></span> de manche</p>`
      : `<p class="hint">⚔️ Duel final · ${data.finalists.map(f => `${escAttr(f.name)} ${f.score}`).join(' – ')}</p>`;
    const status = fb
      ? `<p class="cg-fb ${fb.ok ? 'ok' : 'ko'}">${fb.ok ? '✅' : '❌'} ${fb.id === myId ? 'Toi' : escAttr(fb.name)} : ${fb.ok ? 'bonne réponse !' : fb.timeout ? 'trop tard…' : 'raté…'}</p>`
      : data.bankedNow ? `<p class="cg-fb bank">🔐 ${data.bankedNow.id === myId ? 'Tu as' : escAttr(data.bankedNow.name) + ' a'} mis ${data.bankedNow.amount} 🪙 à l'abri</p>`
      : mine ? `<p class="cg-fb">🎯 À toi ! <span data-cg-deadline="${data.turnDeadline}"></span></p>`
      : `<p class="cg-fb">${alive ? '' : '👀 Tu regardes la partie · '}Au tour de <b>${escAttr(data.activeName)}</b></p>`;
    const canBank = mine && data.phase === 'chain' && data.step > 0;
    app.innerHTML = `${P_LOGO}
      <div class="card">
        ${top}
        ${status}
        ${canBank ? `<button class="yellow cg-bank-btn" id="cgBank">🔐 Mettre à l'abri ${data.ladder[data.step - 1]} 🪙</button>` : ''}
        <p style="font-size:1.1rem;font-weight:700">${escAttr(data.question)}</p>
        ${pcgChoices(data, mine)}
      </div>`;
    if (mine) {
      let sent = false;
      document.querySelectorAll('[data-cg-choice]').forEach(el => {
        el.onclick = () => {
          if (sent) return;
          sent = true;
          el.classList.add('chosen');
          document.querySelectorAll('[data-cg-choice]').forEach(o => o !== el && o.classList.add('disabled'));
          const b = document.getElementById('cgBank'); if (b) b.disabled = true;
          playerAction('answer', { choice: Number(el.dataset.cgChoice) });
        };
      });
      const b = document.getElementById('cgBank');
      if (b) b.onclick = () => { if (!sent) { b.disabled = true; playerAction('bank'); } };
    }
    // Même question réaffichée (correction, mise à l'abri) : pas de nouvelle animation d'entrée.
    const key = `${data.phase}|${data.round || ''}|${data.question}`;
    if (key === pcgLastKey) app.querySelectorAll('.card, .logo').forEach(el => { el.style.animation = 'none'; el.classList.add('hv-still'); });
    pcgLastKey = key;
    pcgTick();
  } else if (data.phase === 'roundEnd') {
    const me = (data.stats || []).find(s => s.id === myId);
    renderWaiting(me
      ? `Fin de la manche !<br><small>Toi : ✅ ${me.correct} · ❌ ${me.wrong} · 🔐 ${me.banked} 🪙</small><br><small>Prépare-toi à voter…</small>`
      : `Fin de la manche ! ${data.banked} 🪙 mis à l'abri.`, '⏱️');
  } else if (data.phase === 'vote') {
    const canVote = data.candidates.some(c => c.id === myId) && pcgVotedRound !== data.round;
    if (!canVote) { renderWaiting(data.candidates.some(c => c.id === myId) ? 'Vote envoyé ! En attente des autres…' : 'Les joueurs votent…', '🗳️'); return; }
    app.innerHTML = `${P_LOGO}
      <div class="card">
        <p style="font-size:1.2rem">🗳️ Qui doit quitter la partie ?</p>
        <p class="hint"><span data-cg-deadline="${data.deadline}"></span> pour voter</p>
        <div id="cgOpts"></div>
      </div>`;
    const wrap = document.getElementById('cgOpts');
    data.candidates.filter(c => c.id !== myId).forEach(c => {
      const st = (data.stats || []).find(s => s.id === c.id);
      const div = document.createElement('div');
      div.className = 'answer-card';
      div.style.margin = '10px auto'; div.style.maxWidth = '100%';
      div.innerHTML = `<b>${escAttr(c.name)}</b>${st ? `<small style="display:block;opacity:.75">✅ ${st.correct} · ❌ ${st.wrong} · 🔐 ${st.banked}</small>` : ''}`;
      div.onclick = () => {
        if (pcgVotedRound === data.round) return;
        pcgVotedRound = data.round;
        div.classList.add('chosen');
        playerAction('vote', { target: c.id });
        setTimeout(() => renderWaiting('Vote envoyé ! En attente des autres…', '🗳️'), 300);
      };
      wrap.appendChild(div);
    });
    pcgTick();
  } else if (data.phase === 'eliminated') {
    if (data.out.id === myId) renderWaiting('👋 Les autres t\'ont écarté(e)…<br><small>Reste là : tu peux suivre la fin de la partie.</small>', '😢');
    else if (alive) renderWaiting(data.finalNext ? `${escAttr(data.out.name)} quitte la partie.<br><b>Tu es en finale !</b> ⚔️` : `${escAttr(data.out.name)} quitte la partie. Tu restes en lice !`, data.finalNext ? '⚔️' : '💪');
    else renderWaiting(`${escAttr(data.out.name)} quitte la partie.`, '👀');
  }
}
function pCagnotteReveal(data) {
  if (data.phase !== 'end') return;
  clearInterval(pcgTicker);
  const win = data.winner && data.winner.id === myId;
  const potTxt = data.pot > 0 ? `la cagnotte : ${data.pot} 🪙` : 'le duel final';
  renderWaiting(win ? `🏆 Tu remportes ${potTxt} !` : data.winner ? `${escAttr(data.winner.name)} remporte ${potTxt}.` : 'Partie terminée !', win ? '🏆' : '👏');
}

// ============================================================
// FAUX-SEMBLANT — sur le téléphone : écrire une fausse définition, puis voter
// ============================================================
let pbfData = null;  // dernier écran public (write / vote / reveal)
let pbfOwn = null;   // état personnel : { round, myText, ownOption, votedOption, knewIt }
let pbfTicker = null;
let pbfLastKey = '';
function pbfTick() {
  clearInterval(pbfTicker);
  const tick = () => {
    const els = document.querySelectorAll('[data-bf-deadline]');
    if (!els.length) { clearInterval(pbfTicker); return; }
    els.forEach(el => { el.textContent = `${Math.max(0, Math.ceil((Number(el.dataset.bfDeadline) - Date.now()) / 1000))}s`; });
  };
  tick();
  pbfTicker = setInterval(tick, 500);
}
function pBluffRender() {
  const data = pbfData;
  if (!data) return;
  const own = pbfOwn && pbfOwn.round === data.round ? pbfOwn : {};
  const head = `${P_LOGO}<p class="hint" style="margin:0 0 4px">🎭 Mot ${data.round} / ${data.totalRounds}</p>`;
  if (data.phase === 'write') {
    if (own.myText) {
      app.innerHTML = `${head}<div class="card"><p class="bf-word sm">${escAttr(data.word)}</p>
        <p>✅ Définition envoyée :</p><p class="bf-mine">« ${escAttr(own.myText)} »</p>
        <p class="hint">En attente des autres… <span data-bf-deadline="${data.deadline}"></span></p></div>`;
    } else {
      app.innerHTML = `${head}<div class="card"><p class="bf-word sm">${escAttr(data.word)}</p>
        <p style="font-weight:700">Invente une fausse définition crédible</p>
        <textarea id="bfText" maxlength="${data.maxLen || 140}" placeholder="ex : Petit instrument de musique à cordes…"></textarea>
        <button class="yellow" id="bfSend" style="margin-top:10px">Envoyer</button>
        <p class="hint">Plus elle a l'air vraie, plus tu piégeras de monde ! <span data-bf-deadline="${data.deadline}"></span></p></div>`;
      const send = () => {
        const t = document.getElementById('bfText').value.trim();
        if (t.length < 3) return;
        document.getElementById('bfSend').disabled = true;
        pbfOwn = { ...(pbfOwn && pbfOwn.round === data.round ? pbfOwn : {}), round: data.round, myText: t };
        playerAction('define', { text: t });
        pBluffRender();
      };
      document.getElementById('bfSend').onclick = send;
    }
  } else if (data.phase === 'vote') {
    if (own.knewIt) {
      app.innerHTML = `${head}<div class="card"><p>🤓 Tu as écrit la vraie définition !</p><p class="hint">Les autres cherchent… <span data-bf-deadline="${data.deadline}"></span></p></div>`;
    } else if (own.votedOption) {
      const o = data.options.find(x => x.id === own.votedOption);
      app.innerHTML = `${head}<div class="card"><p>🗳️ Vote envoyé :</p><p class="bf-mine">« ${escAttr(o ? o.text : '')} »</p><p class="hint">Résultat dans un instant… <span data-bf-deadline="${data.deadline}"></span></p></div>`;
    } else {
      app.innerHTML = `${head}<div class="card"><p class="bf-word sm">${escAttr(data.word)}</p>
        <p style="font-weight:700">Laquelle est la vraie définition ?</p>
        <div id="bfOpts"></div><p class="hint"><span data-bf-deadline="${data.deadline}"></span></p></div>`;
      const wrap = document.getElementById('bfOpts');
      data.options.forEach((o, i) => {
        const mine = o.id === own.ownOption;
        const div = document.createElement('div');
        div.className = `answer-card bf-opt${mine ? ' disabled' : ''}`;
        div.innerHTML = `<span class="qz-letter">${String.fromCharCode(65 + i)}</span><span class="qz-txt">${escAttr(o.text)}${mine ? ' <small>(la tienne)</small>' : ''}</span>`;
        if (!mine) div.onclick = () => {
          pbfOwn = { ...(pbfOwn && pbfOwn.round === data.round ? pbfOwn : {}), round: data.round, votedOption: o.id };
          playerAction('vote', { option: o.id });
          pBluffRender();
        };
        wrap.appendChild(div);
      });
    }
  } else if (data.phase === 'reveal') {
    const me = (data.gains || []).find(g => g.id === myId);
    const mineOpt = data.options.find(o => o.id === own.ownOption);
    const picked = data.options.find(o => o.id === own.votedOption);
    app.innerHTML = `${head}<div class="card"><p class="bf-word sm">${escAttr(data.word)}</p>
      <p class="bf-truth sm">✅ ${escAttr(data.definition)}</p>
      ${picked ? `<p>${picked.real ? '🎉 Bien joué, tu as trouvé la vraie !' : picked.house ? '🎲 Raté : c\'était une fausse définition du jeu.' : `😅 Piégé par ${escAttr(picked.authors.join(', '))} !`}</p>` : ''}
      ${mineOpt ? `<p>🎭 Ta définition a piégé <b>${mineOpt.voters.length}</b> joueur${mineOpt.voters.length > 1 ? 's' : ''}.</p>` : ''}
      <p style="font-size:1.4rem;font-weight:800">${me && me.points ? `+${me.points} pts` : '0 pt sur ce mot'}</p></div>`;
  }
  const key = `${data.phase}|${data.round}`;
  if (key === pbfLastKey) app.querySelectorAll('.card, .logo').forEach(el => { el.style.animation = 'none'; el.classList.add('hv-still'); });
  pbfLastKey = key;
  pbfTick();
}
function pBluffActivate(data) {
  // Pendant l'écriture, ne pas effacer un texte en cours de saisie si l'écran est déjà affiché.
  const typing = data.phase === 'write' && pbfData && pbfData.phase === 'write' && pbfData.round === data.round && document.getElementById('bfText');
  pbfData = data;
  if (!typing) pBluffRender();
}
function pBluffPrivate(data) {
  const typing = document.getElementById('bfText') && document.getElementById('bfText').value.trim() && !data.myText;
  pbfOwn = data;
  if (pbfData && pbfData.round === data.round && !typing) pBluffRender();
}
function pBluffReveal(data) {
  if (data.phase !== 'end') return;
  clearInterval(pbfTicker);
  const idx = data.ranking.findIndex(r => r.id === myId);
  const r = data.ranking[idx];
  renderWaiting(r ? `Faux-Semblant terminé !<br><small>${idx + 1}e · 🔎 ${r.found} trouvée(s) · 🎭 ${r.fooled} piégé(s) · ${r.points} pts</small>` : 'Faux-Semblant terminé !', idx === 0 ? '🏆' : '🎭');
}

// ============================================================
// POUSSE-LETTRES — sur le téléphone : le capitaine écrit, l'adversaire peut contester
// ============================================================
let pplData = null;
let pplError = null;
let pplSent = '';
let pplVoted = '';
let pplTicker = null;
let pplLastKey = '';
function pplTick() {
  clearInterval(pplTicker);
  const tick = () => {
    const els = document.querySelectorAll('[data-pl-deadline]');
    if (!els.length) { clearInterval(pplTicker); return; }
    els.forEach(el => { el.textContent = `${Math.max(0, Math.ceil((Number(el.dataset.plDeadline) - Date.now()) / 1000))}s`; });
  };
  tick();
  pplTicker = setInterval(tick, 500);
}
function pPousseRender() {
  const d = pplData;
  if (!d) return;
  const myTeam = d.teams.findIndex(t => t.players.some(p => p.id === myId));
  const mine = myTeam === d.team;
  const T = d.teams;
  const score = `<div class="pl-mscore">${[0, 1].map(i => `<span class="t${i} ${i === myTeam ? 'me' : ''}">${T[i].icon} ${T[i].outs}/${d.target}</span>`).join('')}</div>`;
  const head = `${P_LOGO}<p class="hint" style="margin:0 0 4px">🔤 Tour ${d.turn} · tu es ${myTeam >= 0 ? `${T[myTeam].icon} ${escAttr(T[myTeam].name)}` : 'spectateur'}</p>${score}`;
  const key = `${d.phase}|${d.turn}`;
  if (d.phase === 'turn') {
    const cat = `<p class="pl-mcat">${escAttr(d.category)}</p>`;
    if (d.captainId === myId) {
      const sent = pplSent === key;
      app.innerHTML = `${head}<div class="card">${cat}
        <p style="font-weight:700">C'est toi qui écris le mot de l'équipe !</p>
        <input type="text" id="plWord" maxlength="30" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="Un seul mot" ${sent ? 'disabled' : ''}>
        ${pplError && pplError.turn === d.turn ? `<p class="pl-err">${escAttr(pplError.error)}</p>` : ''}
        <div class="toolbar" style="justify-content:center;margin-top:10px">
          <button class="yellow" id="plSend" ${sent ? 'disabled' : ''}>Valider</button>
          <button class="secondary" id="plPass">Passer</button></div>
        <p class="hint">Mettez-vous d'accord à voix haute avant de valider. <span data-pl-deadline="${d.deadline}"></span></p></div>`;
      const input = document.getElementById('plWord');
      const send = () => {
        const w = input.value.trim();
        if (!w) return;
        pplError = null; pplSent = key;
        document.getElementById('plSend').disabled = true;
        playerAction('word', { word: w });
        // Si le serveur refuse le mot (déjà joué…), il renvoie une erreur et on réactive.
        setTimeout(() => { if (pplSent === key && pplData && pplData.phase === 'turn' && pplData.turn === d.turn) { pplSent = ''; pPousseRender(); } }, 1500);
      };
      document.getElementById('plSend').onclick = send;
      input.onkeydown = (e) => { if (e.key === 'Enter') send(); };
      document.getElementById('plPass').onclick = () => playerAction('pass');
      if (!sent) input.focus();
    } else if (mine) {
      app.innerHTML = `${head}<div class="card">${cat}<p>✍️ <b>${escAttr(d.captainName)}</b> écrit le mot de ton équipe.</p><p class="hint">Aide-le à voix haute ! <span data-pl-deadline="${d.deadline}"></span></p></div>`;
    } else {
      app.innerHTML = `${head}<div class="card">${cat}<p>👀 L'équipe adverse cherche un mot…</p><p class="hint">Prépare-toi à contester si besoin. <span data-pl-deadline="${d.deadline}"></span></p></div>`;
    }
  } else if (d.phase === 'check') {
    const canContest = myTeam >= 0 && !mine;
    app.innerHTML = `${head}<div class="card"><p class="hint">${escAttr(d.category)}</p><p class="pl-mword">${escAttr(d.word)}</p>
      ${canContest ? `<p>Mal orthographié ou hors catégorie ?</p><button class="secondary pl-contest" id="plContest">❌ Contester</button>` : '<p>Les lettres avancent…</p>'}
      <p class="hint"><span data-pl-deadline="${d.deadline}"></span></p></div>`;
    if (canContest) document.getElementById('plContest').onclick = () => playerAction('contest');
  } else if (d.phase === 'vote') {
    if (pplVoted === key) {
      app.innerHTML = `${head}<div class="card"><p class="pl-mword">${escAttr(d.word)}</p><p>🗳️ Vote envoyé.</p><p class="hint">Résultat dans un instant… <span data-pl-deadline="${d.deadline}"></span></p></div>`;
    } else {
      app.innerHTML = `${head}<div class="card"><p class="hint">${escAttr(d.category)}</p><p class="pl-mword">${escAttr(d.word)}</p>
        <p>⚖️ ${escAttr(d.contesterName)} conteste. Ce mot est-il bien écrit et dans la catégorie ?</p>
        <div class="toolbar" style="justify-content:center"><button class="green" id="plYes">✅ Valide</button><button class="secondary" id="plNo">❌ Refusé</button></div>
        <p class="hint">Soyez de bonne foi ! <span data-pl-deadline="${d.deadline}"></span></p></div>`;
      const v = (ok) => { pplVoted = key; playerAction('vote', { ok }); pPousseRender(); };
      document.getElementById('plYes').onclick = () => v(true);
      document.getElementById('plNo').onclick = () => v(false);
    }
  } else if (d.phase === 'verdict') {
    app.innerHTML = `${head}<div class="card"><p class="pl-mword">${escAttr(d.word)}</p><p>${d.refused ? '❌ Mot refusé : les lettres reviennent.' : `✅ Mot validé : ${escAttr(T[d.team].name)} rejoue !`}</p></div>`;
  } else if (d.phase === 'timeout') {
    app.innerHTML = `${head}<div class="card"><p class="pl-mword">⌛</p><p>Temps écoulé pour ${escAttr(T[d.team].name)}.</p></div>`;
  }
  if (key === pplLastKey) app.querySelectorAll('.card, .logo').forEach(el => { el.style.animation = 'none'; el.classList.add('hv-still'); });
  pplLastKey = key;
  pplTick();
}
function pPousseActivate(data) {
  // Ne pas effacer un mot en cours de saisie si le même écran est réaffiché.
  const typing = pplData && pplData.phase === 'turn' && data.phase === 'turn' && pplData.turn === data.turn && document.getElementById('plWord');
  pplData = data;
  if (!typing) pPousseRender();
}
function pPoussePrivate(data) {
  if (!data.error) return;
  pplError = data;
  pplSent = '';
  const input = document.getElementById('plWord');
  const keep = input ? input.value : '';
  pPousseRender();
  const again = document.getElementById('plWord');
  if (again) { again.value = keep; again.select(); }
}
function pPousseReveal(data) {
  if (data.phase !== 'end') return;
  clearInterval(pplTicker);
  const myTeam = data.teams.findIndex(t => t.players.some(p => p.id === myId));
  const won = myTeam === data.winner;
  renderWaiting(data.error ? data.error : `${won ? 'Victoire' : 'Défaite'} !<br><small>${data.teams[0].icon} ${data.outs[0]} — ${data.outs[1]} ${data.teams[1].icon}</small>`, won ? '🏆' : '🔤');
}

// ============================================================
// À VUE DE NEZ — sur le téléphone : taper son estimation (ou sa fourchette, ou parier)
// ============================================================
let pesData = null;
let pesOwn = null;   // { round, phase, mine, estimator }
let pesTicker = null;
let pesLastKey = '';
function pesTick() {
  clearInterval(pesTicker);
  const tick = () => {
    const els = document.querySelectorAll('[data-es-deadline]');
    if (!els.length) { clearInterval(pesTicker); return; }
    els.forEach(el => { el.textContent = `${Math.max(0, Math.ceil((Number(el.dataset.esDeadline) - Date.now()) / 1000))}s`; });
  };
  tick();
  pesTicker = setInterval(tick, 500);
}
const pesFmt = (n, unit) => typeof n === 'number' ? `${n.toLocaleString('fr-FR', { maximumFractionDigits: 3, useGrouping: !!unit || Math.abs(n) >= 10000 })}${unit ? ' ' + unit : ''}` : '?';
const pesNum = (v) => { const t = String(v || '').replace(/[\s\u00a0\u202f]/g, '').replace(',', '.'); return /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : null; };
function pEstimationRender() {
  const d = pesData;
  if (!d) return;
  const own = pesOwn && pesOwn.round === d.round ? pesOwn : {};
  const mine = own.mine;
  const head = `${P_LOGO}<p class="hint" style="margin:0 0 4px">📏 Question ${d.round} / ${d.totalRounds}</p>`;
  const q = `${HVUi.levelChip(d.level)}<p class="es-mq">${escAttr(d.question)}</p>${d.unit ? `<p class="hint" style="margin-top:-6px">en ${escAttr(d.unit)}</p>` : ''}`;
  const timer = `<p class="hint"><span data-es-deadline="${d.deadline}"></span></p>`;
  const numInput = (id, ph) => `<input type="text" id="${id}" inputmode="decimal" autocomplete="off" placeholder="${ph}" class="es-input">`;
  if (d.phase === 'answer') {
    if (mine) {
      app.innerHTML = `${head}<div class="card">${q}<p>✅ Réponse envoyée :</p><p class="es-mine">${mine.low !== undefined ? `entre ${pesFmt(mine.low, d.unit)} et ${pesFmt(mine.high, d.unit)}` : pesFmt(mine.value, d.unit)}</p><p class="hint">En attente des autres…</p>${timer}</div>`;
    } else if (d.variant === 'fourchette') {
      app.innerHTML = `${head}<div class="card">${q}<p style="font-weight:700">↔️ Donne une fourchette</p>
        <div class="es-range">${numInput('esLow', 'entre…')}<span>et</span>${numInput('esHigh', '…et')}</div>
        <button class="yellow" id="esSend" style="margin-top:10px">Valider</button>
        <p class="hint">Plus elle est étroite, plus elle rapporte, mais elle doit contenir la réponse !</p>${timer}</div>`;
      document.getElementById('esSend').onclick = () => {
        const lo = pesNum(document.getElementById('esLow').value), hi = pesNum(document.getElementById('esHigh').value);
        if (lo === null || hi === null) return;
        pesOwn = { round: d.round, mine: { low: Math.min(lo, hi), high: Math.max(lo, hi) } };
        playerAction('answer', { low: lo, high: hi });
        pEstimationRender();
      };
    } else {
      app.innerHTML = `${head}<div class="card">${q}
        <p style="font-weight:700">${d.variant === 'sansdepasser' ? '🚫 Ton estimation, sans dépasser !' : '🎯 Ton estimation'}</p>
        ${numInput('esVal', 'Un nombre')}
        <button class="yellow" id="esSend" style="margin-top:10px">Valider</button>${timer}</div>`;
      const send = () => {
        const v = pesNum(document.getElementById('esVal').value);
        if (v === null) return;
        pesOwn = { round: d.round, mine: { value: v } };
        playerAction('answer', { value: v });
        pEstimationRender();
      };
      document.getElementById('esSend').onclick = send;
      document.getElementById('esVal').onkeydown = (e) => { if (e.key === 'Enter') send(); };
    }
  } else if (d.phase === 'estimate') {
    if (d.estimatorId === myId && !mine) {
      app.innerHTML = `${head}<div class="card">${q}<p style="font-weight:700">🎯 C'est toi qui estimes ! Les autres parieront plus ou moins.</p>
        ${numInput('esVal', 'Ton estimation')}<button class="yellow" id="esSend" style="margin-top:10px">Valider</button>
        <p class="hint">Vise juste : chaque joueur qui se trompe de sens te rapporte 100 pts.</p>${timer}</div>`;
      document.getElementById('esSend').onclick = () => {
        const v = pesNum(document.getElementById('esVal').value);
        if (v === null) return;
        pesOwn = { round: d.round, mine: { value: v } };
        playerAction('answer', { value: v });
        pEstimationRender();
      };
    } else {
      app.innerHTML = `${head}<div class="card">${q}<p>${d.estimatorId === myId ? '✅ Estimation envoyée.' : `⏳ <b>${escAttr(d.estimatorName)}</b> donne son estimation…`}</p>${timer}</div>`;
    }
  } else if (d.phase === 'bet') {
    if (d.estimatorId === myId) {
      app.innerHTML = `${head}<div class="card">${q}<p>Tu as dit <b>${pesFmt(d.estimate, d.unit)}</b>.</p><p class="hint">Les autres parient…</p>${timer}</div>`;
    } else if (mine) {
      app.innerHTML = `${head}<div class="card">${q}<p>Pari envoyé : <b>${mine.bet === 'plus' ? '⬆️ Plus' : '⬇️ Moins'}</b> que ${pesFmt(d.estimate, d.unit)}</p>${timer}</div>`;
    } else {
      app.innerHTML = `${head}<div class="card">${q}<p>${escAttr(d.estimatorName)} dit :</p><p class="es-mine">${pesFmt(d.estimate, d.unit)}</p>
        <div class="es-betbtns"><button class="green" id="esPlus">⬆️ Plus</button><button class="secondary" id="esMoins">⬇️ Moins</button></div>${timer}</div>`;
      const bet = (b) => { pesOwn = { round: d.round, mine: { bet: b } }; playerAction('answer', { bet: b }); pEstimationRender(); };
      document.getElementById('esPlus').onclick = () => bet('plus');
      document.getElementById('esMoins').onclick = () => bet('moins');
    }
  } else if (d.phase === 'reveal') {
    const me = d.entries.find(e => e.id === myId);
    app.innerHTML = `${head}<div class="card"><p class="hint">${escAttr(d.question)}</p>
      <p class="es-mine">${pesFmt(d.answer, d.unit)}</p>
      ${me ? `<p>${me.exact ? '🎯 Pile poil !' : me.rank === 1 ? '🥇 Le plus proche !' : me.ok ? '👍 Bien vu' : d.variant === 'sansdepasser' && typeof me.value === 'number' && me.value > d.answer ? '🚫 Tu as dépassé' : '😅 Raté'}</p>` : '<p class="hint">Tu n\'as pas répondu.</p>'}
      <p style="font-size:1.4rem;font-weight:800">${me && me.points ? `+${me.points} pts` : '0 pt'}</p></div>`;
  }
  const key = `${d.phase}|${d.round}`;
  if (key === pesLastKey) app.querySelectorAll('.card, .logo').forEach(el => { el.style.animation = 'none'; el.classList.add('hv-still'); });
  pesLastKey = key;
  const input = document.getElementById('esVal') || document.getElementById('esLow');
  if (input) input.focus();
  pesTick();
}
function pEstimationActivate(data) {
  // Ne pas effacer un nombre en cours de saisie si le même écran est réaffiché.
  const typing = pesData && pesData.phase === data.phase && pesData.round === data.round && (document.getElementById('esVal') || document.getElementById('esLow'));
  pesData = data;
  if (!typing) pEstimationRender();
}
function pEstimationPrivate(data) {
  pesOwn = data;
  const typing = document.getElementById('esVal') || document.getElementById('esLow');
  if (pesData && pesData.round === data.round && (!typing || data.mine)) pEstimationRender();
}
function pEstimationReveal(data) {
  if (data.phase !== 'end') return;
  clearInterval(pesTicker);
  const idx = data.ranking.findIndex(r => r.id === myId);
  const r = data.ranking[idx];
  renderWaiting(r ? `À Vue de Nez terminé !<br><small>${idx + 1}e · 🥇 ${r.best} fois le plus proche · ${r.points} pts</small>` : 'À Vue de Nez terminé !', idx === 0 ? '🏆' : '📏');
}

// ============================================================
// PLAIDOIRIE — téléphone : avocat (motion, camp, procédé, « j'ai fini ») ou public (vote)
// ============================================================
let ppdData = null, ppdVoted = null, ppdReady = null;
function pPlaidoirieRender() {
  const d = ppdData;
  if (!d) return;
  const head = `${P_LOGO}<p class="hint" style="margin:0 0 4px">⚖️ Affaire ${d.index} / ${d.total}</p>`;
  const k = d.sides.findIndex(s => s.id === myId);
  const me = k >= 0 ? d.sides[k] : null;
  const dev = (s) => s && s.device ? `<div class="pl-pdev"><small>Ton procédé imposé</small><b>${escAttr(s.device.name)}</b><span>${escAttr(s.device.def)}</span><em>${escAttr(s.device.ex)}</em></div>` : '';
  const motion = `<p class="pl-pmotion">« ${escAttr(d.motion)} »</p>`;
  if (d.phase === 'prep') {
    if (me) {
      app.innerHTML = `${head}<div class="card en-phone"><div class="ec-time"><i data-hv-bar="${d.deadline}" data-hv-total="${d.prepMs}"></i></div>
        <h2 class="pl-me ${me.side === 'Pour' ? 'pour' : 'contre'}">Tu plaides ${me.side === 'Pour' ? '👍 POUR' : '👎 CONTRE'}</h2>${motion}${dev(me)}
        <p class="hint">${k === 0 ? 'Tu parles en premier.' : 'Tu parles en second : écoute bien ton adversaire !'}</p>
        <button class="yellow" style="width:100%" id="plReady" ${ppdReady === d.index ? 'disabled' : ''}>${ppdReady === d.index ? '✅ Prêt' : 'Je suis prêt'}</button></div>`;
      document.getElementById('plReady').onclick = () => { ppdReady = d.index; playerAction('done'); pPlaidoirieRender(); };
    } else app.innerHTML = `${head}<div class="card en-phone"><h2>🧑‍⚖️ Tu fais partie du jury</h2>${motion}<p>👍 <b>${escAttr(d.sides[0].name)}</b> contre 👎 <b>${escAttr(d.sides[1].name)}</b></p><p class="hint">Écoute bien : tu jugeras qui est le plus convaincant, et si chacun a placé son procédé.</p></div>`;
  } else if (d.phase === 'plead') {
    const cur = d.sides[d.speaker];
    if (k === d.speaker) {
      app.innerHTML = `${head}<div class="card en-phone"><div class="ec-time"><i data-hv-bar="${d.deadline}" data-hv-total="${d.pleadMs}"></i></div><h2>🎤 À toi de plaider !</h2>${motion}${dev(me)}<button class="yellow" style="width:100%" onclick="playerAction('done')">✋ J'ai fini</button></div>`;
    } else app.innerHTML = `${head}<div class="card en-phone"><div class="ec-time"><i data-hv-bar="${d.deadline}" data-hv-total="${d.pleadMs}"></i></div><h2>👂 ${escAttr(cur.name)} plaide ${cur.side === 'Pour' ? 'POUR' : 'CONTRE'}</h2>${motion}${cur.device ? `<p class="hint">Procédé à repérer : <b>${escAttr(cur.device.name)}</b> — ${escAttr(cur.device.def)}</p>` : ''}</div>`;
  } else if (d.phase === 'vote') {
    if (me) { app.innerHTML = `${head}<div class="card en-phone"><h2>⚖️ Le jury délibère…</h2><p class="hint">Croise les doigts 🤞</p></div>`; return; }
    if (ppdVoted === d.index) { app.innerHTML = `${head}<div class="card en-phone"><h2>✅ Vote enregistré</h2><p class="hint">En attente du reste du jury…</p></div>`; return; }
    let best = null;
    app.innerHTML = `${head}<div class="card en-phone"><h3>Le plus convaincant ?</h3>
      <div class="in-btns">${d.sides.map((s, i) => `<button class="secondary pl-b" data-b="${i}">${s.side === 'Pour' ? '👍' : '👎'} ${escAttr(s.name)}</button>`).join('')}</div>
      ${d.sides[0].device ? `<h3 style="margin-top:14px">Procédé bien placé ?</h3>${d.sides.map((s, i) => `<label class="switch-row pl-chk"><input type="checkbox" id="plDev${i}"><span>${escAttr(s.name)} : ${escAttr(s.device.name)}</span></label>`).join('')}` : ''}
      <button class="yellow" id="plSend" style="width:100%;margin-top:12px" disabled>Voter</button></div>`;
    app.querySelectorAll('[data-b]').forEach(b => { b.onclick = () => { best = Number(b.dataset.b); app.querySelectorAll('[data-b]').forEach(x => x.classList.toggle('on', x === b)); document.getElementById('plSend').disabled = false; }; });
    document.getElementById('plSend').onclick = () => {
      if (best === null) return;
      const devs = [0, 1].map(i => { const c = document.getElementById('plDev' + i); return !!(c && c.checked); });
      ppdVoted = d.index; playerAction('vote', { best, dev: devs }); pPlaidoirieRender();
    };
  } else if (d.phase === 'reveal') {
    const r = d.results.find(x => x.id === myId);
    app.innerHTML = `${head}<div class="card en-phone"><h2>${d.winner === null ? '🤝 Égalité !' : `🏆 ${escAttr(d.results[d.winner].name)} l'emporte`}</h2>${r ? `<p style="font-size:1.3rem;font-weight:800">${r.votes} vote(s) · +${r.points}</p>` : '<p class="hint">Merci, juré !</p>'}</div>`;
  }
}
function pPlaidoirieActivate(data) { ppdData = data; pPlaidoirieRender(); }
function pPlaidoiriePrivate(data) { if (data.voted) ppdVoted = data.index; }
function pPlaidoirieReveal(data) {
  if (data.phase !== 'end') return;
  const idx = data.ranking.findIndex(r => r.id === myId), r = data.ranking[idx];
  renderWaiting(r ? `Plaidoirie terminée<br><small>${idx + 1}e · ${r.points} pts</small>` : (data.error || 'Partie terminée !'), idx === 0 ? '🏆' : '⚖️');
}

// ============================================================
// PLUS OU MOINS — téléphone : A ou B
// ============================================================
let ppmData = null, ppmChoice = null;
function pPlusmoinsRender() {
  const d = ppmData;
  if (!d) return;
  const head = `${P_LOGO}<p class="hint" style="margin:0 0 4px">⚖️ ${d.index} / ${d.total}</p>`;
  if (d.phase === 'answer') {
    const mine = ppmChoice && ppmChoice.index === d.index ? ppmChoice.choice : null;
    app.innerHTML = `${head}<div class="card en-phone"><div class="ec-time"><i data-hv-bar="${d.deadline}" data-hv-total="${d.answerMs}"></i></div>
      <p class="en-pfr">${escAttr(d.question)}</p>
      <div class="pm-pbtns">${d.items.map((it, k) => `<button class="pm-pb s${k} ${mine === k ? 'on' : ''}" data-k="${k}" ${mine !== null ? 'disabled' : ''}><span>${k ? 'B' : 'A'}</span>${escAttr(it.name)}</button>`).join('')}</div>
      ${mine !== null ? '<p class="hint">✅ Réponse envoyée</p>' : ''}</div>`;
    app.querySelectorAll('[data-k]').forEach(b => { b.onclick = () => { ppmChoice = { index: d.index, choice: Number(b.dataset.k) }; playerAction('answer', { choice: Number(b.dataset.k) }); pPlusmoinsRender(); }; });
  } else if (d.phase === 'reveal') {
    const r = d.results.find(x => x.id === myId);
    const w = d.items[d.winner];
    app.innerHTML = `${head}<div class="card en-phone"><p class="hint">${escAttr(d.question)}</p><h2>✓ ${escAttr(w.name)}</h2><p>${pmFmtP(w.value, d.kind, d.unit)} contre ${pmFmtP(d.items[1 - d.winner].value, d.kind, d.unit)}</p>
      <p style="font-size:1.4rem;font-weight:800">${r && r.ok ? `+${r.points}${r.streak >= 2 ? ` · 🔥 série de ${r.streak}` : ''}` : r && r.answered ? '❌ Raté' : '⏱️ Pas de réponse'}</p></div>`;
  }
}
function pmFmtP(v, kind, unit) {
  if (kind === 'year') return v < 0 ? `${-v} av. J.-C.` : String(v);
  const s = Math.abs(v) < 10 && v % 1 ? String(v).replace('.', ',') : Number(v).toLocaleString('fr-FR');
  return unit ? `${s} ${unit}` : s;
}
function pPlusmoinsActivate(data) { ppmData = data; pPlusmoinsRender(); }
function pPlusmoinsPrivate(data) { if (data.choice !== null && data.choice !== undefined) ppmChoice = { index: data.index, choice: data.choice }; }
function pPlusmoinsReveal(data) {
  if (data.phase !== 'end') return;
  const idx = data.ranking.findIndex(r => r.id === myId), r = data.ranking[idx];
  renderWaiting(r ? `Plus ou moins terminé<br><small>${idx + 1}e · ${r.points} pts · série max ${r.best}</small>` : (data.error || 'Partie terminée !'), idx === 0 ? '🏆' : '⚖️');
}

// ============================================================
// L'INTRUS CACHÉ — téléphone : mon rôle, interroger, voter, deviner le lieu
// ============================================================
let pinData = null, pinRole = null, pinWant = null, pinVoted = null, pinShowList = false;
function pIntrusRole() {
  const r = pinRole;
  if (!r || !pinData || r.index !== pinData.index) return '';
  if (!r.intrus) return `<div class="in-role civ"><small>Le lieu secret</small><b>${escAttr(r.place.icon)} ${escAttr(r.place.name)}</b></div>`;
  return `<div class="in-role spy"><b>🕵️ Tu es l'INTRUS</b><small>Écoute, bluffe, et devine le lieu !</small>
    <button class="secondary" id="inList" style="margin-top:6px">${pinShowList ? 'Masquer' : 'Voir'} les lieux possibles</button>
    ${pinShowList ? `<div class="in-list">${r.choices.map(p => `<span>${escAttr(p.icon)} ${escAttr(p.name)}</span>`).join('')}</div>` : ''}</div>`;
}
function pIntrusRender() {
  const d = pinData;
  if (!d) return;
  const head = `${P_LOGO}<p class="hint" style="margin:0 0 4px">🕵️ Manche ${d.index} / ${d.total}</p>`;
  const bind = () => { const b = document.getElementById('inList'); if (b) b.onclick = () => { pinShowList = !pinShowList; pIntrusRender(); }; };
  if (d.phase === 'discuss') {
    const me = d.activeId === myId;
    const targets = d.players.filter(p => p.id !== myId && p.id !== d.lastAskerId);
    app.innerHTML = `${head}<div class="card en-phone">${pIntrusRole()}
      ${me ? `<h3>❓ À toi de poser une question à :</h3><div class="in-btns">${targets.map(p => `<button class="yellow" data-t="${escAttr(p.id)}">${escAttr(p.name)}</button>`).join('')}</div><p class="hint">Pose ta question à voix haute, puis touche son nom.</p>`
        : `<p>${d.asks ? `💬 <b>${escAttr(d.lastAskerName)}</b> interroge <b>${escAttr(d.targetName)}</b>` : `❓ <b>${escAttr(d.askerName)}</b> pose la première question`}</p>`}
      <button class="secondary" id="inVote" style="width:100%;margin-top:10px" ${pinWant === d.index ? 'disabled' : ''}>🗳️ ${pinWant === d.index ? 'Demande envoyée' : 'Passer au vote'}</button></div>`;
    app.querySelectorAll('[data-t]').forEach(b => { b.onclick = () => playerAction('ask', { target: b.dataset.t }); });
    document.getElementById('inVote').onclick = () => { pinWant = d.index; playerAction('wantVote'); pIntrusRender(); };
    bind();
  } else if (d.phase === 'vote') {
    if (pinVoted === d.index) { app.innerHTML = `${head}<div class="card en-phone"><h2>🗳️ Vote envoyé</h2><p class="hint">En attente des autres…</p></div>`; return; }
    app.innerHTML = `${head}<div class="card en-phone"><h2>🗳️ Qui est l'intrus ?</h2><div class="in-btns">${d.players.filter(p => p.id !== myId).map(p => `<button class="yellow" data-v="${escAttr(p.id)}">${escAttr(p.name)}</button>`).join('')}</div>${pIntrusRole()}</div>`;
    app.querySelectorAll('[data-v]').forEach(b => { b.onclick = () => { pinVoted = d.index; playerAction('vote', { target: b.dataset.v }); pIntrusRender(); }; });
    bind();
  } else if (d.phase === 'guess') {
    const r = pinRole;
    if (d.activeId === myId && r && r.intrus) {
      app.innerHTML = `${head}<div class="card en-phone"><h2>${d.caught ? '🎯 Démasqué…' : '😈 Tu t\'en sors !'}</h2><p>Dernière chance : <b>quel est le lieu secret ?</b> (+150)</p><div class="in-btns list">${r.choices.map(p => `<button class="secondary" data-g="${escAttr(p.name)}">${escAttr(p.icon)} ${escAttr(p.name)}</button>`).join('')}</div></div>`;
      app.querySelectorAll('[data-g]').forEach(b => { b.onclick = () => playerAction('guess', { name: b.dataset.g }); });
    } else app.innerHTML = `${head}<div class="card en-phone"><h2>${d.caught ? '🎯 Démasqué !' : '😈 Raté…'}</h2><p>L'intrus était <b>${escAttr(d.intrusName)}</b>. Va-t-il deviner le lieu ?</p></div>`;
  } else if (d.phase === 'reveal') {
    const g = d.gains.find(x => x.name === myName);
    app.innerHTML = `${head}<div class="card en-phone"><p class="hint">Le lieu secret</p><h2>${escAttr(d.place.icon)} ${escAttr(d.place.name)}</h2><p style="font-size:1.3rem;font-weight:800">${g ? `+${g.points} 🎉` : 'Pas de point cette manche'}</p></div>`;
  }
}
function pIntrusActivate(data) { pinData = data; pinShowList = false; pIntrusRender(); }
function pIntrusPrivate(data) {
  if (data.voted) { pinVoted = data.index; return; }
  pinRole = data; if (pinData) pIntrusRender();
}
function pIntrusReveal(data) {
  if (data.phase !== 'end') return;
  const idx = data.ranking.findIndex(r => r.id === myId), r = data.ranking[idx];
  renderWaiting(r ? `L'Intrus caché terminé<br><small>${idx + 1}e · ${r.points} pts</small>` : (data.error || 'Partie terminée !'), idx === 0 ? '🏆' : '🕵️');
}

// ============================================================
// MOT INTERDIT — téléphone : orateur (carte + Trouvé/Passer), arbitre (carte + BUZZ), devineurs
// ============================================================
let pmiData = null, pmiPriv = null, pmiPick = false;
function pMotinterditRender() {
  const d = pmiData, pv = pmiPriv;
  if (!d) return;
  const role = pv && pv.turn === d.index ? pv.role : 'guesser';
  const head = `${P_LOGO}<p class="hint" style="margin:0 0 4px">🚫 Tour ${d.index} / ${d.total}</p>`;
  const card = (c) => c ? `<div class="mi-pcard"><div class="mi-word">${escAttr(c.word)}</div><div class="mi-forb">${c.forbidden.map(f => `<span>🚫 ${escAttr(f)}</span>`).join('')}</div></div>` : '<p class="hint">Plus de carte…</p>';
  if (d.phase === 'ready') {
    if (role === 'speaker') app.innerHTML = `${head}<div class="card en-phone"><h2>🎙️ C'est à toi !</h2><p>Fais deviner un maximum de mots en <b>${Math.round((d.turnMs || 60000) / 1000) || 60} s</b>, sans prononcer les mots interdits.</p><p class="hint">Touche « Trouvé » dès qu'un joueur a trouvé, puis dis qui.</p><button class="yellow" style="width:100%" onclick="playerAction('ready')">▶️ Je suis prêt !</button></div>`;
    else if (role === 'referee') app.innerHTML = `${head}<div class="card en-phone"><h2>⚖️ Tu es l'arbitre</h2><p>Tu vas voir la carte de <b>${escAttr(d.speakerName)}</b>. S'il dit un mot interdit (ou le mot lui-même), <b>buzze</b> !</p><p class="hint">Ne souffle rien aux autres 🤐</p></div>`;
    else app.innerHTML = `${head}<div class="card en-phone"><h2>💡 Devine !</h2><p><b>${escAttr(d.speakerName)}</b> va te faire deviner des mots : crie tes réponses à voix haute !</p></div>`;
  } else if (d.phase === 'play') {
    const ring = `<div class="ec-time"><i data-hv-bar="${d.deadline}" data-hv-total="${d.turnMs}"></i></div>`;
    if (role === 'speaker') {
      if (pmiPick && pv.guessers && pv.guessers.length > 1) {
        app.innerHTML = `${head}<div class="card en-phone">${ring}<h2>Qui a trouvé ?</h2><div class="mi-pick">${pv.guessers.map(g => `<button class="yellow" data-by="${escAttr(g.id)}">${escAttr(g.name)}</button>`).join('')}<button class="secondary" data-by="">Je ne sais plus</button></div></div>`;
        app.querySelectorAll('[data-by]').forEach(b => { b.onclick = () => { pmiPick = false; playerAction('found', { by: b.dataset.by || null }); }; });
        return;
      }
      app.innerHTML = `${head}<div class="card en-phone mi-phone">${ring}${card(pv.card)}
        <div class="mi-btns"><button class="yellow" id="miOk">✅ Trouvé</button><button class="secondary" id="miPass">⏭️ Passer</button></div><p class="hint">${pv.found} trouvé(s)</p></div>`;
      document.getElementById('miOk').onclick = () => { if (pv.guessers && pv.guessers.length > 1) { pmiPick = true; pMotinterditRender(); } else playerAction('found', {}); };
      document.getElementById('miPass').onclick = () => playerAction('pass');
    } else if (role === 'referee') {
      app.innerHTML = `${head}<div class="card en-phone mi-phone">${ring}<p class="hint">⚖️ Arbitre · ${escAttr(d.speakerName)} fait deviner :</p>${card(pv.card)}<button class="mi-buzz" id="miBuzz">🚫 MOT INTERDIT !</button></div>`;
      document.getElementById('miBuzz').onclick = () => playerAction('buzz');
    } else {
      app.innerHTML = `${head}<div class="card en-phone">${ring}<h2>💡 Devine !</h2><p>Écoute <b>${escAttr(d.speakerName)}</b> et crie tes réponses.</p><div class="th-big" id="miGF">${d.found}</div><p class="hint">mot(s) trouvé(s) ce tour</p></div>`;
    }
  } else if (d.phase === 'turnEnd') {
    app.innerHTML = `${head}<div class="card en-phone"><h2>⏱️ Fin du tour</h2><p><b>${escAttr(d.speakerName)}</b> a fait deviner <b>${d.found}</b> mot(s).</p></div>`;
  }
}
function pMotinterditActivate(data) { pmiData = data; pmiPick = false; pMotinterditRender(); }
function pMotinterditPrivate(data) { pmiPriv = data; if (pmiData && pmiData.index === data.turn) { pmiPick = false; pMotinterditRender(); } }
function pMotinterditUpdate(data) {
  if (data.kind !== 'score' || !pmiData) return;
  pmiData.found = data.found;
  const el = document.getElementById('miGF'); if (el) el.textContent = data.found;
}
function pMotinterditReveal(data) {
  if (data.phase !== 'end') return;
  const idx = data.ranking.findIndex(r => r.id === myId), r = data.ranking[idx];
  renderWaiting(r ? `Mot interdit terminé<br><small>${idx + 1}e · ${r.points} pts</small>` : (data.error || 'Partie terminée !'), idx === 0 ? '🏆' : '🚫');
}

// ============================================================
// OÙ EST-CE ? — sur le téléphone : la carte à zoomer, toucher pour poser l'épingle, puis valider
// ============================================================
let pgeData = null;
let pgeSent = null; // { index, lat, lon }
let pgeMap = null;
let pgePin = null;
function pGeoKm(km) { return km === 0 ? 'dans le mille !' : `${km.toLocaleString('fr-FR')} km`; }
function pGeoRender() {
  const d = pgeData;
  if (!d) return;
  if (pgeMap) { pgeMap.destroy(); pgeMap = null; }
  if (d.phase === 'pick') {
    if (d.chooserId !== myId) { renderWaiting(`${escAttr(d.chooserName)} choisit le thème…`, '🎯'); return; }
    app.innerHTML = `${P_LOGO}<div class="card en-phone"><div class="ec-time"><i data-hv-bar="${d.deadline}" data-hv-total="${d.pickMs}"></i></div>
      <p style="font-size:1.15rem">🎯 À toi de choisir le thème des ${d.perTheme > 1 ? `${d.perTheme} prochains lieux` : 'prochain lieu'} :</p>
      <div id="gePick"></div></div>`;
    const wrap = document.getElementById('gePick');
    let done = false;
    d.options.forEach(o => {
      const div = document.createElement('div');
      div.className = 'answer-card theme-card';
      div.style.margin = '10px auto'; div.style.maxWidth = '100%';
      div.innerHTML = `<span class="theme-ico">${escAttr(o.icon)}</span>${escAttr(o.name)}`;
      div.onclick = () => { if (done) return; done = true; div.classList.add('chosen'); playerAction('pickTheme', { name: o.name }); };
      wrap.appendChild(div);
    });
    return;
  }
  const head = `<p class="hint ge-phead">🌍 ${d.index} / ${d.total} · ${escAttr(d.prompt || `Où se trouve ${d.ask}`)} :</p>`;
  if (d.phase === 'answer') {
    const sent = pgeSent && pgeSent.index === d.index ? pgeSent : null;
    if (sent) {
      app.innerHTML = `${P_LOGO}${head}<div class="card en-phone"><p class="ge-pname">${escAttr(d.name)}</p><p style="font-size:1.3rem;font-weight:800">📍 Épingle posée !</p><p class="hint">En attente des autres…</p></div>`;
      return;
    }
    pgePin = null;
    app.innerHTML = `<div class="ge-phone">
      <div class="ec-time"><i data-hv-bar="${d.deadline}" data-hv-total="${d.answerMs}"></i></div>
      ${head}<p class="ge-pname">${escAttr(d.name)}${d.hint ? ` <small>${escAttr(d.hint)}</small>` : ''}</p>
      <div class="ge-pmap" id="geMapP"></div>
      <p class="hint" id="geTip">Pince pour zoomer, glisse pour te déplacer, <b>touche</b> pour poser ton épingle.</p>
      <button class="yellow" id="geSend" style="width:100%" disabled>📍 Valider mon épingle</button></div>`;
    const btn = document.getElementById('geSend');
    pgeMap = new HVMap(document.getElementById('geMapP'), {
      ...d.map, view: d.view, hideCities: d.hideCities, hideLabels: d.hideLabels, interactive: true, pad: 6, balanced: true,
      onPick: (lon, lat) => {
        pgePin = { lon, lat };
        pgeMap.setMarkers([{ lon, lat, color: '#E8B84A' }]);
        btn.disabled = false;
        document.getElementById('geTip').textContent = 'Tu peux déplacer l\'épingle en touchant ailleurs.';
      },
    });
    btn.onclick = () => {
      if (!pgePin) return;
      pgeSent = { index: d.index, ...pgePin };
      playerAction('answer', { lat: pgePin.lat, lon: pgePin.lon });
      pGeoRender();
    };
  } else if (d.phase === 'reveal') {
    const r = d.results.find(x => x.id === myId);
    app.innerHTML = `${P_LOGO}<div class="card en-phone">
      <p class="hint">${escAttr(d.icon || '🌍')} ${escAttr(d.name)}${d.hint ? ` · ${escAttr(d.hint)}` : ''}${d.note ? `<br>📍 ${escAttr(d.note)}` : ''}</p>
      <div class="ge-pmap sm" id="geMapP"></div>
      <p style="font-size:1.4rem;font-weight:800">${r && r.answered ? `${r.inside ? '✅ En plein dedans !' : `📏 ${pGeoKm(r.km)}`} → +${r.points}` : '⏱️ Pas d\'épingle'}</p></div>`;
    const t = d.target;
    pgeMap = new HVMap(document.getElementById('geMapP'), { ...d.map, view: d.view, highlight: t.country || null, pad: 6 });
    const mk = [{ lon: t.lon, lat: t.lat, kind: 'target' }];
    if (r && r.answered) { mk.unshift({ lon: r.lon, lat: r.lat, color: '#E8B84A' }); if (!r.inside) pgeMap.setLines([[[r.lon, r.lat], [t.lon, t.lat], '#E8B84A']]); }
    pgeMap.setMarkers(mk);
    pgeMap.fitPoints(mk.map(m => [m.lon, m.lat]), t.country ? 12 : 3);
  }
}
function pGeoActivate(data) {
  const same = pgeData && pgeData.index === data.index && pgeData.phase === data.phase;
  pgeData = data;
  if (!same) pGeoRender();
}
function pGeoPrivate(data) {
  const had = pgeSent && pgeSent.index === data.index;
  if (data.sent) pgeSent = { index: data.index, ...data.sent };
  if (!had && data.sent && pgeData && pgeData.index === data.index && pgeData.phase === 'answer') pGeoRender();
}
function pGeoReveal(data) {
  if (data.phase !== 'end') return;
  if (pgeMap) { pgeMap.destroy(); pgeMap = null; }
  const idx = data.ranking.findIndex(r => r.id === myId);
  const r = data.ranking[idx];
  renderWaiting(r ? `Où est-ce ? terminé<br><small>${idx + 1}e · ${r.points} pts</small>` : 'Partie terminée !', idx === 0 ? '🏆' : '🌍');
}

// ============================================================
// ANAGRAMMES EXPRESS — sur le téléphone : les lettres et un champ de réponse
// ============================================================
let panData = null;
let panPriv = {};
let panHint = null;
function pAnagramRender() {
  const d = panData;
  if (!d) return;
  const head = `${P_LOGO}<p class="hint" style="margin:0 0 4px">🔀 ${d.index} / ${d.total} · ${escAttr(d.theme)}</p>`;
  const me = panPriv.index === d.index ? panPriv : {};
  if (d.phase === 'answer') {
    const tiles = `<div class="an-tiles ph">${d.mixed.split('').map(ch => `<span>${escAttr(ch)}</span>`).join('')}</div>`;
    const hint = panHint && panHint.index === d.index ? `<p class="rb-hint">💡 ${escAttr(panHint.mask)}</p>` : '';
    if (me.found) { app.innerHTML = `${head}<div class="card en-phone">${tiles}<p style="font-size:1.6rem;font-weight:800">✅ Trouvé ! ${['🥇', '🥈', '🥉'][me.rank - 1] || ''}</p><p class="hint">« ${escAttr(me.last)} »</p></div>`; return; }
    app.innerHTML = `${head}<div class="card en-phone">
      <div class="ec-time"><i data-hv-bar="${d.deadline}" data-hv-total="${d.answerMs}"></i></div>
      ${tiles}${hint}
      <form id="anForm" class="rb-form"><input id="anIn" type="text" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="30" placeholder="Le mot…"><button class="yellow" type="submit">OK</button></form>
      ${me.last ? `<p class="rb-wrong">❌ « ${escAttr(me.last)} » : non</p>` : '<p class="hint">Essais illimités · le premier qui trouve marque le plus</p>'}</div>`;
    const inp = document.getElementById('anIn');
    document.getElementById('anForm').onsubmit = (e) => { e.preventDefault(); const v = inp.value.trim(); if (v) playerAction('answer', { text: v }); inp.value = ''; };
    setTimeout(() => inp.focus(), 50);
  } else if (d.phase === 'reveal') {
    const f = d.found.find(x => x.id === myId);
    app.innerHTML = `${head}<div class="card en-phone"><p class="en-pfr sm">${escAttr(d.word)}</p><p style="font-size:1.5rem;font-weight:800">${f ? `✅ +${f.points}` : '❌ Pas trouvé'}</p></div>`;
  }
}
function pAnagramActivate(data) {
  const same = panData && panData.index === data.index && panData.phase === data.phase;
  panData = data;
  if (!same) pAnagramRender();
}
function pAnagramPrivate(data) {
  panPriv = data;
  if (panData && panData.index === data.index && panData.phase === 'answer') pAnagramRender();
}
function pAnagramUpdate(data) {
  if (data.kind !== 'hint') return;
  panHint = { index: data.index, mask: data.mask };
  const old = document.querySelector('.en-phone .rb-hint');
  if (old) old.textContent = `💡 ${data.mask}`;
  else { const f = document.getElementById('anForm'); if (f) f.insertAdjacentHTML('beforebegin', `<p class="rb-hint">💡 ${escAttr(data.mask)}</p>`); }
}
function pAnagramReveal(data) {
  if (data.phase !== 'end') return;
  const idx = data.ranking.findIndex(r => r.id === myId);
  const r = data.ranking[idx];
  renderWaiting(r ? `Anagrammes terminées<br><small>${idx + 1}e · ${r.found}/${data.total} mots · ${r.points} pts</small>` : 'Partie terminée !', idx === 0 ? '🏆' : '🔀');
}

// ============================================================
// PARI TENU — sur le téléphone : parier, relever le défi, juger
// ============================================================
let ppaData = null;
let ppaPriv = {};
let ppaBid = 5;
function pPariRender() {
  const d = ppaData;
  if (!d) return;
  const head = `${P_LOGO}<p class="hint" style="margin:0 0 4px">🎯 ${d.index} / ${d.total}</p>`;
  const me = ppaPriv.index === d.index ? ppaPriv : {};
  if (d.phase === 'bid') {
    if (me.bid) { app.innerHTML = `${head}<div class="card en-phone"><p class="en-pfr">Citer ${escAttr(d.cat)}</p><p style="font-size:1.4rem;font-weight:800">🤫 Ton pari : ${me.bid}</p><p class="hint">En attente des autres…</p></div>`; return; }
    app.innerHTML = `${head}<div class="card en-phone">
      <div class="ec-time"><i data-hv-bar="${d.deadline}" data-hv-total="${d.bidMs}"></i></div>
      <p class="en-pfr">Combien peux-tu citer ${escAttr(d.cat)} ?</p>
      <div class="pa-stepper"><button data-d="-1">−</button><span id="paVal">${ppaBid}</span><button data-d="1">+</button></div>
      <button class="yellow" id="paSend" style="width:100%">Parier ${ppaBid}</button>
      <p class="hint">Si tu as le plus gros pari, tu devras les citer à voix haute !</p></div>`;
    const upd = () => { document.getElementById('paVal').textContent = ppaBid; document.getElementById('paSend').textContent = `Parier ${ppaBid}`; };
    app.querySelectorAll('[data-d]').forEach(b => b.onclick = () => { ppaBid = Math.min(d.maxBid || 30, Math.max(1, ppaBid + Number(b.dataset.d))); upd(); });
    document.getElementById('paSend').onclick = () => { ppaPriv = { index: d.index, bid: ppaBid }; playerAction('bid', { bid: ppaBid }); pPariRender(); };
  } else if (d.phase === 'challenge') {
    if (d.activeId === myId) {
      app.innerHTML = `${head}<div class="card en-phone"><h2>🗣️ À toi !</h2><p class="en-pfr">Cite ${d.target} ${escAttr(d.cat.replace(/^des /, ''))} à voix haute</p>
        <button class="yellow" id="paDone" style="width:100%;margin-top:10px">✋ J'ai fini !</button></div>`;
      document.getElementById('paDone').onclick = () => playerAction('done');
    } else app.innerHTML = `${head}<div class="card en-phone"><p class="en-pfr">${escAttr(d.bidderName)} doit citer ${d.target} ${escAttr(d.cat.replace(/^des /, ''))}</p><p>👂 Écoute bien et compte !</p></div>`;
  } else if (d.phase === 'judge') {
    if (d.bidderId === myId) { app.innerHTML = `${head}<div class="card en-phone"><h2>⚖️ Verdict des autres…</h2><p>Croise les doigts !</p></div>`; return; }
    const v = me.vote;
    app.innerHTML = `${head}<div class="card en-phone">
      <div class="ec-time"><i data-hv-bar="${d.deadline}" data-hv-total="${d.judgeMs}"></i></div>
      <p class="en-pfr">${escAttr(d.bidderName)} a-t-il cité ses ${d.target} réponses ?</p>
      <div class="ec-btns"><button class="ec-btn v ${v === true ? 'sel' : ''}" data-ok="1" ${v !== undefined && v !== null ? 'disabled' : ''}>✅ TENU</button><button class="ec-btn f ${v === false ? 'sel' : ''}" data-ok="0" ${v !== undefined && v !== null ? 'disabled' : ''}>❌ RATÉ</button></div></div>`;
    app.querySelectorAll('[data-ok]').forEach(b => b.onclick = () => { ppaPriv = { index: d.index, vote: b.dataset.ok === '1' }; playerAction('judge', { ok: b.dataset.ok === '1' }); pPariRender(); });
  } else if (d.phase === 'reveal') {
    const g = (d.gains || []).find(x => x.name === myName);
    app.innerHTML = `${head}<div class="card en-phone">${d.skipped ? '<p>😶 Personne n\'a parié.</p>' : `<div class="pa-result sm ${d.held ? 'ok' : 'ko'}">${d.held ? '✅ Tenu' : '❌ Raté'}</div><p style="font-size:1.4rem;font-weight:800">${g ? `+${g.points}` : '·'}</p>`}</div>`;
  }
}
function pPariActivate(data) {
  const same = ppaData && ppaData.index === data.index && ppaData.phase === data.phase;
  ppaData = data;
  if (!same) pPariRender();
}
function pPariPrivate(data) {
  ppaPriv = { ...(ppaPriv.index === data.index ? ppaPriv : {}), ...data };
  if (ppaPriv.bid === null) delete ppaPriv.bid;
  if (ppaPriv.vote === null) delete ppaPriv.vote;
  if (ppaData && ppaData.index === data.index) pPariRender();
}
function pPariReveal(data) {
  if (data.phase !== 'end') return;
  const idx = data.ranking.findIndex(r => r.id === myId);
  const r = data.ranking[idx];
  renderWaiting(r ? `Pari tenu terminé<br><small>${idx + 1}e · ${r.won} pari${r.won > 1 ? 's' : ''} tenu${r.won > 1 ? 's' : ''} · ${r.points} pts</small>` : 'Partie terminée !', idx === 0 ? '🏆' : '🎯');
}

// ============================================================
// THERMOMÈTRE — sur le téléphone : deux curseurs (mon avis, la moyenne du groupe)
// ============================================================
let pthData = null;
let pthSent = null; // { index, opinion, guess }
function pThermoRender() {
  const d = pthData;
  if (!d) return;
  const head = `${P_LOGO}<p class="hint" style="margin:0 0 4px">🌡️ ${d.index} / ${d.total}</p>`;
  const fmt = (v) => String(v).replace('.', ',');
  if (d.phase === 'answer') {
    const sent = pthSent && pthSent.index === d.index ? pthSent : null;
    if (sent) { app.innerHTML = `${head}<div class="card en-phone"><p class="en-pfr">${escAttr(d.q)}</p><p style="font-size:1.3rem;font-weight:800">✅ Avis ${sent.opinion} · pari ${fmt(sent.guess)}</p><p class="hint">En attente des autres…</p></div>`; return; }
    app.innerHTML = `${head}<div class="card en-phone th-phone">
      <div class="ec-time"><i data-hv-bar="${d.deadline}" data-hv-total="${d.answerMs}"></i></div>
      <p class="en-pfr">${escAttr(d.q)}</p>
      <label class="th-sl"><span>🙋 Ton avis : <b id="thO">5</b></span><input type="range" id="thOpinion" min="0" max="10" step="1" value="5"><small><i>${escAttr(d.low)}</i><i>${escAttr(d.high)}</i></small></label>
      <label class="th-sl"><span>👥 Moyenne du groupe, selon toi : <b id="thG">5</b></span><input type="range" id="thGuess" min="0" max="10" step="0.5" value="5"><small><i>0</i><i>10</i></small></label>
      <button class="yellow" id="thSend" style="width:100%">Valider</button></div>`;
    const o = document.getElementById('thOpinion'), g = document.getElementById('thGuess');
    o.oninput = () => { document.getElementById('thO').textContent = o.value; };
    g.oninput = () => { document.getElementById('thG').textContent = fmt(g.value); };
    document.getElementById('thSend').onclick = () => {
      pthSent = { index: d.index, opinion: Number(o.value), guess: Number(g.value) };
      playerAction('answer', { opinion: pthSent.opinion, guess: pthSent.guess });
      pThermoRender();
    };
  } else if (d.phase === 'reveal') {
    const r = d.results.find(x => x.id === myId);
    app.innerHTML = `${head}<div class="card en-phone">
      <p class="hint">Moyenne du groupe</p><div class="th-big">${d.avg === null ? '—' : fmt(d.avg)}</div>
      <p style="font-size:1.4rem;font-weight:800">${r && r.answered ? `Ton pari : ${fmt(r.guess)} → +${r.points}` : '⏱️ Pas de réponse'}</p></div>`;
  }
}
function pThermoActivate(data) {
  const same = pthData && pthData.index === data.index && pthData.phase === data.phase;
  pthData = data;
  if (!same) pThermoRender();
}
function pThermoPrivate(data) {
  if (data.sent) pthSent = { index: data.index, ...data.sent };
  if (pthData && pthData.index === data.index && pthData.phase === 'answer') pThermoRender();
}
function pThermoReveal(data) {
  if (data.phase !== 'end') return;
  const idx = data.ranking.findIndex(r => r.id === myId);
  const r = data.ranking[idx];
  renderWaiting(r ? `Thermomètre terminé<br><small>${idx + 1}e · ${r.points} pts</small>` : 'Partie terminée !', idx === 0 ? '🏆' : '🌡️');
}

// ============================================================
// DEUX VÉRITÉS, UN MENSONGE — sur le téléphone : écrire, puis voter
// ============================================================
let pvmData = null;
let pvmPriv = {};
let pvmDraft = { items: ['', '', ''], lie: null };
function pVeritesRender() {
  const d = pvmData;
  if (!d) return;
  if (d.phase === 'write') {
    if (pvmPriv.phase === 'write' && pvmPriv.submitted) {
      app.innerHTML = `${P_LOGO}<div class="card en-phone"><h2>✅ C'est envoyé !</h2>
        <div class="vm-items sm">${pvmPriv.items.map((t, i) => `<div class="vm-item ${i === pvmPriv.lie ? 'lie' : ''}"><b>${i === pvmPriv.lie ? '🤥' : '✓'}</b><span>${escAttr(t)}</span></div>`).join('')}</div>
        <p class="hint">En attente des autres joueurs…</p></div>`;
      return;
    }
    app.innerHTML = `${P_LOGO}<div class="card en-phone vm-form">
      <h2>3 affirmations sur toi</h2><p class="hint" style="margin-top:0">Deux vraies, une fausse. Touche 🤥 pour choisir le mensonge.</p>
      ${[0, 1, 2].map(i => `<div class="vm-row"><textarea data-i="${i}" maxlength="140" rows="2" placeholder="Affirmation ${i + 1}">${escAttr(pvmDraft.items[i])}</textarea>
        <button class="vm-lie ${pvmDraft.lie === i ? 'on' : ''}" data-lie="${i}" title="C'est le mensonge">🤥</button></div>`).join('')}
      ${pvmPriv.error ? `<p class="rb-wrong">${escAttr(pvmPriv.error)}</p>` : ''}
      <button class="yellow" id="vmSend" style="width:100%;margin-top:6px">Envoyer</button></div>`;
    app.querySelectorAll('textarea').forEach(t => t.oninput = () => { pvmDraft.items[Number(t.dataset.i)] = t.value; });
    app.querySelectorAll('[data-lie]').forEach(b => b.onclick = () => { pvmDraft.lie = Number(b.dataset.lie); app.querySelectorAll('[data-lie]').forEach(x => x.classList.toggle('on', x === b)); });
    document.getElementById('vmSend').onclick = () => {
      const items = pvmDraft.items.map(s => s.trim());
      if (items.some(s => s.length < 3)) { pvmPriv = { ...pvmPriv, error: 'Remplis les trois affirmations.' }; return pVeritesRender(); }
      if (pvmDraft.lie === null) { pvmPriv = { ...pvmPriv, error: 'Choisis laquelle est le mensonge (🤥).' }; return pVeritesRender(); }
      playerAction('submit', { items, lie: pvmDraft.lie });
    };
  } else if (d.phase === 'vote') {
    if (d.authorId === myId) { app.innerHTML = `${P_LOGO}<div class="card en-phone"><h2>😈 C'est ton tour !</h2><p>Les autres cherchent ton mensonge… Garde ton sérieux !</p></div>`; return; }
    const mine = pvmPriv.phase === 'vote' && pvmPriv.turn === d.turn ? pvmPriv.vote : null;
    app.innerHTML = `${P_LOGO}<div class="card en-phone">
      <div class="ec-time"><i data-hv-bar="${d.deadline}" data-hv-total="${d.voteMs}"></i></div>
      <p class="en-pfr">Le mensonge de ${escAttr(d.authorName)} ?</p>
      <div class="en-btns">${d.items.map((t, i) => `<button class="en-btn ${mine === i ? 'sel' : ''}" data-v="${i}" ${mine !== null && mine !== undefined ? 'disabled' : ''}><b>${i + 1}</b>${escAttr(t)}</button>`).join('')}</div>
      ${mine !== null && mine !== undefined ? '<p class="hint">Vote envoyé</p>' : ''}</div>`;
    app.querySelectorAll('[data-v]').forEach(b => b.onclick = () => { playerAction('vote', { choice: Number(b.dataset.v) }); app.querySelectorAll('[data-v]').forEach(x => x.disabled = true); b.classList.add('sel'); });
  } else if (d.phase === 'reveal') {
    const lie = d.items.find(t => t.lie);
    const me = d.items.find(t => t.voters.includes(myName));
    app.innerHTML = `${P_LOGO}<div class="card en-phone">
      <p class="hint">Le mensonge de ${escAttr(d.authorName)} :</p><p class="en-pfr">🤥 ${escAttr(lie.text)}</p>
      <p style="font-size:1.5rem;font-weight:800">${d.authorId === myId ? (d.fooledCount ? `😈 +${d.authorPoints}` : '🕵️ Démasqué !') : me ? (me.lie ? '✅ +100' : '❌ Berné !') : '⏱️ Pas de vote'}</p></div>`;
  }
}
function pVeritesActivate(data) {
  const key = (x) => x ? `${x.phase}|${x.turn || 0}` : '';
  const same = key(pvmData) === key(data);
  if (data.phase === 'write' && (!pvmData || pvmData.phase !== 'write')) { pvmDraft = { items: ['', '', ''], lie: null }; pvmPriv = {}; }
  pvmData = data;
  if (!same) pVeritesRender();
}
function pVeritesPrivate(data) {
  pvmPriv = data;
  if (pvmData && pvmData.phase === data.phase) pVeritesRender();
}
function pVeritesReveal(data) {
  if (data.phase !== 'end') return;
  const idx = data.ranking.findIndex(r => r.id === myId);
  const r = data.ranking[idx];
  renderWaiting(r ? `Partie terminée<br><small>${idx + 1}e · ${r.found} mensonge${r.found > 1 ? 's' : ''} trouvé${r.found > 1 ? 's' : ''} · ${r.fooled} berné${r.fooled > 1 ? 's' : ''} · ${r.points} pts</small>` : 'Partie terminée !', idx === 0 ? '🏆' : '🤥');
}

// ============================================================
// BUZZER — sur le téléphone : un gros bouton, puis les propositions pour celui qui a buzzé
// ============================================================
let pbzData = null;
let pbzSent = null; // clé de la phase où j'ai déjà agi
function pBuzzerRender() {
  const d = pbzData;
  if (!d) return;
  const L = ['A', 'B', 'C', 'D', 'E', 'F'];
  const head = `${P_LOGO}<p class="hint" style="margin:0 0 4px">🔔 ${d.index} / ${d.total}</p>`;
  const key = `${d.phase}|${d.index}|${(d.locked || []).length}`;
  const iAmLocked = (d.locked || []).some(l => l.id === myId);
  if (d.phase === 'buzz') {
    if (iAmLocked) { app.innerHTML = `${head}<div class="card en-phone"><p class="en-pfr">${escAttr(d.q)}</p><div class="bz-pbtn off">🔒</div><p class="hint">Tu es bloqué pour cette question.</p></div>`; return; }
    const sent = pbzSent === key;
    app.innerHTML = `${head}<div class="card en-phone"><p class="en-pfr">${escAttr(d.q)}</p>
      <button class="bz-pbtn ${sent ? 'sent' : ''}" id="bzBtn" ${sent ? 'disabled' : ''}>${sent ? '…' : 'BUZZ !'}</button>
      <p class="hint">${d.reopened ? 'Raté pour l\'autre : à toi de tenter ta chance !' : 'Le premier qui buzze répond.'}</p></div>`;
    const b = document.getElementById('bzBtn');
    const go = (e) => { e.preventDefault(); if (pbzSent === key) return; pbzSent = key; playerAction('buzz'); if (navigator.vibrate) navigator.vibrate(60); b.classList.add('sent'); b.textContent = '…'; b.disabled = true; };
    b.addEventListener('pointerdown', go);
  } else if (d.phase === 'answer') {
    if (d.activeId !== myId) { app.innerHTML = `${head}<div class="card en-phone"><p class="en-pfr">${escAttr(d.q)}</p><p style="font-size:1.3rem;font-weight:800">🔔 ${escAttr(d.buzzerName)} répond…</p></div>`; return; }
    const sent = pbzSent === key;
    app.innerHTML = `${head}<div class="card en-phone">
      <div class="ec-time"><i data-hv-bar="${d.answerDeadline}" data-hv-total="${d.answerMs}"></i></div>
      <p class="en-pfr">${escAttr(d.q)}</p>
      <div class="en-btns">${d.choices.map((c, i) => `<button class="en-btn" data-c="${i}" ${sent ? 'disabled' : ''}><b>${L[i]}</b>${escAttr(c)}</button>`).join('')}</div></div>`;
    app.querySelectorAll('[data-c]').forEach(b => b.onclick = () => {
      if (pbzSent === key) return;
      pbzSent = key;
      b.classList.add('sel');
      app.querySelectorAll('[data-c]').forEach(x => x.disabled = true);
      playerAction('answer', { choice: Number(b.dataset.c) });
    });
  } else if (d.phase === 'reveal') {
    const mine = (d.tries || []).filter(t => t.id === myId);
    const won = d.winner && d.winner.id === myId;
    app.innerHTML = `${head}<div class="card en-phone">
      <p class="en-pfr sm">✓ ${escAttr(d.choices[d.correct])}</p>
      <p style="font-size:1.5rem;font-weight:800">${won ? '✅ +100' : mine.length ? `❌ ${d.penalty ? '−' + d.penalty : 'Raté'}` : d.winner ? `🏆 ${escAttr(d.winner.name)}` : '😶 Personne'}</p></div>`;
  }
}
function pBuzzerActivate(data) {
  const key = (x) => x ? `${x.phase}|${x.index}|${(x.locked || []).length}|${x.activeId || ''}` : '';
  const same = key(pbzData) === key(data);
  pbzData = data;
  if (!same) pBuzzerRender();
}
function pBuzzerReveal(data) {
  if (data.phase !== 'end') return;
  const idx = data.ranking.findIndex(r => r.id === myId);
  const r = data.ranking[idx];
  renderWaiting(r ? `Buzzer terminé<br><small>${idx + 1}e · ${r.good} juste${r.good > 1 ? 's' : ''} · ${r.points} pts</small>` : 'Partie terminée !', idx === 0 ? '🏆' : '🔔');
}

// ============================================================
// RÉBUS EMOJI — sur le téléphone : 4 choix ou une réponse à taper
// ============================================================
let prbData = null;
let prbPriv = null; // { index, choice, found, tries, left, last, done }
let prbHint = null;
function pRebusRender() {
  const d = prbData;
  if (!d) return;
  const L = ['A', 'B', 'C', 'D'];
  const head = `${P_LOGO}<p class="hint" style="margin:0 0 4px">🧩 ${d.index} / ${d.total}</p>`;
  const me = prbPriv && prbPriv.index === d.index ? prbPriv : {};
  if (d.phase === 'answer') {
    const top = `<div class="ec-time"><i data-hv-bar="${d.deadline}" data-hv-total="${d.answerMs || ''}"></i></div>
      ${HVUi.levelChip(d.level)}<div class="rb-pemoji">${escAttr(d.emoji)}</div><p class="hint" style="margin:0">${escAttr(d.hint || '')}</p>`;
    if (d.mode === 'choix') {
      const mine = me.choice !== undefined && me.choice !== null ? me.choice : null;
      app.innerHTML = `${head}<div class="card en-phone">${top}
        <div class="en-btns">${d.choices.map((c, i) => `<button class="en-btn ${mine === i ? 'sel' : ''}" data-c="${i}" ${mine !== null ? 'disabled' : ''}><b>${L[i]}</b>${escAttr(c)}</button>`).join('')}</div>
        ${mine !== null ? '<p class="hint">Réponse envoyée</p>' : ''}</div>`;
      app.querySelectorAll('[data-c]').forEach(b => b.onclick = () => {
        if (prbPriv && prbPriv.index === d.index && prbPriv.choice !== null && prbPriv.choice !== undefined) return;
        prbPriv = { index: d.index, choice: Number(b.dataset.c) };
        playerAction('answer', { choice: prbPriv.choice });
        pRebusRender();
      });
    } else {
      const hint = prbHint && prbHint.index === d.index ? `<p class="rb-hint">💡 ${escAttr(prbHint.mask)}</p>` : '';
      if (me.found) app.innerHTML = `${head}<div class="card en-phone">${top}<p style="font-size:1.6rem;font-weight:800">✅ Trouvé !</p><p class="hint">« ${escAttr(me.last)} »</p></div>`;
      else if (me.done) app.innerHTML = `${head}<div class="card en-phone">${top}<p style="font-size:1.3rem;font-weight:800">❌ Plus d'essai</p><p class="hint">Réponse à la révélation…</p></div>`;
      else {
        app.innerHTML = `${head}<div class="card en-phone">${top}${hint}
          <form id="rbForm" class="rb-form"><input id="rbIn" type="text" autocomplete="off" autocapitalize="sentences" maxlength="80" placeholder="Ta réponse…"><button class="yellow" type="submit">Valider</button></form>
          ${me.last ? `<p class="rb-wrong">❌ « ${escAttr(me.last)} » : ce n'est pas ça (${me.left} essai${me.left > 1 ? 's' : ''} restant${me.left > 1 ? 's' : ''})</p>` : '<p class="hint">3 essais · les accents et petites fautes sont tolérés</p>'}</div>`;
        const inp = document.getElementById('rbIn');
        document.getElementById('rbForm').onsubmit = (e) => { e.preventDefault(); const v = inp.value.trim(); if (v) playerAction('answer', { text: v }); inp.value = ''; };
        setTimeout(() => inp.focus(), 50);
      }
    }
  } else if (d.phase === 'reveal') {
    const r = d.results.find(x => x.id === myId);
    app.innerHTML = `${head}<div class="card en-phone">
      <div class="rb-pemoji">${escAttr(d.emoji)}</div>
      <p class="en-pfr sm">${escAttr(d.answer)}</p>
      <p style="font-size:1.5rem;font-weight:800">${!r || !r.answered ? '⏱️ Pas trouvé' : r.ok ? `✅ +${r.points}` : '❌ Raté'}</p>
      ${r && r.streak >= 3 ? `<p>🔥 Série de ${r.streak} !</p>` : ''}</div>`;
  }
}
function pRebusActivate(data) {
  const same = prbData && prbData.index === data.index && prbData.phase === data.phase;
  prbData = data;
  if (!same) pRebusRender();
}
function pRebusPrivate(data) {
  prbPriv = { ...(prbPriv && prbPriv.index === data.index ? prbPriv : {}), ...data };
  if (prbData && prbData.index === data.index && prbData.phase === 'answer') pRebusRender();
}
function pRebusUpdate(data) {
  if (data.kind !== 'hint') return;
  prbHint = { index: data.index, mask: data.mask };
  const f = document.getElementById('rbForm');
  if (f && !document.querySelector('.rb-hint')) f.insertAdjacentHTML('beforebegin', `<p class="rb-hint">💡 ${escAttr(data.mask)}</p>`);
}
function pRebusReveal(data) {
  if (data.phase !== 'end') return;
  const idx = data.ranking.findIndex(r => r.id === myId);
  const r = data.ranking[idx];
  renderWaiting(r ? `Rébus Emoji terminé<br><small>${idx + 1}e · ${r.good}/${data.total} trouvés · ${r.points} pts</small>` : 'Partie terminée !', idx === 0 ? '🏆' : '🧩');
}

// ============================================================
// RÉVISIONS FLASH — sur le téléphone : 4 réponses, puis la fiche à retenir
// ============================================================
let prvData = null;
let prvAns = null; // { index, choice }
function pRevisionRender() {
  const d = prvData;
  if (!d) return;
  const L = ['A', 'B', 'C', 'D'];
  const head = `${P_LOGO}<p class="hint" style="margin:0 0 4px">🎓 ${d.index} / ${d.total}</p>`;
  if (d.phase === 'answer') {
    const mine = prvAns && prvAns.index === d.index ? prvAns.choice : null;
    const quoted = d.mode === 'idea' || d.mode === 'example';
    app.innerHTML = `${head}<div class="card en-phone">
      <div class="ec-time"><i data-hv-bar="${d.deadline}" data-hv-total="${d.answerMs || ''}"></i></div>
      ${HVUi.levelChip(d.level)}${d.recall ? ' <span class="hv-lv rv-recall">🔁 Rappel</span>' : ''}
      <p class="hint" style="margin:6px 0 0">${escAttr(d.ask)}</p>
      <p class="en-pfr rv-pprompt">${quoted ? '« ' : ''}${escAttr(d.prompt)}${quoted ? ' »' : ' ?'}</p>
      <div class="en-btns${d.mode === 'concept' ? ' long' : ''}">${d.choices.map((c, i) => `<button class="en-btn ${mine === i ? 'sel' : ''}" data-c="${i}" ${mine !== null ? 'disabled' : ''}><b>${L[i]}</b>${escAttr(c)}</button>`).join('')}</div>
      ${mine !== null ? '<p class="hint">Réponse envoyée</p>' : ''}</div>`;
    app.querySelectorAll('[data-c]').forEach(b => b.onclick = () => {
      if (prvAns && prvAns.index === d.index) return;
      prvAns = { index: d.index, choice: Number(b.dataset.c) };
      playerAction('answer', { choice: prvAns.choice });
      pRevisionRender();
    });
  } else if (d.phase === 'reveal') {
    const me = d.results.find(r => r.id === myId);
    const f = d.fiche;
    app.innerHTML = `${head}<div class="card en-phone">
      <p style="font-size:1.5rem;font-weight:800;margin:0 0 8px">${!me || !me.answered ? '⏱️ Trop tard' : me.ok ? `✅ +${me.points}` : '❌ Raté'}</p>
      <div class="rv-fiche sm">
        <h3 class="rv-fconcept">${escAttr(f.concept)}</h3>
        ${f.author || f.year ? `<p class="rv-fauthor">${escAttr(f.author || '')}${f.author && f.year ? ' · ' : ''}${escAttr(f.year || '')}</p>` : ''}
        <p class="rv-fidea">${escAttr(f.idea)}</p>
        ${f.example ? `<p class="rv-fex">💡 ${escAttr(f.example)}</p>` : ''}
      </div>
      ${d.willReturn ? '<p class="hint">🔁 Cette fiche reviendra plus tard.</p>' : ''}
      ${me && me.streak >= 3 ? `<p>🔥 Série de ${me.streak} !</p>` : ''}</div>`;
  }
}
function pRevisionActivate(data) {
  const same = prvData && prvData.index === data.index && prvData.phase === data.phase;
  prvData = data;
  if (!same) pRevisionRender();
}
function pRevisionPrivate(data) {
  if (data.choice !== null && data.choice !== undefined) prvAns = { index: data.index, choice: data.choice };
  if (prvData && prvData.index === data.index && prvData.phase === 'answer') pRevisionRender();
}
function pRevisionReveal(data) {
  if (data.phase !== 'end') return;
  const idx = data.ranking.findIndex(r => r.id === myId);
  const r = data.ranking[idx];
  if (!r) return renderWaiting('Partie terminée !', '🎓');
  app.innerHTML = `${P_LOGO}<div class="card en-phone">
    <div style="font-size:3rem">${idx === 0 ? '🏆' : '🎓'}</div>
    <h2>Révisions terminées</h2>
    <p>${idx + 1}e · ${r.good}/${data.total} justes · ${r.points} pts</p>
    ${r.missed.length ? `<div class="rv-review sm"><h4>📌 Tes fiches à revoir</h4>${r.missed.map(m => `<div><b>${escAttr(m)}</b></div>`).join('')}</div>` : '<p>🏅 Aucune erreur, bravo !</p>'}
  </div>`;
}

// ============================================================
// SO BRITISH ! — sur le téléphone : 4 boutons A / B / C / D
// ============================================================
let penData = null;
let penAns = null; // { index, choice }
function pEnglishRender() {
  const d = penData;
  if (!d) return;
  const L = ['A', 'B', 'C', 'D'];
  const head = `${P_LOGO}<p class="hint" style="margin:0 0 4px">🎩 ${d.index} / ${d.total}</p>`;
  if (d.phase === 'answer') {
    const mine = penAns && penAns.index === d.index ? penAns.choice : null;
    const left = Math.max(0, d.deadline - Date.now());
    app.innerHTML = `${head}<div class="card en-phone">
      <div class="ec-time"><i data-hv-bar="${d.deadline}" data-hv-total="${d.answerMs || ''}"></i></div>
      ${HVUi.levelChip(d.level)}<p class="en-pfr">« ${escAttr(d.fr)} »</p>
      <div class="en-btns">${d.choices.map((c, i) => `<button class="en-btn ${mine === i ? 'sel' : ''}" data-c="${i}" ${mine !== null ? 'disabled' : ''}><b>${L[i]}</b>${escAttr(c)}</button>`).join('')}</div>
      ${mine !== null ? '<p class="hint">Réponse envoyée</p>' : ''}</div>`;
    app.querySelectorAll('[data-c]').forEach(b => b.onclick = () => {
      if (penAns && penAns.index === d.index) return;
      penAns = { index: d.index, choice: Number(b.dataset.c) };
      playerAction('answer', { choice: penAns.choice });
      pEnglishRender();
    });
  } else if (d.phase === 'reveal') {
    const me = d.results.find(r => r.id === myId);
    const right = d.choices.find(c => c.correct);
    app.innerHTML = `${head}<div class="card en-phone">
      <p style="font-size:1.5rem;font-weight:800">${!me || !me.answered ? '⏱️ Trop tard' : me.ok ? `✅ +${me.points}` : '❌ Raté'}</p>
      <p class="en-pfr sm">${escAttr(right ? right.text : '')}</p>
      ${me && me.streak >= 3 ? `<p>🔥 Série de ${me.streak} !</p>` : ''}</div>`;
  }
}
function pEnglishActivate(data) {
  const same = penData && penData.index === data.index && penData.phase === data.phase;
  penData = data;
  if (!same) pEnglishRender();
}
function pEnglishPrivate(data) {
  if (data.choice !== null && data.choice !== undefined) penAns = { index: data.index, choice: data.choice };
  if (penData && penData.index === data.index && penData.phase === 'answer') pEnglishRender();
}
function pEnglishReveal(data) {
  if (data.phase !== 'end') return;
  const idx = data.ranking.findIndex(r => r.id === myId);
  const r = data.ranking[idx];
  renderWaiting(r ? `So British ! terminé<br><small>${idx + 1}e · ${r.good}/${data.total} justes · ${r.points} pts</small>` : 'Partie terminée !', idx === 0 ? '🏆' : '🎩');
}

// ============================================================
// VRAI OU FAUX ÉCLAIR — sur le téléphone : deux gros boutons
// ============================================================
let pecData = null;
let pecAns = null; // { index, value }
function pEclairRender() {
  const d = pecData;
  if (!d) return;
  const head = `${P_LOGO}<p class="hint" style="margin:0 0 4px">🚦 ${d.index} / ${d.total}</p>`;
  if (d.phase === 'answer') {
    const mine = pecAns && pecAns.index === d.index ? pecAns.value : null;
    const left = Math.max(0, d.deadline - Date.now());
    app.innerHTML = `${head}<div class="card ec-phone">
      <div class="ec-time"><i data-hv-bar="${d.deadline}" data-hv-total="${d.answerMs || ''}"></i></div>
      <p class="ec-pq">${escAttr(d.statement)}</p>
      <div class="ec-btns">
        <button class="ec-btn v ${mine === true ? 'sel' : ''}" data-v="1" ${mine !== null ? 'disabled' : ''}>VRAI</button>
        <button class="ec-btn f ${mine === false ? 'sel' : ''}" data-v="0" ${mine !== null ? 'disabled' : ''}>FAUX</button>
      </div>${mine !== null ? '<p class="hint">Réponse envoyée</p>' : ''}</div>`;
    app.querySelectorAll('[data-v]').forEach(b => b.onclick = () => {
      if (pecAns && pecAns.index === d.index) return;
      pecAns = { index: d.index, value: b.dataset.v === '1' };
      playerAction('answer', { value: pecAns.value });
      pEclairRender();
    });
  } else if (d.phase === 'reveal') {
    const me = d.results.find(r => r.id === myId);
    app.innerHTML = `${head}<div class="card ec-phone">
      <div class="ec-answer sm ${d.correct ? 'v' : 'f'}">${d.correct ? 'VRAI' : 'FAUX'}</div>
      <p style="font-size:1.5rem;font-weight:800">${!me || !me.answered ? '⏱️ Trop tard' : me.ok ? `✅ +${me.points}` : `❌ ${me.points || 0}`}</p>
      ${me && me.streak >= 3 ? `<p>🔥 Série de ${me.streak} !</p>` : ''}</div>`;
  }
}
function pEclairActivate(data) {
  const same = pecData && pecData.index === data.index && pecData.phase === data.phase;
  pecData = data;
  if (!same) pEclairRender();
}
function pEclairPrivate(data) {
  if (data.answer !== null && data.answer !== undefined) pecAns = { index: data.index, value: data.answer };
  if (pecData && pecData.index === data.index && pecData.phase === 'answer') pEclairRender();
}
function pEclairReveal(data) {
  if (data.phase !== 'end') return;
  const idx = data.ranking.findIndex(r => r.id === myId);
  const r = data.ranking[idx];
  renderWaiting(r ? `Vrai ou Faux Éclair terminé !<br><small>${idx + 1}e · ${r.good}/${data.total} justes · ${r.points} pts</small>` : 'Partie terminée !', idx === 0 ? '🏆' : '🚦');
}

// ============================================================
// SONDAGE MAISON — sur le téléphone : voter pour un joueur
// ============================================================
let psoData = null;
let psoVoted = null; // { round, target }
function pSondageRender() {
  const d = psoData;
  if (!d) return;
  const head = `${P_LOGO}<p class="hint" style="margin:0 0 4px">🔥 Question ${d.round} / ${d.totalRounds}</p>`;
  if (d.phase === 'vote') {
    const voted = psoVoted && psoVoted.round === d.round ? d.candidates.find(c => c.id === psoVoted.target) : null;
    app.innerHTML = `${head}<div class="card"><p class="es-mq">${escAttr(d.question)}</p>
      ${voted ? `<p>🗳️ Tu as voté <b>${escAttr(voted.name)}</b></p><p class="hint">Regarde la TV…</p>`
        : `<div class="qda-cands">${d.candidates.map(c => `<button class="secondary" data-t="${c.id}">${escAttr(c.name)}${c.id === myId ? ' (moi)' : ''}</button>`).join('')}</div>`}</div>`;
    app.querySelectorAll('[data-t]').forEach(b => b.onclick = () => {
      psoVoted = { round: d.round, target: b.dataset.t };
      playerAction('vote', { target: b.dataset.t });
      pSondageRender();
    });
  } else if (d.phase === 'reveal') {
    const me = d.gains.find(g => g.id === myId);
    const mine = d.bars.find(b => b.id === myId);
    app.innerHTML = `${head}<div class="card"><p class="hint">${escAttr(d.question)}</p>
      <p style="font-size:1.2rem">${d.winners.length ? `👑 ${d.winners.map(escAttr).join(' & ')}` : 'Aucun vote'}</p>
      <p>${mine && mine.votes ? `Tu as reçu ${mine.votes} vote(s)` : 'Personne n\'a voté pour toi'}</p>
      <p style="font-size:1.4rem;font-weight:800">${me ? `+${me.points} pts` : '0 pt'}</p></div>`;
  }
}
function pSondageActivate(data) {
  const same = psoData && psoData.round === data.round && psoData.phase === data.phase;
  psoData = data;
  if (!same) pSondageRender();
}
function pSondagePrivate(data) {
  psoVoted = data.voted ? { round: data.round, target: data.voted } : (psoVoted && psoVoted.round === data.round ? psoVoted : null);
  if (psoData && psoData.round === data.round && psoData.phase === 'vote') pSondageRender();
}
function pSondageReveal(data) {
  if (data.phase !== 'end') return;
  const idx = data.ranking.findIndex(r => r.id === myId);
  const r = data.ranking[idx];
  renderWaiting(r ? `Sondage Maison terminé !<br><small>${idx + 1}e · 👑 élu·e ${r.elected} fois · ${r.points} pts</small>` : 'Partie terminée !', idx === 0 ? '🏆' : '🔥');
}

// ============================================================
// QUI A DIT ÇA ? — sur le téléphone : répondre en secret, puis deviner l'auteur
// ============================================================
let pqdData = null;
let pqdOwn = null;
let pqdCel = null;   // variante célébrités : { index, voted }   // { prompts:[{id,text,answer}], mine, voted, index }
let pqdTicker = null;
function pqdTick() {
  clearInterval(pqdTicker);
  const tick = () => {
    const els = document.querySelectorAll('[data-qd-deadline]');
    if (!els.length) { clearInterval(pqdTicker); return; }
    els.forEach(el => { el.textContent = `${Math.max(0, Math.ceil((Number(el.dataset.qdDeadline) - Date.now()) / 1000))}s`; });
  };
  tick();
  pqdTicker = setInterval(tick, 500);
}
function pQuiaditRender() {
  const d = pqdData, o = pqdOwn || {};
  if (!d) return;
  const head = `${P_LOGO}<p class="hint" style="margin:0 0 4px">🗣️ Qui a dit ça ?</p>`;
  const timer = `<p class="hint"><span data-qd-deadline="${d.deadline}"></span></p>`;
  if (d.phase === 'cvote') {
    const voted = pqdCel && pqdCel.index === d.index ? pqdCel.voted : null;
    app.innerHTML = `${P_LOGO}<p class="hint" style="margin:0 0 4px">⭐ Citation ${d.index} / ${d.total}</p><div class="card">
      <p class="qda-panswer">« ${escAttr(d.quote)} »</p>
      ${voted ? `<p>✅ Tu as répondu <b>${escAttr(voted)}</b></p><p class="hint">Regarde la TV…</p>`
        : `<p style="font-weight:700;margin:4px 0 8px">Qui a dit ça ?</p><div class="qda-cands">${d.choices.map((c, i) => `<button class="secondary" data-c="${i}">${escAttr(c)}</button>`).join('')}</div>`}${timer}</div>`;
    app.querySelectorAll('[data-c]').forEach(b => b.onclick = () => {
      const choice = d.choices[Number(b.dataset.c)];
      pqdCel = { index: d.index, voted: choice };
      playerAction('guess', { choice });
      pQuiaditRender();
    });
    pqdTick();
    return;
  }
  if (d.phase === 'creveal') {
    const me = d.gains.find(g => g.id === myId);
    const mine = pqdCel && pqdCel.index === d.index ? pqdCel.voted : null;
    app.innerHTML = `${P_LOGO}<p class="hint" style="margin:0 0 4px">⭐ Citation ${d.index} / ${d.total}</p><div class="card">
      <p class="hint">« ${escAttr(d.quote)} »</p>
      <p style="font-size:1.25rem">C'était <b>${escAttr(d.author)}</b></p>
      ${d.source ? `<p class="hint">${escAttr(d.source)}</p>` : ''}
      <p style="font-size:1.4rem;font-weight:800">${me ? `✅ +${me.points} pts` : mine ? `❌ Tu avais dit ${escAttr(mine)}` : '⏱️ Pas de réponse'}</p></div>`;
    return;
  }
  if (d.phase === 'write') {
    const todo = (o.prompts || []).find(q => !q.answer);
    if (!o.prompts) { app.innerHTML = `${head}<div class="card"><p>Chargement…</p></div>`; return; }
    if (!todo) {
      app.innerHTML = `${head}<div class="card"><p>✅ Réponses envoyées !</p>${o.prompts.map(q => `<p class="hint" style="margin:4px 0">${escAttr(q.text)} : <b>${escAttr(q.answer)}</b></p>`).join('')}<p class="hint">En attente des autres…</p>${timer}</div>`;
    } else {
      const n = o.prompts.indexOf(todo) + 1;
      app.innerHTML = `${head}<div class="card"><p class="hint">Question ${n} / ${o.prompts.length} · réponds sincèrement (ou pas !)</p>
        <p class="es-mq">${escAttr(todo.text)}</p>
        <input type="text" id="qdText" maxlength="120" autocomplete="off" placeholder="Ta réponse, en quelques mots">
        <button class="yellow" id="qdSend" style="margin-top:10px">Envoyer</button>
        <p class="hint">Personne ne saura que c'est toi… sauf s'ils devinent !</p>${timer}</div>`;
      const send = () => {
        const t = document.getElementById('qdText').value.trim();
        if (!t) return;
        todo.answer = t;
        playerAction('answer', { promptId: todo.id, text: t });
        pQuiaditRender();
      };
      document.getElementById('qdSend').onclick = send;
      document.getElementById('qdText').onkeydown = (e) => { if (e.key === 'Enter') send(); };
      document.getElementById('qdText').focus();
    }
  } else if (d.phase === 'vote') {
    const quote = `<p class="hint">${escAttr(d.prompt)}</p><p class="qda-panswer">« ${escAttr(d.answer)} »</p>`;
    if (o.index === d.index - 1 && o.mine) {
      app.innerHTML = `${head}<div class="card">${quote}<p>🤫 C'est ta réponse ! Garde ton sérieux…</p>${timer}</div>`;
    } else if (o.index === d.index - 1 && o.voted) {
      const t = d.candidates.find(c => c.id === o.voted);
      app.innerHTML = `${head}<div class="card">${quote}<p>🗳️ Tu as voté <b>${escAttr(t ? t.name : '')}</b></p>${timer}</div>`;
    } else {
      app.innerHTML = `${head}<div class="card">${quote}<p style="font-weight:700">Qui a écrit ça ?</p>
        <div class="qda-cands">${d.candidates.filter(c => c.id !== myId).map(c => `<button class="secondary" data-t="${c.id}">${escAttr(c.name)}</button>`).join('')}</div>${timer}</div>`;
      app.querySelectorAll('[data-t]').forEach(b => b.onclick = () => {
        pqdOwn = { ...o, index: d.index - 1, voted: b.dataset.t };
        playerAction('vote', { target: b.dataset.t });
        pQuiaditRender();
      });
    }
  } else if (d.phase === 'reveal') {
    const me = (d.gains || []).find(g => g.id === myId);
    app.innerHTML = `${head}<div class="card"><p class="hint">${escAttr(d.prompt)}</p><p class="qda-panswer">« ${escAttr(d.answer)} »</p>
      <p style="font-size:1.2rem">C'était <b>${escAttr(d.authorName)}</b> ${d.authorId === myId ? '(toi !)' : ''}</p>
      <p style="font-size:1.4rem;font-weight:800">${me ? `+${me.points} pts` : '0 pt'}</p></div>`;
  }
  pqdTick();
}
function pQuiaditActivate(data) {
  if (data.variant === 'celebre') {
    const same = pqdData && pqdData.index === data.index && pqdData.phase === data.phase;
    pqdData = data;
    if (!same) pQuiaditRender();
    return;
  }
  const typing = pqdData && pqdData.phase === 'write' && data.phase === 'write' && document.getElementById('qdText');
  pqdData = data;
  if (!typing) pQuiaditRender();
}
function pQuiaditPrivate(data) {
  if (data.phase === 'cvote') {
    pqdCel = data.voted ? { index: data.index, voted: data.voted } : (pqdCel && pqdCel.index === data.index ? pqdCel : null);
    if (pqdData && pqdData.phase === 'cvote' && pqdData.index === data.index) pQuiaditRender();
    return;
  }
  const typing = document.getElementById('qdText') && document.getElementById('qdText').value.trim();
  pqdOwn = data;
  if (pqdData && !typing) pQuiaditRender();
}
function pQuiaditReveal(data) {
  if (data.phase !== 'end') return;
  clearInterval(pqdTicker);
  const idx = data.ranking.findIndex(r => r.id === myId);
  const r = data.ranking[idx];
  renderWaiting(r ? `Qui a dit ça ? terminé !<br><small>${idx + 1}e · ${data.variant === 'celebre' ? '⭐' : '🕵️'} ${r.found} bien deviné(s) · ${r.points} pts</small>` : 'Partie terminée !', idx === 0 ? '🏆' : '🗣️');
}

// ============================================================
// FRISE EXPRESS — sur le téléphone : toucher les cartes dans l'ordre chronologique
// ============================================================
let pfrData = null;
let pfrOrder = [];   // ids des cartes déjà placées, du plus ancien au plus récent
let pfrSent = null;  // { round, order } une fois envoyé
let pfrTicker = null;
function pfrTick() {
  clearInterval(pfrTicker);
  const tick = () => {
    const els = document.querySelectorAll('[data-fr-deadline]');
    if (!els.length) { clearInterval(pfrTicker); return; }
    els.forEach(el => { el.textContent = `${Math.max(0, Math.ceil((Number(el.dataset.frDeadline) - Date.now()) / 1000))}s`; });
  };
  tick();
  pfrTicker = setInterval(tick, 500);
}
function pFriseRender() {
  const d = pfrData;
  if (!d) return;
  const head = `${P_LOGO}<p class="hint" style="margin:0 0 4px">📅 Manche ${d.round} / ${d.totalRounds}</p>`;
  if (d.phase === 'reveal') {
    const me = d.results.find(r => r.id === myId);
    const yr = (y) => (y < 0 ? `${-y} av. J.-C.` : y);
    app.innerHTML = `${head}<div class="card"><div class="fr-mline">${d.cards.map((c, i) => {
      const ok = me && me.order && me.order[i] === c.id;
      return `<div class="fr-mitem ${me && me.order ? (ok ? 'ok' : 'ko') : ''}"><b>${yr(c.year)}</b><span>${escAttr(c.label)}</span></div>`;
    }).join('')}</div>
      <p style="font-size:1.3rem;font-weight:800">${me && me.answered ? `${me.correct}/${d.total} bien placées · +${me.points} pts` : 'Pas de frise envoyée'}</p></div>`;
    return;
  }
  const label = (id) => (d.cards.find(c => c.id === id) || {}).label || '';
  if (pfrSent && pfrSent.round === d.round) {
    app.innerHTML = `${head}<div class="card"><p>✅ Frise envoyée :</p><ol class="fr-sent">${pfrSent.order.map(id => `<li>${escAttr(label(id))}</li>`).join('')}</ol>
      <p class="hint">En attente des autres… <span data-fr-deadline="${d.deadline}"></span></p></div>`;
    pfrTick();
    return;
  }
  pfrOrder = pfrOrder.filter(id => d.cards.some(c => c.id === id));
  const left = d.cards.filter(c => !pfrOrder.includes(c.id));
  app.innerHTML = `${head}<div class="card">
      <p class="hint" style="margin:0">⬆️ Plus ancien</p>
      <div class="fr-slots">${d.cards.map((_, i) => {
        const id = pfrOrder[i];
        return id ? `<button class="fr-slot full" data-rm="${id}"><i>${i + 1}</i>${escAttr(label(id))}</button>` : `<div class="fr-slot"><i>${i + 1}</i></div>`;
      }).join('')}</div>
      <p class="hint" style="margin:0 0 8px">⬇️ Plus récent</p>
      ${left.length ? `<p style="font-weight:700;margin:4px 0">Touche les cartes dans l'ordre :</p><div class="fr-left">${left.map(c => `<button class="fr-pick" data-add="${c.id}">${escAttr(c.label)}</button>`).join('')}</div>` : ''}
      <div class="toolbar" style="justify-content:center;margin-top:10px">
        <button class="secondary" id="frReset" ${pfrOrder.length ? '' : 'disabled'}>Recommencer</button>
        <button class="yellow" id="frSend" ${left.length ? 'disabled' : ''}>Valider</button></div>
      <p class="hint"><span data-fr-deadline="${d.deadline}"></span></p></div>`;
  app.querySelectorAll('[data-add]').forEach(b => b.onclick = () => { pfrOrder.push(b.dataset.add); pFriseRender(); });
  app.querySelectorAll('[data-rm]').forEach(b => b.onclick = () => { pfrOrder = pfrOrder.filter(x => x !== b.dataset.rm); pFriseRender(); });
  document.getElementById('frReset').onclick = () => { pfrOrder = []; pFriseRender(); };
  document.getElementById('frSend').onclick = () => {
    if (pfrOrder.length !== d.cards.length) return;
    pfrSent = { round: d.round, order: pfrOrder.slice() };
    playerAction('order', { order: pfrOrder.slice() });
    pFriseRender();
  };
  pfrTick();
}
function pFriseActivate(data) {
  if (!pfrData || pfrData.round !== data.round) pfrOrder = [];
  const same = pfrData && pfrData.round === data.round && pfrData.phase === data.phase;
  pfrData = data;
  if (!same || !pfrOrder.length) pFriseRender();
}
function pFrisePrivate(data) {
  if (data.sent) pfrSent = { round: data.round, order: data.sent };
  else if (pfrSent && pfrSent.round === data.round) pfrSent = null;
  if (pfrData && pfrData.round === data.round && pfrData.phase === 'order' && data.sent) pFriseRender();
}
function pFriseReveal(data) {
  if (data.phase !== 'end') return;
  clearInterval(pfrTicker);
  const idx = data.ranking.findIndex(r => r.id === myId);
  const r = data.ranking[idx];
  renderWaiting(r ? `Frise Express terminé !<br><small>${idx + 1}e · ${r.perfect} frise(s) parfaite(s) · ${r.points} pts</small>` : 'Frise Express terminé !', idx === 0 ? '🏆' : '📅');
}

// ============================================================
// QUATRE À QUATRE — sur le téléphone : sélectionner 4 mots liés et valider
// ============================================================
let pq4Data = null;  // écran public
let pq4Own = null;   // état personnel (mots restants, groupes trouvés, erreurs)
let pq4Sel = [];
let pq4Ticker = null;
function pq4Tick() {
  clearInterval(pq4Ticker);
  const tick = () => {
    const els = document.querySelectorAll('[data-q4-deadline]');
    if (!els.length) { clearInterval(pq4Ticker); return; }
    els.forEach(el => { el.textContent = `${Math.max(0, Math.ceil((Number(el.dataset.q4Deadline) - Date.now()) / 1000))}s`; });
  };
  tick();
  pq4Ticker = setInterval(tick, 500);
}
function pQuatreRender(flash) {
  const d = pq4Data, o = pq4Own;
  if (!d) return;
  const head = `${P_LOGO}<p class="hint" style="margin:0 0 4px">🔗 Grille ${d.round} / ${d.totalRounds}</p>`;
  const bands = (groups) => groups.map(g => `<div class="q4-group lv${g.level} sm"><b>${escAttr(g.label)}</b><span>${g.words.map(escAttr).join(' · ')}</span></div>`).join('');
  if (d.phase === 'reveal') {
    const me = d.results.find(r => r.id === myId);
    app.innerHTML = `${head}<div class="card"><div class="q4-groups">${bands(d.groups)}</div>
      <p style="font-size:1.3rem;font-weight:800">${me ? `${me.found}/4 groupes · +${me.points} pts` : ''}</p></div>`;
    return;
  }
  if (!o || o.round !== d.round) { app.innerHTML = `${head}<div class="card"><p>Chargement de la grille…</p></div>`; return; }
  const miss = `<div class="q4-miss big">${Array.from({ length: o.maxMistakes }, (_, i) => `<em class="${i < o.mistakes ? 'on' : ''}"></em>`).join('')}</div>`;
  if (o.done) {
    app.innerHTML = `${head}<div class="card"><div class="q4-groups">${bands(o.found)}</div>
      <p>${o.found.length === 4 ? '🎉 Grille terminée !' : '😬 Plus d\'essais…'}</p><p class="hint">Les autres cherchent encore. <span data-q4-deadline="${d.deadline}"></span></p></div>`;
    pq4Tick();
    return;
  }
  pq4Sel = pq4Sel.filter(w => o.remaining.includes(w));
  const msg = flash ? { ok: `✅ ${escAttr(flash.label || '')}`, near: '🤏 Presque : 3 sur 4 !', ko: '❌ Raté', already: '🔁 Déjà essayé' }[flash.result] : '';
  app.innerHTML = `${head}<div class="card q4-phone">
      <div class="q4-groups">${bands(o.found)}</div>
      <div class="q4-pgrid">${o.remaining.map(w => `<button class="q4-tile ${pq4Sel.includes(w) ? 'sel' : ''} ${w.length >= 11 ? 'xl' : w.length >= 8 ? 'l' : ''}" data-w="${escAttr(w)}">${escAttr(w)}</button>`).join('')}</div>
      <p class="q4-flash ${flash ? flash.result : ''}">${msg || '&nbsp;'}</p>
      ${miss}
      <div class="toolbar" style="justify-content:center;gap:8px">
        <button class="secondary" id="q4Shuffle">🔀</button>
        <button class="secondary" id="q4Clear">Effacer</button>
        <button class="yellow" id="q4Go" ${pq4Sel.length === 4 ? '' : 'disabled'}>Valider</button>
      </div>
      <p class="hint"><span data-q4-deadline="${d.deadline}"></span></p></div>`;
  app.querySelectorAll('.q4-tile').forEach(b => b.onclick = () => {
    const w = b.dataset.w;
    if (pq4Sel.includes(w)) pq4Sel = pq4Sel.filter(x => x !== w);
    else if (pq4Sel.length < 4) pq4Sel.push(w);
    b.classList.toggle('sel', pq4Sel.includes(w));
    document.getElementById('q4Go').disabled = pq4Sel.length !== 4;
  });
  document.getElementById('q4Shuffle').onclick = () => { o.remaining = o.remaining.slice().sort(() => Math.random() - 0.5); pQuatreRender(); };
  document.getElementById('q4Clear').onclick = () => { pq4Sel = []; pQuatreRender(); };
  document.getElementById('q4Go').onclick = () => {
    if (pq4Sel.length !== 4) return;
    document.getElementById('q4Go').disabled = true;
    playerAction('guess', { words: pq4Sel.slice() });
  };
  pq4Tick();
}
function pQuatreActivate(data) {
  const sameRound = pq4Data && pq4Data.round === data.round && pq4Data.phase === data.phase;
  pq4Data = data;
  if (!sameRound) pq4Sel = [];
  pQuatreRender();
}
function pQuatrePrivate(data) {
  const last = data.last;
  pq4Own = data;
  if (last && last.result !== 'already') pq4Sel = last.result === 'ok' ? [] : pq4Sel;
  if (pq4Data) pQuatreRender(last);
  if (last && navigator.vibrate) navigator.vibrate(last.result === 'ok' ? 40 : [30, 40, 30]);
}
function pQuatreReveal(data) {
  if (data.phase !== 'end') return;
  clearInterval(pq4Ticker);
  const idx = data.ranking.findIndex(r => r.id === myId);
  const r = data.ranking[idx];
  renderWaiting(r ? `Quatre à Quatre terminé !<br><small>${idx + 1}e · ${r.groups} groupe(s) trouvé(s) · ${r.points} pts</small>` : 'Quatre à Quatre terminé !', idx === 0 ? '🏆' : '🔗');
}

// ============================================================
// QUIZ DUEL
// ============================================================
let qzMyTeamId = null;
// Ce que ce téléphone a déjà choisi / envoyé pour l'écran en cours : un écran renvoyé à
// l'identique (reconnexion après une mise en veille, changement de Wi-Fi…) ne doit ni effacer
// la sélection en cours ni redemander une réponse déjà envoyée.
// Gardé aussi dans sessionStorage : sur mobile, un onglet en arrière-plan est souvent rechargé.
const QZ_DONE_KEY = 'hvlt_qz_done';
let qzDone = (() => { try { return JSON.parse(sessionStorage.getItem(QZ_DONE_KEY) || 'null') || { key: null }; } catch { return { key: null }; } })();
function setQzDone(v) { qzDone = v; try { sessionStorage.setItem(QZ_DONE_KEY, JSON.stringify(v)); } catch { /* navigation privée */ } }
let qzDraftSel = { key: null, set: new Set() };

function pQuizduelActivate(data) {
  if (data.phase === 'teams') {
    const myTeam = data.teams.find(t => (t.memberIds ? t.memberIds.includes(myId) : t.members.includes(myName)));
    qzMyTeamId = myTeam ? myTeam.id : null;
    renderWaiting(myTeam ? `Tu es dans "${myTeam.name}" ! En attente du lancement…` : 'En attente du lancement…', '👥');
  } else if (data.phase === 'draft') {
    renderQzDraft(data);
  } else if (data.phase === 'pick') {
    const canPick = data.teamMode
      ? (data.pickerMemberIds ? data.pickerMemberIds.includes(myId) : data.pickerTeamId === qzMyTeamId)
      : data.pickerId === myId;
    if (data.teamMode && data.pickerMemberIds && data.pickerMemberIds.includes(myId)) qzMyTeamId = data.pickerTeamId;
    if (canPick && qzDone.key === `pick|${data.round}|${data.deadline}`) renderWaiting('Thème envoyé !', '👀');
    else if (canPick) renderQzPick(data);
    else renderWaiting(`${data.teamMode ? data.pickerTeamName : data.pickerName} choisit un thème…`, '🤔');
  } else if (data.phase === 'question') {
    renderQzQuestion(data);
  } else if (data.phase === 'results') {
    const mine = data.gains.find(g => g.id === myId);
    const myTeam = data.teams && data.teams.find(t => t.id === qzMyTeamId);
    const medal = (r) => (r === 1 ? '🥇' : r === 2 ? '🥈' : r === 3 ? '🥉' : '📊');
    let msg = mine ? `${data.isFinal ? 'Classement final' : 'Podium de la manche'} : <b>${mine.rank === 1 ? '1er' : mine.rank + 'e'}</b> sur ${data.gains.length}<br>Total : ${mine.total} pts${mine.gained ? ` (+${mine.gained})` : ''}` : 'Résultats de la manche';
    if (myTeam) msg += `<br>${escAttr(myTeam.name)} : ${myTeam.rank === 1 ? '1re' : myTeam.rank + 'e'} · ${myTeam.score} pts`;
    renderWaiting(msg, medal(mine && mine.rank));
  }
}

function renderQzDraft(data) {
  const key = `draft|${data.deadline}`;
  if (qzDone.key === key) { renderWaiting('Choix envoyé ! En attente des autres…', '👀'); return; }
  if (qzDraftSel.key !== key) qzDraftSel = { key, set: new Set() };
  app.innerHTML = `
    <div class="logo small"><span class="hv-mark"><b>HV</b></span><span class="hv-word"><strong>HVLT</strong><small>Party</small></span></div>
    <div class="card">
      <p style="font-size:1.15rem">Choisis ${data.themesPerPlayer} thème(s) que tu aimerais jouer :</p>
      <div id="qzThemeList"></div>
      <button id="qzSendThemesBtn" class="green" disabled>Valider</button>
    </div>`;
  const wrap = document.getElementById('qzThemeList');
  const selected = qzDraftSel.set; // conservée si l'écran est redessiné
  const btn = document.getElementById('qzSendThemesBtn');
  const label = () => { btn.disabled = selected.size === 0; btn.textContent = `Valider (${selected.size}/${data.themesPerPlayer})`; };
  data.allThemes.forEach(theme => {
    const div = document.createElement('div');
    div.className = 'answer-card';
    div.style.margin = '8px auto'; div.style.maxWidth = '100%'; div.style.fontSize = '1rem';
    div.textContent = `${(data.icons && data.icons[theme]) || ''} ${theme}`.trim();
    if (selected.has(theme)) div.classList.add('chosen');
    div.onclick = () => {
      if (selected.has(theme)) { selected.delete(theme); div.classList.remove('chosen'); }
      else {
        if (selected.size >= data.themesPerPlayer) return;
        selected.add(theme); div.classList.add('chosen');
      }
      label();
    };
    wrap.appendChild(div);
  });
  if (selected.size) label();
  btn.onclick = () => {
    setQzDone({ key });
    playerAction('pickThemes', { themes: [...selected] });
    renderWaiting('Choix envoyé ! En attente des autres…', '👀');
  };
}

function renderQzPick(data) {
  app.innerHTML = `
    <div class="logo small"><span class="hv-mark"><b>HV</b></span><span class="hv-word"><strong>HVLT</strong><small>Party</small></span></div>
    <div class="card">
      <p style="font-size:1.15rem">🎯 C'est à ${data.teamMode ? 'ton équipe' : 'toi'} de choisir le thème :</p>
      <div id="qzPickList"></div>
    </div>`;
  const wrap = document.getElementById('qzPickList');
  let chosen = false;
  data.options.forEach(theme => {
    const div = document.createElement('div');
    div.className = 'answer-card';
    div.style.margin = '10px auto'; div.style.maxWidth = '100%';
    div.className = 'answer-card theme-card';
    div.innerHTML = `<span class="theme-ico">${(data.icons && data.icons[theme]) || '❓'}</span>${escAttr(theme)}`;
    div.onclick = () => {
      if (chosen) return;
      chosen = true;
      setQzDone({ key: `pick|${data.round}|${data.deadline}` });
      playerAction('chooseTheme', { theme });
      renderWaiting('Thème envoyé !', '👀');
    };
    wrap.appendChild(div);
  });
}

// Le dernier joueur à répondre déclenche la révélation tout de suite : son écran "Réponse envoyée"
// (affiché 300 ms plus tard) ne doit pas recouvrir le résultat.
let qzWaitTimer = null;

function renderQzQuestion(data) {
  const v = data.view || { type: 'qcm', choices: data.choices };
  const label = v.type !== 'qcm' ? v.typeLabel : v.multiple ? 'Plusieurs bonnes réponses' : '';
  app.innerHTML = `
    <div class="logo small"><span class="hv-mark"><b>HV</b></span><span class="hv-word"><strong>HVLT</strong><small>Party</small></span></div>
    <div class="card">
      <p class="hint">${data.themeIcon || ''} ${data.themeName} — Question ${data.questionIndex + 1}/${data.totalQuestions}${label ? ` · ${label}` : ''} ${HVUi.levelChip(!!data.hard)}</p>
      <div class="prompt-box">${data.question}</div>
      <div id="qzOpts"></div>
    </div>`;
  const wrap = document.getElementById('qzOpts');
  let answered = false;
  const keepCards = v.type === 'qcm' || v.type === 'vrai_faux';
  qzScreen = { type: v.type, keepCards };
  const qKey = `q|${data.round}|${data.questionIndex}|${data.deadline}`;
  const already = qzDone.key === qKey ? qzDone.submission : null;
  if (already && !keepCards) { renderWaiting('Réponse envoyée ! En attente…', '⚡'); return; }
  const send = (submission) => {
    if (answered) return;
    answered = true;
    setQzDone({ key: qKey, submission });
    playerAction('answer', submission);
    if (keepCards) {
      [...wrap.querySelectorAll('.answer-card')].forEach(el => el.classList.add('disabled'));
      [...wrap.querySelectorAll('button')].forEach(el => el.remove());
      wrap.insertAdjacentHTML('afterend', '<p class="hint" id="qzSent">⚡ Réponse envoyée ! Correction dans un instant…</p>');
    } else {
      qzWaitTimer = setTimeout(() => renderWaiting('Réponse envoyée ! En attente…', '⚡'), 300);
    }
  };
  const validateBtn = (onClick, disabled) => {
    const b = document.createElement('button');
    b.className = 'green';
    b.textContent = 'Valider';
    b.disabled = !!disabled;
    b.onclick = onClick;
    wrap.appendChild(b);
    return b;
  };
  const card = (text, i) => {
    const div = document.createElement('div');
    div.className = 'answer-card';
    if (i !== undefined) div.dataset.idx = i;
    div.style.margin = '10px auto'; div.style.maxWidth = '100%';
    div.textContent = text;
    return div;
  };

  if ((v.type === 'qcm' && !v.multiple) || v.type === 'vrai_faux') {
    // Un appui = réponse envoyée (comportement historique)
    v.choices.forEach((c, i) => {
      const div = card(v.type === 'qcm' ? `${String.fromCharCode(65 + i)}. ${c}` : c, i);
      div.onclick = () => {
        if (answered) return;
        [...wrap.children].forEach(el => el.classList.add('disabled'));
        div.classList.add('chosen');
        send({ choice: i });
      };
      wrap.appendChild(div);
    });
    if (already) { // écran redessiné après l'envoi : on remontre la réponse choisie, sans renvoyer
      answered = true;
      [...wrap.children].forEach(el => el.classList.add('disabled'));
      const mine = wrap.querySelector(`[data-idx="${already.choice}"]`);
      if (mine) mine.classList.add('chosen');
      wrap.insertAdjacentHTML('afterend', '<p class="hint" id="qzSent">⚡ Réponse envoyée ! Correction dans un instant…</p>');
    }
  } else if (v.type === 'qcm') {
    // Plusieurs bonnes réponses : on coche puis on valide
    const selected = new Set();
    let btn;
    v.choices.forEach((c, i) => {
      const div = card(`${String.fromCharCode(65 + i)}. ${c}`, i);
      div.onclick = () => {
        if (answered) return;
        if (selected.has(i)) { selected.delete(i); div.classList.remove('chosen'); } else { selected.add(i); div.classList.add('chosen'); }
        btn.disabled = !selected.size;
      };
      wrap.appendChild(div);
    });
    btn = validateBtn(() => send({ choices: [...selected] }), true);
    if (already) {
      answered = true;
      (already.choices || []).forEach(i => { const el = wrap.querySelector(`[data-idx="${i}"]`); if (el) el.classList.add('chosen'); });
      [...wrap.querySelectorAll('.answer-card')].forEach(el => el.classList.add('disabled'));
      btn.remove();
      wrap.insertAdjacentHTML('afterend', '<p class="hint" id="qzSent">⚡ Réponse envoyée ! Correction dans un instant…</p>');
    }
  } else if (v.type === 'texte_libre') {
    wrap.innerHTML = `<input type="text" id="qzText" class="qz-text-input" maxlength="200" placeholder="Ta réponse" autocomplete="off">`;
    const input = document.getElementById('qzText');
    const btn = validateBtn(() => input.value.trim() && send({ text: input.value }), true);
    input.oninput = () => { btn.disabled = !input.value.trim(); };
    input.onkeydown = (e) => { if (e.key === 'Enter' && input.value.trim()) send({ text: input.value }); };
    input.focus();
  } else if (v.type === 'curseur') {
    const mid = v.min + Math.round((v.max - v.min) / 2 / v.step) * v.step;
    wrap.innerHTML = `
      <div class="qz-slider-value"><span id="qzVal">${mid}</span>${v.unit ? ' ' + escAttr(v.unit) : ''}</div>
      <input type="range" id="qzRange" class="qz-slider" min="${v.min}" max="${v.max}" step="${v.step}" value="${mid}">
      <div class="hint" style="display:flex;justify-content:space-between"><span>${v.min}</span><span>${v.max}</span></div>`;
    const range = document.getElementById('qzRange');
    range.oninput = () => { document.getElementById('qzVal').textContent = range.value; };
    validateBtn(() => send({ value: Number(range.value) }));
  } else if (v.type === 'puzzle') {
    // Réordonner avec des flèches (plus fiable que le glisser-déposer sur mobile)
    const order = [...v.items];
    const list = document.createElement('div');
    wrap.appendChild(list);
    const draw = () => {
      list.innerHTML = '';
      order.forEach((it, i) => {
        const row = document.createElement('div');
        row.className = 'qz-order-row';
        row.innerHTML = `<button class="secondary" ${i === 0 ? 'disabled' : ''}>▲</button><div class="answer-card"></div><button class="secondary" ${i === order.length - 1 ? 'disabled' : ''}>▼</button>`;
        row.querySelector('.answer-card').textContent = `${i + 1}. ${it.text}`;
        const [up, down] = row.querySelectorAll('button');
        up.onclick = () => { [order[i - 1], order[i]] = [order[i], order[i - 1]]; draw(); };
        down.onclick = () => { [order[i + 1], order[i]] = [order[i], order[i + 1]]; draw(); };
        list.appendChild(row);
      });
    };
    draw();
    validateBtn(() => send({ order: order.map(it => it.id) }));
  } else if (v.type === 'association') {
    const opts = `<option value="">— choisir —</option>` + v.rights.map(r => `<option value="${escAttr(r.id)}">${escAttr(r.text)}</option>`).join('');
    v.lefts.forEach(l => {
      const row = document.createElement('div');
      row.className = 'qz-pair-row';
      row.innerHTML = `<span></span><select data-left="${escAttr(l.id)}">${opts}</select>`;
      row.querySelector('span').textContent = l.text;
      wrap.appendChild(row);
    });
    const selects = [...wrap.querySelectorAll('select')];
    const btn = validateBtn(() => send({ pairs: selects.map(sel => ({ leftId: sel.dataset.left, rightId: sel.value })) }), true);
    selects.forEach(sel => { sel.onchange = () => { btn.disabled = selects.some(x => !x.value); }; });
  }
}

let qzScreen = null; // écran de question affiché : { type, keepCards }

function pQuizduelReveal(data) {
  clearTimeout(qzWaitTimer);
  const mine = data.results.find(r => r.id === myId);
  let msg = 'Résultats…', icon = '👀';
  if (mine && mine.correct) { msg = `✅ Bonne réponse ! +${mine.points} pts`; icon = '🎉'; }
  else if (mine && mine.partial) { msg = `🟡 Presque ! +${mine.points} pts`; icon = '👍'; }
  else if (mine) msg = mine.answered ? '❌ Mauvaise réponse !' : '⌛ Pas de réponse';
  const good = data.correctIndexes || [];
  const wrap = document.getElementById('qzOpts');
  const cards = wrap ? [...wrap.querySelectorAll('.answer-card[data-idx]')] : [];
  if (qzScreen && qzScreen.keepCards && cards.length) {
    // On colore les cases sur place : la bonne en vert, mon mauvais choix en rouge.
    const picks = mine ? (mine.choices || (Number.isInteger(mine.choice) ? [mine.choice] : [])) : [];
    cards.forEach(el => {
      const i = Number(el.dataset.idx);
      el.classList.remove('disabled', 'chosen');
      if (good.includes(i)) el.classList.add('is-right');
      else if (picks.includes(i)) el.classList.add('is-wrong');
      else el.classList.add('is-dim');
      if (picks.includes(i)) el.insertAdjacentHTML('afterbegin', '<span class="ac-tag">Ton choix</span>');
    });
    const sent = document.getElementById('qzSent');
    if (sent) sent.remove();
    wrap.insertAdjacentHTML('afterend', `<p class="qz-verdict ${mine && mine.correct ? 'ok' : mine && mine.partial ? 'mid' : 'ko'}">${msg}</p>`);
  } else {
    if (mine && !mine.correct && data.answerDisplay) msg += `<br><span class="hint">Réponse : ${escAttr(data.answerDisplay)}</span>`;
    renderWaiting(msg, icon);
  }
  qzScreen = null;
  const card = app.querySelector('.card');
  if (card && data.explication) card.insertAdjacentHTML('beforeend', `<div class="qz-explain"><b>💡 Le savais-tu ?</b>${escAttr(data.explication)}</div>`);
  if (data.questionVotes && mine) renderQuestionVote();
}

// Avis facultatif sur la question qui vient d'être corrigée (si l'hôte l'a activé).
function renderQuestionVote() {
  const card = app.querySelector('.card');
  if (!card) return;
  const box = document.createElement('div');
  box.className = 'qz-vote';
  box.innerHTML = `<p class="hint" style="margin:14px 0 8px">Cette question était… <span style="opacity:.7">(facultatif)</span></p>
    <div style="display:flex;gap:10px;justify-content:center">
      <button class="green" data-v="1" style="flex:1;max-width:170px">👍 Bonne</button>
      <button class="secondary" data-v="-1" style="flex:1;max-width:170px">👎 À revoir</button></div>`;
  card.appendChild(box);
  box.querySelectorAll('button').forEach(b => b.onclick = () => {
    const v = Number(b.dataset.v);
    playerAction('rateQuestion', { value: v });
    box.querySelectorAll('button').forEach(x => { x.style.opacity = x === b ? '1' : '.4'; });
    box.querySelector('p').textContent = v === 1 ? 'Merci ! Question notée 👍' : 'Merci ! Question signalée 👎';
  });
}

// ============================================================
// TÊTE EN L'AIR (Heads Up)
// ============================================================
function pHeadsupActivate(data) {
  if (data.phase === 'ready') {
    renderWaiting('L\'hôte va lancer les tours…', '⏳');
  } else if (data.phase === 'collect') {
    app.innerHTML = `
      <div class="logo small"><span class="hv-mark"><b>HV</b></span><span class="hv-word"><strong>HVLT</strong><small>Party</small></span></div>
      <div class="card">
        <p style="font-size:1.15rem">Propose 1 à 2 noms (célébrités, persos, potes...) qui seront devinés pendant le jeu !</p>
        <div class="name-input-row"><input type="text" id="n1" placeholder="Nom 1" maxlength="40"></div>
        <div class="name-input-row"><input type="text" id="n2" placeholder="Nom 2 (optionnel)" maxlength="40"></div>
        <button id="sendNamesBtn" class="green">Envoyer</button>
      </div>`;
    document.getElementById('sendNamesBtn').onclick = () => {
      const n1 = document.getElementById('n1').value.trim();
      const n2 = document.getElementById('n2').value.trim();
      playerAction('submitNames', { names: [n1, n2].filter(Boolean) });
      renderWaiting('Merci ! En attente des autres…', '📝');
    };
  } else if (data.phase === 'turn') {
    if (data.currentPlayerId === myId) {
      renderWaiting('Tiens ton téléphone sur ton front, écran vers les autres ! Ne regarde pas 👀', '🤳');
    } else {
      renderWaiting(`Aide ${data.currentPlayerName} à deviner à l'oral !`, '🗣️');
    }
  }
}
function pHeadsupPrivate(data) {
  app.innerHTML = `
    <div id="app-huword" style="min-height:100vh;display:flex;align-items:center;justify-content:center;background:var(--pink)">
      <div class="big-word" style="font-size:4rem">${data.word}</div>
    </div>`;
}
function pHeadsupUpdate(data) {
  if (data.kind === 'turnEnded') renderWaiting('Tour terminé ! Regarde l\'écran pour les scores.', '🏁');
}

// ============================================================
// DESSINE & PASSE (Telestrations)
// ============================================================
function pDrawchainActivate() {
  renderWaiting('Regarde ta tâche…', '🎨');
}
function pDrawchainPrivate(data) {
  if (data.taskType === 'draw') renderDrawTask(data.input, data.inputType);
  else renderGuessTask(data.input);
}

function renderDrawTask(word) {
  app.innerHTML = `
    <div class="logo small"><span class="hv-mark"><b>HV</b></span><span class="hv-word"><strong>HVLT</strong><small>Party</small></span></div>
    <div class="card">
      <div class="prompt-box">🎨 Dessine : ${word}</div>
      <canvas id="dcCanvas" class="draw-canvas" width="500" height="500"></canvas>
      <div class="draw-toolbar">
        <button id="dcClear" class="secondary">🧹 Effacer</button>
        <button id="dcSend" class="green">Envoyer ✅</button>
      </div>
    </div>`;
  setupCanvas();
}

function renderGuessTask(imgData) {
  app.innerHTML = `
    <div class="logo small"><span class="hv-mark"><b>HV</b></span><span class="hv-word"><strong>HVLT</strong><small>Party</small></span></div>
    <div class="card">
      <p class="hint">Devine ce que ce dessin représente :</p>
      <img src="${imgData}" style="width:100%;border-radius:14px;background:white;margin:10px 0">
      <input type="text" id="dcGuess" placeholder="Ta réponse…" maxlength="40">
      <button id="dcGuessSend" class="green">Envoyer ✅</button>
    </div>`;
  document.getElementById('dcGuessSend').onclick = () => {
    const text = document.getElementById('dcGuess').value.trim();
    if (!text) return;
    playerAction('submit', { content: text });
    renderWaiting('Réponse envoyée ! En attente des autres…', '👀');
  };
}

function setupCanvas() {
  const canvas = document.getElementById('dcCanvas');
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = 'white'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.lineWidth = 8; ctx.lineCap = 'round'; ctx.strokeStyle = '#241a4b';
  let drawing = false, lastX = 0, lastY = 0;

  function pos(e) {
    const rect = canvas.getBoundingClientRect();
    const t = e.touches ? e.touches[0] : e;
    return { x: (t.clientX - rect.left) * (canvas.width / rect.width), y: (t.clientY - rect.top) * (canvas.height / rect.height) };
  }
  function start(e) { drawing = true; const p = pos(e); lastX = p.x; lastY = p.y; e.preventDefault(); }
  function move(e) {
    if (!drawing) return;
    const p = pos(e);
    ctx.beginPath(); ctx.moveTo(lastX, lastY); ctx.lineTo(p.x, p.y); ctx.stroke();
    lastX = p.x; lastY = p.y; e.preventDefault();
  }
  function end() { drawing = false; }

  canvas.addEventListener('mousedown', start);
  canvas.addEventListener('mousemove', move);
  window.addEventListener('mouseup', end);
  canvas.addEventListener('touchstart', start, { passive: false });
  canvas.addEventListener('touchmove', move, { passive: false });
  canvas.addEventListener('touchend', end);

  document.getElementById('dcClear').onclick = () => { ctx.fillStyle = 'white'; ctx.fillRect(0, 0, canvas.width, canvas.height); };
  document.getElementById('dcSend').onclick = () => {
    playerAction('submit', { content: canvas.toDataURL('image/png') });
    renderWaiting('Dessin envoyé ! En attente des autres…', '👀');
  };
}

// ============================================================
// CONTEUR (Dixit-like)
// ============================================================
let dxHand = [], dxRole = null;

function pDixitPrivate(data) {
  dxHand = data.hand; dxRole = data.role;
}

function dxCardEl(id, onClick) {
  const div = document.createElement('div');
  div.className = 'game-card';
  div.innerHTML = PartyCards.cardSVG(id, 140);
  if (onClick) div.onclick = () => onClick(id, div);
  return div;
}

function pDixitActivate(data) {
  if (data.phase === 'clue') {
    if (dxRole === 'storyteller' || data.storytellerId === myId) {
      renderDixitClueForm();
    } else {
      renderWaiting(`${data.storytellerName} raconte une histoire… attends l'indice !`, '🎙️');
    }
  } else if (data.phase === 'choose') {
    if (data.storytellerId === myId) {
      renderWaiting('En attente que les autres choisissent leur carte…', '👀');
    } else {
      renderDixitChooseCard(data.clue);
    }
  } else if (data.phase === 'vote') {
    if (data.storytellerId === myId) {
      renderWaiting('En attente des votes…', '👀');
    } else {
      renderDixitVote(data.clue, data.cards);
    }
  }
}

function renderDixitClueForm() {
  app.innerHTML = `
    <div class="logo small"><span class="hv-mark"><b>HV</b></span><span class="hv-word"><strong>HVLT</strong><small>Party</small></span></div>
    <div class="card">
      <p style="font-size:1.15rem">🎙️ Choisis une carte et donne un indice (mot, phrase, chanson…) qui l'évoque sans être trop évident !</p>
      <input type="text" id="dxClue" placeholder="Ton indice…" maxlength="80">
      <div class="card-grid" id="dxHandGrid"></div>
    </div>`;
  const grid = document.getElementById('dxHandGrid');
  let selected = null;
  dxHand.forEach(id => {
    const el = dxCardEl(id, (cid, div) => {
      if (selected) selected.el.classList.remove('selected');
      selected = { id: cid, el: div };
      div.classList.add('selected');
    });
    grid.appendChild(el);
  });
  const btn = document.createElement('button');
  btn.className = 'green'; btn.textContent = 'Valider mon indice ✅';
  btn.onclick = () => {
    const clue = document.getElementById('dxClue').value.trim();
    if (!clue || !selected) return;
    playerAction('submitClue', { clue, cardId: selected.id });
    renderWaiting('Indice envoyé ! Les autres choisissent leur carte…', '👀');
  };
  document.querySelector('.card').appendChild(btn);
}

function renderDixitChooseCard(clue) {
  app.innerHTML = `
    <div class="logo small"><span class="hv-mark"><b>HV</b></span><span class="hv-word"><strong>HVLT</strong><small>Party</small></span></div>
    <div class="card">
      <div class="prompt-box">💭 "${clue}"</div>
      <p class="hint">Choisis la carte de ta main qui correspond le mieux :</p>
      <div class="card-grid" id="dxChooseGrid"></div>
    </div>`;
  const grid = document.getElementById('dxChooseGrid');
  let chosen = false;
  dxHand.forEach(id => {
    const el = dxCardEl(id, (cid) => {
      if (chosen) return;
      chosen = true;
      playerAction('submitCard', { cardId: cid });
      renderWaiting('Carte envoyée ! En attente des autres…', '👀');
    });
    grid.appendChild(el);
  });
}

function renderDixitVote(clue, cards) {
  app.innerHTML = `
    <div class="logo small"><span class="hv-mark"><b>HV</b></span><span class="hv-word"><strong>HVLT</strong><small>Party</small></span></div>
    <div class="card">
      <div class="prompt-box">💭 "${clue}"</div>
      <p class="hint">Vote pour la carte du conteur (pas la tienne !) :</p>
      <div class="card-grid" id="dxVoteGrid"></div>
    </div>`;
  const grid = document.getElementById('dxVoteGrid');
  let voted = false;
  cards.forEach(id => {
    const el = dxCardEl(id, (cid, div) => {
      if (voted) return;
      voted = true;
      [...grid.children].forEach(c => c.classList.add('disabled'));
      div.classList.add('selected');
      playerAction('vote', { cardId: cid });
      setTimeout(() => renderWaiting('Vote envoyé ! En attente…', '👀'), 300);
    });
    grid.appendChild(el);
  });
}

function pDixitReveal(data) {
  const mine = data.cards.find(c => c.ownerId === myId);
  renderWaiting(mine ? `Ta carte a reçu ${mine.voters.length} vote(s) !` : 'Résultats en cours…', '🃏');
}

// ============================================================
// TIME'S UP
// ============================================================
let tuTimerInterval = null;
let tuDuration = 0;
function startTuTimer(deadline) {
  clearInterval(tuTimerInterval);
  function tick() {
    const el = document.getElementById('tuPlayerTimer');
    if (!el) { clearInterval(tuTimerInterval); return; }
    const remaining = Math.max(0, Math.round((deadline - Date.now()) / 1000));
    const m = Math.floor(remaining / 60), s = remaining % 60;
    el.textContent = `${m}:${String(s).padStart(2, '0')}`;
    el.classList.toggle('low', remaining <= 10);
    const bar = document.getElementById('tuPlayerBar');
    if (bar && tuDuration) {
      const ratio = Math.max(0, Math.min(1, (deadline - Date.now()) / (tuDuration * 1000)));
      bar.style.width = (ratio * 100) + '%';
      bar.style.background = ratio > 0.5 ? '#06d6a0' : ratio > 0.2 ? '#ffb703' : '#e63946';
    }
  }
  tick();
  tuTimerInterval = setInterval(tick, 250);
}

function tuEsc(v) {
  return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

let tuPhase = null;

function pTimesupActivate(data) {
  tuPhase = data.phase;
  if (data.phase !== 'turn') clearInterval(tuTimerInterval);
  if (data.phase === 'collect') {
    app.innerHTML = `
      <div class="logo small"><span class="hv-mark"><b>HV</b></span><span class="hv-word"><strong>HVLT</strong><small>Party</small></span></div>
      <div class="card">
        <p style="font-size:1.15rem">Propose 1 à 2 mots à faire deviner pendant la partie !</p>
        <p class="hint">Pour corser : ajoute des mots interdits après « : »<br>ex. <i>Climatisation : refroidir, ventiler, froid</i></p>
        <div class="name-input-row"><input type="text" id="n1" placeholder="Mot 1" maxlength="120"></div>
        <div class="name-input-row"><input type="text" id="n2" placeholder="Mot 2 (optionnel)" maxlength="120"></div>
        <button id="sendNamesBtn" class="green">Envoyer</button>
      </div>`;
    document.getElementById('sendNamesBtn').onclick = () => {
      const n1 = document.getElementById('n1').value.trim();
      const n2 = document.getElementById('n2').value.trim();
      playerAction('submitNames', { names: [n1, n2].filter(Boolean) });
      renderWaiting('Merci ! En attente des autres…', '📝');
    };
  } else if (data.phase === 'teams') {
    const myTeam = data.teams.find(t => t.members.includes(myName));
    renderWaiting(myTeam ? `Tu es dans "${tuEsc(myTeam.name)}" ! En attente du lancement…` : 'En attente du lancement…', '👥');
  } else if (data.phase === 'roundIntro' || data.phase === 'turnReady') {
    const amDescriber = data.describerId ? data.describerId === myId : data.describerName === myName;
    const header = data.phase === 'roundIntro' ? tuEsc(data.roundLabel) : `${tuEsc(data.roundLabel)}<br><span class="hint">${data.remaining} mot(s) restant(s)</span>`;
    if (amDescriber) {
      app.innerHTML = `
        <div class="logo small"><span class="hv-mark"><b>HV</b></span><span class="hv-word"><strong>HVLT</strong><small>Party</small></span></div>
        <div class="card">
          <p style="font-size:1.15rem">${header}</p>
          <p style="font-size:1.3rem">🎯 C'est à toi de faire deviner${data.controllerMode === 'single' ? ` pour <b>${tuEsc(data.teamName)}</b>` : ''} !</p>
          ${data.showForbidden ? '<p class="hint">🚫 Attention aux mots interdits affichés sous chaque carte.</p>' : ''}
          <button id="tuReadyBtn" class="green">Je suis prêt, lancer le chrono ▶</button>
        </div>`;
      document.getElementById('tuReadyBtn').onclick = () => playerAction('ready');
    } else {
      renderWaiting(`${header}<br><br>Prochain tour : <b>${tuEsc(data.teamName)}</b>${data.controllerMode === 'perPlayer' && data.describerName ? ` (${tuEsc(data.describerName)} décrit)` : ''}`, '🎬');
    }
  } else if (data.phase === 'turn') {
    const isMyTurn = data.describerId ? data.describerId === myId : data.describerName === myName;
    if (!isMyTurn || data.controllerMode === 'single') {
      // En manette unique, le contrôleur reçoit aussi la carte via game:privateData qui remplace cet écran.
      if (!isMyTurn) renderWaiting(`Au tour de ${tuEsc(data.teamName)}${data.controllerMode === 'perPlayer' ? ' (' + tuEsc(data.describerName) + ')' : ''} — aide à deviner à l'oral !`, '🗣️');
    }
    // Si c'est mon tour, game:privateData prend le relais (il peut arriver juste après).
  }
}

function pTimesupPrivate(data) {
  if (!data || !data.word) return;
  const forbidden = Array.isArray(data.forbidden) ? data.forbidden : [];
  const hint = data.roundType === 'oneword' ? '☝️ Un seul mot !' : data.roundType === 'mime' ? '🤫 Mime uniquement !' : '🗣️ Décris librement';
  app.innerHTML = `
    <div id="app-tuword" style="min-height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;background:var(--pink);gap:14px;padding:16px;box-sizing:border-box">
      <div class="timer-ring" id="tuPlayerTimer">--:--</div>
      <div style="width:90%;height:14px;background:rgba(0,0,0,.3);border-radius:8px;overflow:hidden"><div id="tuPlayerBar" style="height:100%;width:100%;background:var(--teal,#06d6a0);transition:width .25s linear"></div></div>
      <p class="hint" style="margin:0">${hint}</p>
      <div class="big-word" style="font-size:2.6rem;text-align:center;padding:0 12px;word-break:break-word">${tuEsc(data.word)}</div>
      ${forbidden.length ? `
        <div style="background:rgba(0,0,0,.35);border-radius:14px;padding:10px 16px;text-align:center;max-width:92vw">
          <div style="font-weight:bold;margin-bottom:6px">🚫 Mots interdits</div>
          <div style="display:flex;flex-wrap:wrap;gap:6px;justify-content:center">${forbidden.map(f => `<span class="pill" style="margin:0;text-decoration:line-through">${tuEsc(f)}</span>`).join('')}</div>
        </div>` : ''}
      <p class="hint" style="margin:0">${data.remaining} autre(s) mot(s) dans la pioche</p>
      <div class="matchup" style="flex-wrap:wrap;justify-content:center">
        <button class="green" id="tuCorrect">✅ Trouvé !</button>
        <button class="secondary" id="tuSkip">⏭️ Passer</button>
        ${forbidden.length ? '<button id="tuTaboo" style="background:#e63946;box-shadow:0 4px 0 #a12630">🚫 Mot interdit dit</button>' : ''}
      </div>
    </div>`;
  tuDuration = data.duration || 0;
  if (data.deadline) startTuTimer(data.deadline);
  const send = (result) => {
    // Désactive les boutons jusqu'à la carte suivante (évite les doubles validations)
    app.querySelectorAll('#app-tuword button').forEach(b => { b.disabled = true; });
    playerAction('markResult', { result, cardId: data.cardId });
  };
  document.getElementById('tuCorrect').onclick = () => send('correct');
  document.getElementById('tuSkip').onclick = () => send('skip');
  const tb = document.getElementById('tuTaboo');
  if (tb) tb.onclick = () => send('taboo');
}

function pTimesupUpdate(data) {
  if (data.kind === 'turnEnded') {
    clearInterval(tuTimerInterval);
    renderWaiting(`Tour de ${tuEsc(data.teamName)} terminé (${data.turnCorrectCount} trouvé(s)) !`, '🏁');
  }
}

// ============================================================
// BLANC-MANGER COCO
// ============================================================
let bmHand = [], bmRole = null;

function pBlancmangerPrivate(data) {
  bmHand = data.hand;
  bmRole = data.role;
}

function pBlancmangerActivate(data) {
  if (data.phase === 'submit') {
    if (bmRole === 'judge' || data.judgeId === myId) {
      renderWaiting('Tu es le juge ce tour-ci ! En attente des cartes des autres…', '🎙️');
    } else {
      renderBmSubmit(data.blackCard);
    }
  } else if (data.phase === 'judge') {
    if (data.judgeId === myId) {
      renderBmJudge(data.blackCard, data.cards);
    } else {
      renderWaiting(`${data.judgeName} choisit la carte la plus drôle…`, '🤔');
    }
  }
}

function renderBmSubmit(blackCard) {
  app.innerHTML = `
    <div class="logo small"><span class="hv-mark"><b>HV</b></span><span class="hv-word"><strong>HVLT</strong><small>Party</small></span></div>
    <div class="card">
      <div class="prompt-box">${blackCard}</div>
      <p class="hint">Choisis la carte la plus drôle dans ta main :</p>
      <div id="bmHandList"></div>
    </div>`;
  const wrap = document.getElementById('bmHandList');
  let chosen = false;
  bmHand.forEach(cardText => {
    const div = document.createElement('div');
    div.className = 'answer-card';
    div.style.margin = '10px auto'; div.style.maxWidth = '100%';
    div.textContent = cardText;
    div.onclick = () => {
      if (chosen) return;
      chosen = true;
      playerAction('submitCard', { cardText });
      renderWaiting('Carte envoyée ! En attente des autres…', '👀');
    };
    wrap.appendChild(div);
  });
}

function renderBmJudge(blackCard, cards) {
  app.innerHTML = `
    <div class="logo small"><span class="hv-mark"><b>HV</b></span><span class="hv-word"><strong>HVLT</strong><small>Party</small></span></div>
    <div class="card">
      <div class="prompt-box">${blackCard}</div>
      <p class="hint">🎙️ Choisis la carte la plus drôle :</p>
      <div id="bmJudgeList"></div>
    </div>`;
  const wrap = document.getElementById('bmJudgeList');
  let chosen = false;
  cards.forEach(cardText => {
    const div = document.createElement('div');
    div.className = 'answer-card';
    div.style.margin = '10px auto'; div.style.maxWidth = '100%';
    div.textContent = cardText;
    div.onclick = () => {
      if (chosen) return;
      chosen = true;
      playerAction('judgePick', { cardText });
      renderWaiting('Choix envoyé !', '👀');
    };
    wrap.appendChild(div);
  });
}

function pBlancmangerReveal(data) {
  const won = data.winnerName === myName;
  renderWaiting(won ? '🏆 Ta carte a gagné cette manche !' : `${data.winnerName} remporte la manche.`, won ? '🎉' : '👀');
}
