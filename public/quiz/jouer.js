/* Quorio, mode classe : écran du joueur (téléphone). */
(() => {
  const { esc, $ } = HB;
  const main = $('#main');
  const params = new URLSearchParams(location.search);
  let pin = (params.get('pin') || '').trim();
  let game = null; let socket = null; let ui = null; let timer = null; let current = null;
  const tokenKey = () => `quiz-token-${pin}`;

  const setScore = (s) => { $('#score').textContent = s === undefined ? '' : `${HB.fmtNum(s)} pts`; };
  const waiting = (icon, title, sub = '') => {
    stopTimer();
    main.innerHTML = `<div class="waiting"><div><div class="waiting__icon">${icon}</div><h2>${title}</h2>${sub ? `<p class="hb-soft" style="margin-top:8px">${sub}</p>` : ''}</div></div>`;
  };
  const stopTimer = () => { if (timer) timer.stop(); timer = null; };

  // ------------------------------------------------------------ code PIN et pseudo
  function askPin(error) {
    main.innerHTML = `<form class="hb-card hb-card--sticker hb-stack" id="f" style="margin-top:8vh">
      <h2>Rejoindre un quiz</h2><input class="hb-input hb-input--lg" name="pin" inputmode="numeric" pattern="\\d{6}" maxlength="6" placeholder="Code à 6 chiffres" value="${esc(pin)}" required>
      ${error ? `<p style="color:var(--ko);font-weight:700">${esc(error)}</p>` : ''}
      <button class="hb-btn hb-btn--primary hb-btn--lg hb-btn--block">Continuer</button></form>`;
    $('#f').addEventListener('submit', (e) => { e.preventDefault(); pin = e.target.pin.value.trim(); history.replaceState(null, '', `?pin=${pin}`); start(); });
  }

  async function start() {
    if (!/^\d{6}$/.test(pin)) return askPin();
    try { game = await HB.api(`/api/quiz/games/pin/${pin}`); } catch (err) {
      if (localStorage.getItem(tokenKey())) return connect(null); // partie déjà commencée : on tente la reprise
      return askPin(err.message);
    }
    if (localStorage.getItem(tokenKey())) return connect(null);
    if (game.students) return askStudent();
    const me = await HB.me();
    const suggested = params.get('pseudo') || (me.authenticated ? me.username : localStorage.getItem('quiz-nick') || '');
    main.innerHTML = `<form class="hb-card hb-card--sticker hb-stack" id="f" style="margin-top:6vh">
      <span class="hb-eyebrow">${game.mode === 'homework' ? '🏠 Devoir' : '📡 Quiz en direct'} · PIN ${esc(pin)}</span><h2>${esc(game.title)}</h2>
      ${game.deadline ? `<span class="hb-chip hb-chip--warn" style="align-self:flex-start">À rendre avant le ${HB.fmtDate(game.deadline)}</span>` : ''}
      <label class="hb-field"><span class="hb-label">Ton pseudo</span><input class="hb-input hb-input--lg" name="nick" maxlength="20" value="${esc(suggested)}" required autocomplete="nickname"></label>
      <button class="hb-btn hb-btn--accent hb-btn--lg hb-btn--block">C'est parti !</button></form>`;
    $('#f').addEventListener('submit', (e) => { e.preventDefault(); localStorage.setItem('quiz-nick', e.target.nick.value.trim()); connect(e.target.nick.value.trim()); });
  }

  // Partie d'une classe : chaque élève choisit son nom dans la liste.
  function askStudent() {
    const free = game.students.filter((s) => s.status !== 'connected');
    main.innerHTML = `<div class="hb-card hb-card--sticker hb-stack" style="margin-top:4vh">
      <span class="hb-eyebrow">${game.mode === 'homework' ? '🏠 Devoir' : '📡 Quiz en direct'} · ${esc(game.class_name)}</span><h2>${esc(game.title)}</h2>
      ${game.deadline ? `<span class="hb-chip hb-chip--warn" style="align-self:flex-start">À rendre avant le ${HB.fmtDate(game.deadline)}</span>` : ''}
      <span class="hb-label">${game.started ? 'La partie a commencé : reprends ta place' : 'Qui es-tu ?'}</span>
      ${game.students.length > 8 ? '<input class="hb-input" id="filter" placeholder="Chercher mon nom…" autocomplete="off">' : ''}
      <div class="names" id="names">${game.students.map((s) => `<button type="button" class="hb-btn names__btn" data-id="${s.id}" ${s.status === 'connected' ? 'disabled title="Déjà connecté"' : ''}>
        <span>${esc(s.name)}</span>${s.status === 'connected' ? '<span class="hb-muted hb-small">connecté</span>' : s.status === 'away' ? '<span class="hb-muted hb-small">reprendre</span>' : ''}</button>`).join('')}</div>
      ${free.length ? '' : '<p class="hb-muted">Tous les élèves sont déjà connectés.</p>'}
      <p class="hb-hint">Ton nom n'est pas dans la liste ? Préviens ton prof.</p></div>`;
    $('#names').addEventListener('click', (e) => {
      const b = e.target.closest('[data-id]');
      if (!b || b.disabled) return;
      connect(null, Number(b.dataset.id));
    });
    if ($('#filter')) $('#filter').addEventListener('input', (e) => {
      const q = e.target.value.toLowerCase();
      HB.$$('#names [data-id]').forEach((b) => { b.hidden = !b.textContent.toLowerCase().includes(q); });
    });
  }

  function connect(nickname, studentId) {
    if (socket) socket.disconnect();
    socket = io('/quiz');
    waiting('⏳', 'Connexion…');
    socket.on('connect', () => {
      socket.emit('player:join', { pin, nickname, studentId, token: localStorage.getItem(tokenKey()) }, (r) => {
        if (r.error) {
          localStorage.removeItem(tokenKey());
          socket.disconnect();
          if (nickname || studentId) return askNicknameAgain(r.error);
          return askPin(r.error);
        }
        localStorage.setItem(tokenKey(), r.token);
        game = r.game;
        $('#nick').hidden = false; $('#nick').textContent = r.nickname;
        setScore(r.score);
        if (r.phase === 'lobby') waiting('🙌', 'Tu es dans la partie !', game.pacing === 'self' ? 'Le prof va ouvrir le quiz dans un instant.' : 'Regarde l\'écran : le quiz va commencer.');
      });
    });
    socket.on('question', renderQuestion);
    socket.on('answered', () => waiting('📨', 'Réponse envoyée', 'Attends la fin du temps…'));
    socket.on('result', renderResult);
    socket.on('finished', renderFinished);
    socket.on('end', renderEnd);
    socket.on('started', () => {});
    socket.on('kicked', () => { localStorage.removeItem(tokenKey()); waiting('🚪', 'Tu as été retiré de la partie', 'Tu peux revenir avec un autre pseudo.'); socket.disconnect(); });
    socket.on('disconnect', (reason) => { if (reason !== 'io client disconnect') waiting('📶', 'Connexion perdue…', 'Reconnexion automatique en cours.'); });
  }
  function askNicknameAgain(error) { HB.toast(error, 'error'); start(); }

  // ------------------------------------------------------------ question
  function renderQuestion(q) {
    stopTimer();
    current = q;
    main.innerHTML = `<div class="hb-row hb-row--between"><span class="hb-chip hb-chip--ink">${q.index + 1} / ${q.total}</span><span class="hb-chip">${HB.TYPE_ICONS[q.type]} ${esc(q.typeLabel || '')}</span></div>
      <div id="timer"></div><div class="play__q">${esc(q.question)}</div><div id="answer"></div>`;
    ui = HB.answerUI($('#answer'), q, send);
    timer = HB.timer($('#timer'), q.remainingMs, q.time * 1000, () => {
      if (ui.isLocked()) return;
      const d = ui.draft();
      const hasDraft = Object.values(d).some((v) => (Array.isArray(v) ? v.length : v !== undefined && v !== ''));
      if (hasDraft && q.type !== 'qcm' && q.type !== 'vrai_faux') send(d); // envoie la saisie en cours (curseur, ordre…)
      else if (game.pacing === 'self') send({});
      else { ui.lock(); waiting('⌛', 'Temps écoulé !', 'Regarde l\'écran pour la correction.'); }
    });
  }

  function send(submission) {
    if (!current) return;
    ui.lock();
    stopTimer();
    const q = current;
    if (game.pacing === 'host') {
      socket.emit('player:answer', { index: q.index, submission }, (r) => {
        if (r && r.error) return waiting('⌛', esc(r.error), 'Regarde l\'écran pour la correction.');
        waiting('📨', 'Réponse envoyée', 'Attends les autres joueurs…');
      });
    } else {
      socket.emit('player:submit', { index: q.index, submission }, (r) => {
        if (r && r.error) { HB.toast(r.error, 'error'); return; }
        setScore(r.score);
        renderSelfFeedback(r, q);
      });
    }
  }

  function feedbackCard(r) {
    if (r.deferred) return `<div class="hb-feedback hb-feedback--neutral"><h2>Réponse enregistrée</h2><p class="hb-soft" style="margin-top:6px">La correction sera donnée à la fin.</p></div>`;
    if (!r.graded) return `<div class="hb-feedback hb-feedback--neutral"><h2>Merci pour ta réponse ✍️</h2><p class="hb-soft" style="margin-top:6px">Regarde l'écran pour voir celles des autres.</p></div>`;
    if (r.answered === false) return `<div class="hb-feedback hb-feedback--ko"><h2>Pas de réponse</h2><div class="hb-feedback__points">+0</div></div>`;
    const kind = r.isCorrect ? 'ok' : r.ratio > 0 ? 'partial' : 'ko';
    const title = r.late ? 'Trop tard ⏰' : r.isCorrect ? 'Bonne réponse !' : r.ratio > 0 ? `Presque ! (${Math.round(r.ratio * 100)} %)` : 'Raté…';
    return `<div class="hb-feedback hb-feedback--${kind}"><h2>${title}</h2><div class="hb-feedback__points">+${r.points}</div></div>`;
  }
  const correctLine = (r) => (r.correctText && !r.isCorrect && r.graded && !r.deferred ? `<div class="hb-card"><span class="hb-eyebrow">Bonne réponse</span><p style="font-weight:700;margin-top:4px">${esc(r.correctText)}</p>${r.yourAnswer ? `<p class="hb-muted hb-small" style="margin-top:6px">Ta réponse : ${esc(r.yourAnswer)}</p>` : ''}</div>` : '');

  function renderResult(r) {
    stopTimer();
    setScore(r.score);
    main.innerHTML = `${feedbackCard(r)}${correctLine(r)}
      ${r.rank ? `<div class="hb-card hb-row hb-row--between"><span class="hb-soft">Ton classement</span><strong class="hb-display" style="font-size:1.6rem">${HB.rankLabel(r.rank)} <span class="hb-muted hb-small">/ ${r.of}</span></strong></div>` : ''}
      <p class="hb-muted hb-center">Prochaine question dans un instant…</p>`;
    if (r.isCorrect && !r.deferred) HB.confetti(40);
  }

  function renderSelfFeedback(r, q) {
    main.innerHTML = `${feedbackCard({ ...r, answered: true })}${correctLine(r)}
      <button class="hb-btn hb-btn--primary hb-btn--lg hb-btn--block" id="next">${q.index + 1 >= q.total ? 'Terminer' : 'Question suivante →'}</button>`;
    $('#next').addEventListener('click', () => { $('#next').disabled = true; socket.emit('player:next', {}, () => {}); });
    if (r.isCorrect && !r.deferred) HB.confetti(30);
  }

  // ------------------------------------------------------------ fin
  function recapList(recap) {
    if (!recap) return '';
    return `<section class="hb-card"><h3>Ton récapitulatif</h3><ul class="hb-list recap">${recap.map((x) => `<li>
      <span class="hb-chip ${!x.graded ? '' : x.isCorrect ? 'hb-chip--ok' : x.ratio > 0 ? 'hb-chip--warn' : 'hb-chip--ko'}">${x.index + 1}</span>
      <div class="hb-grow"><strong>${esc(x.q)}</strong>${x.graded ? `<div class="hb-small hb-soft">Réponse : ${esc(x.correct)}</div>` : ''}
        ${x.answered ? `<div class="hb-small hb-muted">Toi : ${esc(x.yourAnswer || '—')}</div>` : '<div class="hb-small hb-muted">Sans réponse</div>'}</div>
      <strong class="hb-num">+${x.points}</strong></li>`).join('')}</ul></section>`;
  }

  function renderFinished(r) {
    stopTimer();
    setScore(r.score);
    main.innerHTML = `<div class="hb-feedback hb-feedback--neutral"><span class="hb-eyebrow">Quiz terminé</span><div class="hb-feedback__points">${HB.fmtNum(r.score)} pts</div>
      ${r.rank ? `<p class="hb-soft" style="margin-top:8px">Pour l'instant : ${HB.rankLabel(r.rank)} sur ${r.of}</p>` : ''}</div>
      ${recapList(r.recap)}<p class="hb-muted hb-center">Le classement final s'affichera quand le prof clôturera la partie.</p>`;
    HB.confetti(60);
  }

  function renderEnd(r) {
    stopTimer();
    localStorage.removeItem(tokenKey());
    const you = r.you || {};
    setScore(you.score);
    const exaequo = (r.leaderboard || []).filter((p) => p.rank === you.rank).length > 1;
    main.innerHTML = `<div class="hb-hero hb-center"><span class="hb-hero__deco">🏆</span><span class="hb-eyebrow" style="color:var(--accent)">Classement final</span>
      <div class="hb-display" style="font-size:3.4rem;margin-top:8px">${you.rank ? HB.rankLabel(you.rank, exaequo) : '—'}</div>
      <p class="hb-muted" style="margin-top:4px">${HB.fmtNum(you.score)} pts · ${HB.plural(you.of || 0, 'joueur')}</p></div>
      <section class="hb-lb">${(r.leaderboard || []).slice(0, 5).map((p) => `<div class="hb-lb__row" data-rank="${p.rank}"><span class="hb-lb__rank"><span>${p.rank}</span></span><span></span><span class="hb-lb__name">${esc(p.nickname)}</span><span class="hb-lb__score">${HB.fmtNum(p.score)}</span></div>`).join('')}</section>
      ${recapList(r.recap)}
      <div class="hb-card hb-card--sunken hb-center hb-stack" style="--gap:10px"><strong>Envie de continuer ?</strong><span class="hb-soft hb-small">Défie la communauté dans l'arcade Quorio.</span><a class="hb-btn hb-btn--accent" href="/arcade">🧠 Aller à l'arcade</a></div>`;
    if (you.rank && you.rank <= 3) HB.confetti(120);
    if (socket) socket.disconnect();
  }

  start();
})();
