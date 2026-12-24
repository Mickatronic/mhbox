/* Quorio · Duel façon QuizUp : recherche d'adversaire (direct, fantôme ou robot), défi entre amis,
   écran VS, questions en temps réel, correction, bilan et revanche. Routes :
     #/duel?theme=ID        duel au hasard sur un thème
     #/duel?theme=ID&ami=1  défi à envoyer à un ami (code + lien)
     #/duel?code=XXXXX      rejoindre le défi d'un ami
     #/duel                 reprendre le duel en cours */
window.QuorioDuel = (() => {
  const { esc, $, toast } = HB;
  const KIND = { live: '🟢 En direct', ghost: '👻 Fantôme', bot: '🤖 Robot' };
  let socket = null;
  let view = null;   // null quand l'écran du duel n'est pas affiché
  let timer = null;
  let ui = null;
  let ticker = null;

  const active = () => view !== null;
  const stopTimers = () => { if (timer) timer.stop(); timer = null; if (ticker) clearInterval(ticker); ticker = null; };

  function sock() {
    if (socket) return socket;
    socket = io('/duel', { transports: ['websocket', 'polling'] });
    socket.on('duel:start', (s) => active() && onStart(s));
    socket.on('duel:question', (q) => active() && view.d && onQuestion(q));
    socket.on('duel:answered', ({ seat }) => {
      if (!active() || !view.d || seat === view.d.you) return;
      view.oppAnswered = true;
      setOppStatus('a répondu ✓', 'ok');
      HB.sfx('pop');
    });
    socket.on('duel:reveal', (r) => active() && view.d && onReveal(r));
    socket.on('duel:end', (e) => active() && view.d && onEnd(e));
    socket.on('duel:presence', ({ seat, connected }) => {
      if (!active() || !view.d || seat === view.d.you) return;
      if (view.d.phase === 'ended') return;
      setOppStatus(connected ? 'de retour' : 's\'est absenté', connected ? '' : 'ko');
    });
    socket.on('duel:rematch', ({ name }) => {
      if (!active() || !view.end) return;
      const btn = $('#rematch');
      if (btn) { btn.textContent = '🔁 Accepter la revanche'; btn.classList.add('duel-pulse'); }
      toast(`${name} veut une revanche !`, 'info');
    });
    socket.on('duel:error', ({ error }) => { if (active()) fail(error); });
    // Reconnexion réseau : on reprend le duel là où il en est.
    socket.on('connect', () => {
      if (!active() || !view.d) return;
      emit('duel:resume', { includeEnded: false }).then((r) => { if (r.duel && active()) onStart(r.duel); });
    });
    return socket;
  }
  const emit = (ev, payload) => new Promise((resolve) => sock().emit(ev, payload || {}, (res) => resolve(res || {})));

  function fail(message) {
    stopTimers();
    const back = view && view.themeId ? `#/theme/${view.themeId}` : '#/';
    view.main.innerHTML = `<div class="hb-empty"><div class="hb-empty__icon">⚔️</div>${esc(message)}<br><a href="${back}">Retour</a></div>`;
  }

  // ------------------------------------------------------------------ entrée
  async function render(main, params, ctx) {
    leave();
    view = { main, me: ctx.me, d: null, end: null, themeId: Number(params.get('theme')) || null };
    if (!ctx.requireLogin('Connecte-toi pour défier les autres joueurs en duel.')) { main.innerHTML = ''; view = null; return; }
    main.innerHTML = '<p class="hb-muted hb-center" style="padding:60px">Connexion au duel…</p>';
    const r = await emit('duel:resume', { includeEnded: !params.get('theme') && !params.get('code') });
    if (!active()) return;
    if (r.error) return fail(r.error);
    if (r.duel) return onStart(r.duel);
    if (params.get('code')) return renderJoin(params.get('code').toUpperCase());
    if (!view.themeId) { location.replace('#/themes'); return; }
    if (params.get('ami')) return startFriend();
    return startSearch();
  }

  // Appelé par le routeur de l'arcade quand on quitte l'écran du duel.
  function leave() {
    if (!view) return;
    stopTimers();
    view = null;
    if (socket) { socket.emit('duel:cancel', {}); socket.emit('duel:leave', {}); }
  }

  const themeChip = (t) => `<a class="hb-row" href="#/theme/${t.id}" style="--gap:10px;text-decoration:none;color:inherit;justify-content:center">
    <span class="hb-theme__icon" style="--tc:${esc(t.color)};width:40px;height:40px;font-size:1.3rem">${esc(t.icon)}</span><strong>${esc(t.name)}</strong></a>`;

  // ------------------------------------------------------------------ recherche / ami
  async function startSearch() {
    view.end = null;
    const r = await emit('duel:search', { themeId: view.themeId });
    if (!active()) return;
    if (r.error) return fail(r.error);
    if (r.duel) return onStart(r.duel);
    if (r.matched) return; // duel:start arrive
    const started = Date.now();
    view.main.innerHTML = `<div class="duel duel--center">
      ${themeChip(r.theme)}
      <section class="duel-vs duel-vs--search">
        <div class="duel-vs__side">${HB.avatar(view.me, 'xl')}<strong>${esc(view.me.username)}</strong></div>
        <div class="duel-vs__mid">VS</div>
        <div class="duel-vs__side"><span class="hb-avatar hb-avatar--xl duel-mystery" style="--av:var(--bg-sunken)">?</span><strong id="wait-label">Recherche…</strong></div>
      </section>
      <p class="hb-soft hb-center">On cherche un joueur qui veut un duel sur ce thème.<br>
        <span class="hb-muted hb-small">Personne ? Dans quelques secondes tu affronteras le fantôme d'un joueur (sa vraie partie, rejouée en direct), ou notre robot.</span></p>
      <div class="hb-row" style="justify-content:center"><span class="hb-chip hb-num" id="wait-time">0 s</span>
        <a class="hb-btn hb-btn--quiet" href="#/theme/${r.theme.id}">Annuler</a></div></div>`;
    ticker = setInterval(() => {
      const el = $('#wait-time');
      if (el) el.textContent = `${Math.floor((Date.now() - started) / 1000)} s`;
      if (Date.now() - started > r.waitMs && $('#wait-label')) $('#wait-label').textContent = 'Adversaire trouvé…';
    }, 250);
  }

  async function startFriend() {
    const r = await emit('duel:friend', { themeId: view.themeId });
    if (!active()) return;
    if (r.error) return fail(r.error);
    const link = `${location.origin}/arcade#/duel?code=${r.code}`;
    view.main.innerHTML = `<div class="duel duel--center">
      ${themeChip(r.theme)}
      <section class="hb-hero hb-center hb-stack" style="--gap:14px;align-items:center"><span class="hb-hero__deco">🤝</span>
        <span class="hb-eyebrow" style="color:var(--accent)">Défi entre amis</span>
        <div class="duel-code">${esc(r.code)}</div>
        <p class="hb-muted">Envoie ce code ou ce lien à ton ami. Le duel commence dès qu'il l'accepte.</p>
        <div class="hb-row" style="justify-content:center;flex-wrap:nowrap;width:100%;max-width:520px">
          <input class="hb-input" id="link" value="${esc(link)}" readonly style="flex:1;min-width:0">
          <button class="hb-btn hb-btn--accent" id="copy">Copier</button></div></section>
      <p class="hb-center hb-soft"><span class="duel-dots"><i></i><i></i><i></i></span> En attente de ton ami… (le défi reste valable 15 minutes, garde cette page ouverte)</p>
      <div class="hb-row" style="justify-content:center"><a class="hb-btn hb-btn--quiet" href="#/theme/${r.theme.id}">Annuler le défi</a></div></div>`;
    $('#copy').addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(link); toast('Lien copié', 'ok'); } catch { $('#link').select(); }
    });
  }

  async function renderJoin(code) {
    const r = await emit('duel:info', { code });
    if (!active()) return;
    if (r.error) return fail(r.error);
    view.themeId = r.theme.id;
    if (r.mine) return fail('C\'est ton propre défi : envoie le lien à un ami.');
    view.main.innerHTML = `<div class="duel duel--center">
      ${themeChip(r.theme)}
      <section class="duel-vs">
        <div class="duel-vs__side">${HB.avatar(r.host, 'xl')}<strong>${esc(r.host.name)}</strong><span class="hb-chip">niv. ${r.host.level}</span></div>
        <div class="duel-vs__mid">VS</div>
        <div class="duel-vs__side">${HB.avatar(view.me, 'xl')}<strong>${esc(view.me.username)}</strong></div></section>
      <p class="hb-center hb-soft"><strong>${esc(r.host.name)}</strong> te défie en ${esc(r.theme.icon)} ${esc(r.theme.name)} : 7 questions, la plus rapide des bonnes réponses gagne, la dernière compte double.</p>
      <div class="hb-row" style="justify-content:center"><button class="hb-btn hb-btn--accent hb-btn--lg" id="accept">⚔️ Accepter le duel</button>
        <a class="hb-btn hb-btn--lg hb-btn--quiet" href="#/theme/${r.theme.id}">Plus tard</a></div></div>`;
    $('#accept').addEventListener('click', async (e) => {
      e.target.disabled = true;
      const j = await emit('duel:join', { code });
      if (j.error && active()) fail(j.error);
    });
  }

  // ------------------------------------------------------------------ duel
  const opp = () => view.d.seats[1 - view.d.you];
  const mine = () => view.d.seats[view.d.you];
  const maxScore = () => 200 * (view.d.total + 1); // 200 par question, la dernière doublée

  function seatLabel(s) {
    if (s.kind === 'ghost') return `👻 Fantôme${s.ghostDate ? ` · partie du ${new Date(s.ghostDate).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })}` : ''}`;
    if (s.kind === 'bot') return '🤖 Robot · niveau adapté au tien';
    return KIND.live;
  }

  function onStart(s) {
    stopTimers();
    view.d = s;
    view.end = null;
    if (s.phase !== 'ended') view.announced = false;
    view.themeId = s.theme.id;
    if (s.phase === 'ended' && s.end) return onEnd(s.end);
    if (s.phase === 'intro') return paintVs(s);
    paintBoard();
    if (s.phase === 'question' && s.question) {
      onQuestion(s.question);
      if (s.answered[s.you]) { ui.lock(); waitingFeedback(); }
      if (s.answered[1 - s.you]) { view.oppAnswered = true; setOppStatus('a répondu ✓', 'ok'); }
    } else if (s.phase === 'reveal' && s.reveal) {
      onReveal(s.reveal);
    }
  }

  function paintVs(s) {
    const me = s.seats[s.you];
    const o = s.seats[1 - s.you];
    view.main.innerHTML = `<div class="duel duel--center">
      ${themeChip(s.theme)}
      <section class="duel-vs duel-vs--intro">
        <div class="duel-vs__side duel-in-l">${HB.avatar(me, 'xl')}<strong>${esc(me.name)}</strong><span class="hb-chip">niv. ${me.level}${me.title ? ` · ${esc(me.title)}` : ''}</span></div>
        <div class="duel-vs__mid">VS</div>
        <div class="duel-vs__side duel-in-r">${HB.avatar(o, 'xl')}<strong>${esc(o.name)}</strong><span class="hb-chip">niv. ${o.level}${o.title ? ` · ${esc(o.title)}` : ''}</span>
          <span class="hb-chip hb-chip--accent">${esc(seatLabel(o))}</span></div></section>
      <div class="duel-count" id="vs-count" aria-live="polite"></div>
      <p class="hb-center hb-soft">${s.total} questions · plus tu réponds vite, plus tu marques · <strong>la dernière compte double</strong></p></div>`;
    HB.sfx('vs');
    // Compte à rebours jusqu'à la première question (durée envoyée par le serveur).
    const end = Date.now() + (s.introMs || 3000);
    let last = null;
    ticker = setInterval(() => {
      const el = $('#vs-count');
      if (!el) return;
      const n = Math.ceil((end - Date.now()) / 1000);
      const label = n > 3 ? '' : n > 0 ? String(n) : 'Go !';
      if (label === last) return;
      last = label;
      el.textContent = label;
      el.classList.remove('is-on'); void el.offsetWidth; if (label) el.classList.add('is-on');
      if (label) HB.sfx(n > 0 ? 'tick' : 'go');
    }, 100);
  }

  function paintBoard() {
    const me = mine();
    const o = opp();
    view.main.innerHTML = `<div class="duel">
      <div class="duel-head">
        <div class="duel-player">${HB.avatar(me, 'sm')}<div class="duel-player__id"><span class="duel-player__name">${esc(me.name)}</span>
          <span class="duel-player__score hb-num" id="score-me">${HB.fmtNum(me.score)}</span></div></div>
        <div class="duel-mid"><span class="hb-eyebrow" id="qnum"></span><a href="#/theme/${view.d.theme.id}" class="duel-mid__theme" title="${esc(view.d.theme.name)}">${esc(view.d.theme.icon)}</a></div>
        <div class="duel-player duel-player--opp">${HB.avatar(o, 'sm')}<div class="duel-player__id"><span class="duel-player__name">${esc(o.name)}</span>
          <span class="duel-player__score hb-num" id="score-opp">${HB.fmtNum(o.score)}</span></div></div>
        <div class="duel-bar"><span id="bar-me" style="--v:${pct(me.score)}%"></span></div>
        <div class="duel-oppstatus" id="opp-status">${o.kind === 'human' ? '' : esc(KIND[o.kind])}</div>
        <div class="duel-bar duel-bar--opp"><span id="bar-opp" style="--v:${pct(o.score)}%"></span></div>
      </div>
      <div id="timer"></div>
      <div id="double"></div>
      <div class="q-big" id="qtext"></div>
      <div id="answer"></div>
      <div id="feedback"></div></div>`;
  }
  const pct = (score) => Math.min(100, Math.round((100 * score) / maxScore()));

  function setOppStatus(text, kind = '') {
    const el = $('#opp-status');
    if (!el) return;
    el.textContent = text;
    el.className = `duel-oppstatus ${kind ? 'duel-oppstatus--' + kind : ''}`;
  }

  function onQuestion(q) {
    if (!$('#qtext')) paintBoard();
    view.d.phase = 'question';
    if (timer) timer.stop();
    $('#qnum').textContent = `Question ${q.index + 1} / ${q.total}`;
    $('#double').innerHTML = q.double ? '<div class="duel-double">×2 · Dernière question : points doublés !</div>' : '';
    $('#qtext').textContent = q.question;
    $('#feedback').innerHTML = '';
    view.oppAnswered = false;
    setOppStatus(opp().kind === 'human' ? 'réfléchit…' : `${KIND[opp().kind]} · réfléchit…`);
    ui = HB.answerUI($('#answer'), q, (sub) => send(sub));
    timer = HB.timer($('#timer'), q.remainingMs, q.time * 1000, () => { if (!ui.isLocked()) { ui.lock(); send(ui.draft()); } }, { tick: true });
  }

  function waitingFeedback() {
    $('#feedback').innerHTML = `<p class="hb-center hb-soft"><span class="duel-dots"><i></i><i></i><i></i></span> Réponse envoyée${view.oppAnswered ? ', correction…' : `, en attente de ${esc(opp().name)}…`}</p>`;
  }

  async function send(sub) {
    ui.lock();
    waitingFeedback();
    const r = await emit('duel:answer', { submission: sub });
    if (r.error && active()) toast(r.error, 'error');
  }

  function onReveal(r) {
    if (!$('#qtext')) paintBoard();
    view.d.phase = 'reveal';
    if (timer) timer.stop();
    if (ui) ui.lock();
    HB.markTiles($('#answer'), r.correctIndexes);
    const you = view.d.you;
    const m = r.results[you];
    const o = r.results[1 - you];
    view.d.seats[you].score = r.scores[you];
    view.d.seats[1 - you].score = r.scores[1 - you];
    HB.countUp($('#score-me'), r.scores[you]);
    HB.countUp($('#score-opp'), r.scores[1 - you]);
    if (m.points) HB.floatPoints($('#score-me'), `+${m.points}`, 'is-me');
    if (o.points) HB.floatPoints($('#score-opp'), `+${o.points}`, 'is-opp');
    const lead = Math.sign(r.scores[you] - r.scores[1 - you]);
    $('.duel-head').dataset.lead = lead > 0 ? 'me' : lead < 0 ? 'opp' : '';
    $('#bar-me').style.setProperty('--v', `${pct(r.scores[you])}%`);
    $('#bar-opp').style.setProperty('--v', `${pct(r.scores[1 - you])}%`);
    const kind = m.isCorrect ? 'ok' : m.ratio > 0 ? 'partial' : 'ko';
    const title = !m.answered ? 'Temps écoulé ⏰' : m.isCorrect ? 'Bonne réponse !' : m.ratio > 0 ? `Presque ! ${Math.round(m.ratio * 100)} %` : 'Raté…';
    const oText = !o.answered ? 'pas de réponse' : o.isCorrect ? `juste en ${HB.fmtMs(o.responseMs)}` : o.ratio > 0 ? `${Math.round(o.ratio * 100)} % juste` : 'raté';
    $('#feedback').innerHTML = `<div class="hb-feedback hb-feedback--${kind} hb-stack" style="--gap:10px">
      <div class="hb-row hb-row--between"><h2>${title}</h2><span class="hb-feedback__points" style="margin:0">+${m.points}</span></div>
      ${m.answered && m.isCorrect ? `<p class="hb-small">Répondu en ${HB.fmtMs(m.responseMs)}</p>` : ''}
      ${!m.isCorrect ? `<p style="font-weight:700">Réponse : ${esc(r.correctText)}</p>` : ''}
      <div class="hb-row" style="justify-content:center;--gap:6px"><span class="hb-chip">${esc(opp().name)} : +${o.points} · ${oText}</span>
        ${r.xp ? `<span class="hb-chip hb-chip--accent">+${r.xp} XP${r.wasNew ? '' : ' (déjà vue ×0,5)'}</span>` : ''}</div></div>`;
    setOppStatus(opp().kind === 'human' ? '' : KIND[opp().kind]);
    HB.sfx(m.isCorrect ? 'ok' : 'ko');
    if (m.isCorrect && (!o.isCorrect || m.points > o.points)) HB.confetti(18);
  }

  function onEnd(e) {
    stopTimers();
    view.end = e;
    view.d = view.d || { you: e.you, seats: e.seats, total: e.recap.length, theme: e.theme };
    view.d.phase = 'ended';
    const you = e.you;
    const me = e.seats[you];
    const o = e.seats[1 - you];
    const head = { win: ['Victoire !', '🏆'], loss: ['Défaite…', '💥'], draw: ['Égalité !', '🤝'] }[e.outcome];
    const live = e.opponentKind === 'live';
    view.main.innerHTML = `<div class="duel">
      <section class="hb-hero hb-center hb-stack duel-end duel-end--${e.outcome}" style="--gap:14px;align-items:center"><span class="hb-hero__deco">${head[1]}</span>
        <span class="hb-eyebrow" style="color:var(--accent)">${esc(e.theme.icon)} ${esc(e.theme.name)} · duel ${esc(KIND[e.opponentKind].replace(/^\S+ /, '').toLowerCase())}</span>
        <h1 class="duel-end__title">${head[0]}</h1>
        <div class="duel-end__score">
          <div class="duel-end__side ${e.outcome === 'win' ? 'is-winner' : ''}">${e.outcome === 'win' ? '<span class="duel-crown">👑</span>' : ''}${HB.avatar(me, 'lg')}<strong>${esc(me.name)}</strong><span class="hb-num" id="end-me">0</span></div>
          <span class="duel-end__dash">–</span>
          <div class="duel-end__side ${e.outcome === 'loss' ? 'is-winner' : ''}">${e.outcome === 'loss' ? '<span class="duel-crown">👑</span>' : ''}${HB.avatar(o, 'lg')}<strong>${esc(o.name)}</strong><span class="hb-num" id="end-opp">0</span></div></div>
        <div class="hb-row" style="justify-content:center"><span class="hb-chip hb-chip--accent">+${HB.fmtNum(e.xp)} XP</span>
          <span class="hb-chip" style="background:rgba(255,255,255,.12);color:inherit">${e.correct[you]}/${e.recap.length} bonnes réponses</span>
          ${e.newCount ? `<span class="hb-chip" style="background:rgba(255,255,255,.12);color:inherit">✨ ${HB.plural(e.newCount, 'nouvelle question')}</span>` : ''}
          ${e.levelUp && e.level ? `<span class="hb-chip hb-chip--accent">⬆ Niveau ${e.level.level} : ${esc(e.level.title)} !</span>` : ''}
          ${e.themeLevelUp && e.themeLevel ? `<span class="hb-chip hb-chip--accent">${esc(e.theme.icon)} Niveau ${e.themeLevel.level} du thème : ${esc(e.themeLevel.title)} !</span>` : ''}</div></section>
      <div class="hb-row" style="justify-content:center">
        <button class="hb-btn hb-btn--accent hb-btn--lg" id="rematch">${live ? '🔁 Revanche' : '⚔️ Rejouer'}</button>
        ${live ? '<button class="hb-btn hb-btn--lg" id="again">Nouvel adversaire</button>' : ''}
        <a class="hb-btn hb-btn--lg hb-btn--quiet" href="#/theme/${e.theme.id}">Retour au thème</a></div>
      ${window.QuorioUI ? window.QuorioUI.achievementChips(e.achievements) : ''}
      ${e.themeLevel && window.QuorioUI ? `<section class="hb-card hb-stack" style="--gap:10px"><span class="hb-eyebrow">${esc(e.theme.icon)} Niveau dans le thème</span>${window.QuorioUI.themeLevelBlock(e.themeLevel, e.theme.color)}</section>` : ''}
      <section class="hb-card"><h3 style="margin-bottom:8px">Question par question</h3>
        <table class="duel-recap"><thead><tr><th>${esc(me.name)}</th><th>Question</th><th>${esc(o.name)}</th></tr></thead><tbody>
        ${e.recap.map((r, i) => `<tr><td>${cell(r.results[you])}</td><td><strong>${esc(r.question)}</strong>${i === e.recap.length - 1 ? ' <span class="hb-chip hb-chip--accent">×2</span>' : ''}
          <div class="hb-muted hb-small">${esc(r.answer)}</div></td><td>${cell(r.results[1 - you])}</td></tr>`).join('')}</tbody></table></section></div>`;
    HB.countUp($('#end-me'), e.scores[you], 1100);
    HB.countUp($('#end-opp'), e.scores[1 - you], 1100);
    if (!view.announced) HB.sfx(e.levelUp || e.themeLevelUp ? 'level' : e.outcome);
    if (e.outcome === 'win') HB.confetti(e.levelUp || e.themeLevelUp ? 160 : 110);
    if (e.achievements && e.achievements.length && !view.announced) { view.announced = true; window.QuorioUI.announceAchievements(e.achievements); }
    if (e.rematchAsked && e.rematchAsked.includes(1 - you)) { $('#rematch').textContent = '🔁 Accepter la revanche'; $('#rematch').classList.add('duel-pulse'); }
    $('#rematch').addEventListener('click', async (ev) => {
      ev.target.disabled = true;
      const r = await emit('duel:rematch');
      if (!active()) return;
      if (r.error) { toast(r.error, 'error'); ev.target.disabled = false; return; }
      if (r.waiting) ev.target.textContent = `En attente de ${o.name}…`;
    });
    if ($('#again')) $('#again').addEventListener('click', () => startSearch());
  }

  function cell(r) {
    const cls = r.isCorrect ? 'ok' : r.ratio > 0 ? 'part' : 'ko';
    return `<span class="duel-recap__pts duel-recap__pts--${cls}">${r.answered ? '+' + r.points : '⏰'}</span>`;
  }

  return { render, leave };
})();
