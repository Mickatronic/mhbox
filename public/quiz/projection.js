/* Quorio, mode classe : écran de projection du prof (rythme piloté ou tableau de bord autonome). */
(() => {
  const { esc, $, $$ } = HB;
  const stage = $('#stage');
  const foot = $('#foot');
  const pin = new URLSearchParams(location.search).get('pin');
  let game = null; let players = []; let join = null; let tick = null; let lastProgress = null;

  $('#fs').addEventListener('click', () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen().catch(() => {})));
  if (!pin) { stage.innerHTML = '<p>Code de partie manquant. <a href="/quiz">Retour aux quiz</a></p>'; return; }

  const socket = io('/quiz');
  const emit = (event, payload = {}) => new Promise((resolve) => socket.emit(event, payload, (r) => {
    if (r && r.error) HB.toast(r.error, 'error');
    resolve(r || {});
  }));
  const setFoot = (html) => { foot.innerHTML = html; };
  const stopTick = () => { clearInterval(tick); tick = null; };

  socket.on('connect', async () => {
    const r = await new Promise((resolve) => socket.emit('host:join', { pin }, resolve));
    if (r.error) {
      stage.innerHTML = `<div class="hb-stack hb-center"><div style="font-size:3rem">🔒</div><h2>${esc(r.error)}</h2>
        <p><a class="hb-btn hb-btn--primary" href="/connexion?next=${encodeURIComponent(location.pathname + location.search)}">Se connecter</a> <a class="hb-btn" href="/quiz">Mes quiz</a></p></div>`;
      return;
    }
    game = r.game; players = r.players;
    if (r.phase !== 'lobby') game._started = true;
    $('#title-chip').textContent = game.title;
    $('#pin-chip').innerHTML = `PIN <strong class="hb-num">${game.pin}</strong>`;
    if (!join) join = await HB.api(`/api/quiz/games/${game.id}/join`).catch(() => null);
    if (r.phase === 'lobby') renderLobby();
    else if (game.pacing === 'self' && lastProgress) renderDashboard(lastProgress);
  });

  socket.on('players', (list) => {
    players = list;
    if ($('#lobby-players')) paintLobbyPlayers();
  });
  socket.on('answers', ({ count, total }) => { const el = $('#answers-count'); if (el) el.textContent = `${count} / ${total}`; });
  socket.on('question', renderQuestion);
  socket.on('reveal', renderReveal);
  socket.on('end', renderEnd);
  socket.on('progress', (p) => { lastProgress = p; if (game && game.pacing === 'self' && (game._started || $('#dash'))) renderDashboard(p); });
  socket.on('started', () => { if (game) game._started = true; if (lastProgress) renderDashboard(lastProgress); });

  // ------------------------------------------------------------ salle d'attente
  function settingsChips() {
    return [
      game.mode === 'homework' ? '🏠 Devoir maison' : game.pacing === 'self' ? '🏃 Rythme autonome' : '🎓 Rythme piloté',
      game.speed ? '⚡ Points selon la rapidité' : '⚖️ Points fixes, égalités possibles',
      game.revealMode === 'at_end' ? '⏳ Correction à la fin' : '👀 Correction après chaque question',
      `${game.total} questions`,
    ].map((t) => `<span class="hb-chip">${t}</span>`).join('');
  }

  function renderLobby() {
    stopTick();
    stage.innerHTML = `
      <div class="join">${join ? `<img src="${join.qr}" alt="QR code pour rejoindre">` : ''}
        <div class="hb-stack" style="--gap:10px"><span class="hb-eyebrow">Rejoins la partie sur</span><span class="join__url">${esc(join ? join.display : location.host)}</span>
          <span class="hb-eyebrow" style="margin-top:8px">avec le code</span><span class="hb-pin">${esc(game.pin)}</span></div></div>
      <div class="hb-row" style="justify-content:center">${settingsChips()}</div>
      <div class="hb-stack" style="--gap:12px;align-items:center"><div class="answers-count" id="lobby-count"></div><div class="hb-players" id="lobby-players"></div></div>`;
    paintLobbyPlayers();
  }
  function paintLobbyPlayers() {
    $('#lobby-count').textContent = game.className
      ? `${players.length} / ${game.classSize} élèves de ${game.className}`
      : players.length ? HB.plural(players.length, 'joueur') : 'En attente des joueurs…';
    $('#lobby-players').innerHTML = players.map((p) => `<span class="hb-player ${p.connected ? '' : 'is-off'}">${esc(p.nickname)}<button data-kick="${p.id}" title="Retirer ${esc(p.nickname)}" aria-label="Retirer">✕</button></span>`).join('');
    setFoot(`<button class="hb-btn hb-btn--accent hb-btn--lg" id="start" ${players.length ? '' : 'disabled'}>${game.pacing === 'self' ? '▶ Ouvrir la partie' : '▶ Lancer le quiz'}</button>
      <button class="hb-btn hb-btn--ghost" id="end">Annuler la partie</button>`);
    $('#start').addEventListener('click', () => emit('host:start'));
    bindEnd();
  }
  stage.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-kick]');
    if (b && await HB.confirm('Retirer ce joueur de la partie ?', { confirmLabel: 'Retirer', danger: true })) emit('host:kick', { playerId: Number(b.dataset.kick) });
  });
  function bindEnd() {
    const b = $('#end');
    if (b) b.addEventListener('click', async () => {
      if (await HB.confirm('Terminer la partie maintenant ? Le classement sera figé.', { confirmLabel: 'Terminer', danger: true })) emit('host:end');
    });
  }

  // ------------------------------------------------------------ question (rythme piloté)
  function questionBody(q) {
    if (q.type === 'qcm' || q.type === 'vrai_faux') {
      return `<div class="hb-tiles tiles-big" style="width:min(1200px,100%)">${q.choices.map((c, i) => `<div class="hb-tile" data-i="${i}">${HB.shape(i)}<span>${esc(c)}</span></div>`).join('')}</div>
        ${q.multiple ? '<span class="hb-chip hb-chip--accent">Plusieurs bonnes réponses</span>' : ''}`;
    }
    if (q.type === 'curseur') return `<div class="hb-card" style="font-size:1.4rem">🎚️ Choisis une valeur entre <strong>${q.min}</strong> et <strong>${q.max}</strong> ${esc(q.unit || '')}</div>`;
    if (q.type === 'puzzle') return `<div class="hb-order" style="width:min(700px,100%)">${q.items.map((it) => `<div class="hb-order__item" style="grid-template-columns:1fr;font-size:1.3rem">${esc(it.text)}</div>`).join('')}</div>`;
    if (q.type === 'association') {
      return `<div class="hb-row" style="gap:40px;align-items:flex-start;font-size:1.3rem"><div class="hb-stack" style="--gap:8px">${q.lefts.map((l) => `<div class="hb-card" style="--pad:12px 18px">${esc(l.text)}</div>`).join('')}</div>
        <div class="hb-stack" style="--gap:8px">${q.rights.map((r) => `<div class="hb-card hb-card--sunken" style="--pad:12px 18px">${esc(r.text)}</div>`).join('')}</div></div>`;
    }
    const msg = { texte_libre: '⌨️ Écris ta réponse sur ton téléphone', nuage_mots: '☁️ Un mot ou une expression : le nuage s\'affichera ensuite', question_ouverte: '📝 Rédige ta réponse sur ton téléphone' };
    return `<div class="hb-card" style="font-size:1.4rem">${msg[q.type] || ''}</div>`;
  }

  function renderQuestion(q) {
    stopTick();
    stage.innerHTML = `
      <div class="q-head"><div class="hb-row"><span class="hb-chip hb-chip--ink">Question ${q.index + 1} / ${q.total}</span><span class="hb-chip">${HB.TYPE_ICONS[q.type]} ${esc(q.typeLabel || '')}</span></div>
        <div class="countdown" id="countdown">${Math.ceil(q.remainingMs / 1000)}</div>
        <div class="hb-stack" style="--gap:2px;text-align:right"><span class="hb-eyebrow">Réponses</span><span class="answers-count hb-num" id="answers-count">0 / ${players.filter((p) => p.connected).length}</span></div></div>
      <div class="hb-qtext">${esc(q.question)}</div>${questionBody(q)}`;
    const end = Date.now() + q.remainingMs;
    tick = setInterval(() => {
      const left = Math.max(0, Math.ceil((end - Date.now()) / 1000));
      const el = $('#countdown');
      if (!el) return stopTick();
      el.textContent = left;
      el.classList.toggle('is-low', left <= 5);
      if (left <= 0) stopTick();
    }, 250);
    setFoot(`<button class="hb-btn hb-btn--lg" id="reveal">Révéler maintenant</button><button class="hb-btn hb-btn--ghost" id="end">Terminer</button>`);
    $('#reveal').addEventListener('click', () => emit('host:reveal'));
    bindEnd();
  }

  // ------------------------------------------------------------ révélation
  function revealBody(r) {
    const s = r.stats || {};
    if ((r.type === 'qcm' || r.type === 'vrai_faux') && s.counts) {
      const total = s.counts.reduce((a, b) => a + b, 0) || 1;
      const max = Math.max(1, ...s.counts);
      return `<div class="hb-bars">${r.choices.map((c, i) => `<div class="hb-bar ${r.correctIndexes.includes(i) ? 'is-correct' : ''}" style="--tile:${HB.TILE_COLORS[i]};${r.correctIndexes.includes(i) ? '' : 'opacity:.55'}">
        <span class="hb-avatar hb-avatar--sm" style="--av:${HB.TILE_COLORS[i]};color:#fff">${HB.shape(i)}</span><span class="hb-bar__label" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(c)}</span>
        <div class="hb-bar__track"><div class="hb-bar__fill" style="--v:0%" data-v="${(100 * s.counts[i]) / max}"></div></div><span class="hb-num">${s.counts[i]} · ${Math.round((100 * s.counts[i]) / total)} %</span></div>`).join('')}</div>`;
    }
    if (r.type === 'curseur') {
      const pct = (v) => ((v - r.min) / (r.max - r.min)) * 100;
      return `<div class="slider-viz"><div class="slider-viz__track"></div>
        ${r.tolerance ? `<div class="slider-viz__zone" style="left:${pct(r.correctValue - r.tolerance)}%;width:${pct(r.correctValue + r.tolerance) - pct(r.correctValue - r.tolerance)}%"></div>` : ''}
        ${(s.values || []).map((v) => `<div class="slider-viz__dot" style="left:${Math.min(100, Math.max(0, pct(v)))}%"></div>`).join('')}
        <div class="slider-viz__correct" style="left:${pct(r.correctValue)}%"><span>${r.correctValue} ${esc(r.unit || '')}</span></div></div>
        <div class="hb-row hb-row--between hb-muted" style="width:min(900px,100%)"><span>${r.min}</span><span>${HB.plural((s.values || []).length, 'réponse')}</span><span>${r.max}</span></div>`;
    }
    if (r.type === 'nuage_mots') {
      const words = s.words || [];
      if (!words.length) return '<p class="hb-muted">Aucune réponse reçue.</p>';
      const max = Math.max(...words.map((w) => w.count));
      const colors = ['var(--a0)', 'var(--a1)', 'var(--a2)', 'var(--a3)', 'var(--a4)', 'var(--a5)', 'var(--accent)'];
      return `<div class="hb-cloud">${words.map((w, i) => `<span style="font-size:${1.1 + (w.count / max) * 3.4}rem;color:${colors[i % colors.length]};animation:hb-pop .4s ${i * 0.03}s both">${esc(w.text)}</span>`).join('')}</div>`;
    }
    if (r.type === 'question_ouverte') {
      const list = s.responses || [];
      return list.length ? `<div class="responses">${list.map((x, i) => `<div class="hb-card" style="animation-delay:${i * 0.04}s"><div class="hb-eyebrow">${esc(x.nickname)}</div><p style="margin-top:6px;font-size:1.1rem">${esc(x.text)}</p></div>`).join('')}</div>`
        : '<p class="hb-muted">Aucune réponse reçue.</p>';
    }
    const correct = `<div class="hb-card hb-card--sticker" style="font-size:1.5rem;--pad:18px 26px;background:var(--ok);color:#fff">✓ ${esc(r.correctText)}</div>`;
    if (r.type === 'texte_libre') {
      return `${correct}${(s.words || []).length ? `<div class="hb-row" style="justify-content:center;max-width:1000px">${s.words.map((w) => `<span class="hb-chip ${w.correct ? 'hb-chip--ok' : ''}" style="font-size:1.05rem;padding:8px 14px">${esc(w.text)} · ${w.count}</span>`).join('')}</div>` : ''}`;
    }
    if (r.type === 'puzzle') {
      return `<div class="hb-order" style="width:min(700px,100%)">${r.correctOrder.map((t, i) => `<div class="hb-order__item" style="grid-template-columns:34px 1fr;font-size:1.25rem"><span class="hb-order__rank">${i + 1}</span><span>${esc(t)}</span></div>`).join('')}</div>${statsLine(s)}`;
    }
    if (r.type === 'association') {
      return `<div class="hb-stack" style="--gap:8px;width:min(760px,100%)">${r.correctPairs.map((p) => `<div class="hb-pair" style="font-size:1.2rem"><div class="hb-pair__left">${esc(p.left)}</div><span>→</span><div class="hb-card" style="--pad:10px 14px">${esc(p.right)}</div></div>`).join('')}</div>${statsLine(s)}`;
    }
    return correct;
  }
  const statsLine = (s) => `<div class="hb-row" style="justify-content:center"><span class="hb-chip hb-chip--ok">${s.full || 0} sans faute</span><span class="hb-chip hb-chip--warn">${s.partial || 0} en partie</span><span class="hb-chip hb-chip--ko">${s.zero || 0} raté</span><span class="hb-chip">réussite moyenne ${s.avg || 0} %</span></div>`;

  function renderReveal(r) {
    stopTick();
    const lb = r.graded ? `<div class="lb-mini"><div class="hb-lb">${r.leaderboard.slice(0, 5).map((p) => `<div class="hb-lb__row" data-rank="${p.rank}"><span class="hb-lb__rank"><span>${p.rank}</span></span><span></span>
      <span class="hb-lb__name">${esc(p.nickname)}${p.gain ? `<span class="gain">+${p.gain}</span>` : ''}</span><span class="hb-lb__score">${HB.fmtNum(p.score)}</span></div>`).join('')}</div></div>` : '';
    stage.innerHTML = `<div class="hb-row" style="justify-content:center"><span class="hb-chip hb-chip--ink">Question ${r.index + 1} / ${r.total}</span><span class="hb-chip">${r.answeredCount} / ${r.playerCount} ont répondu</span></div>
      <div class="hb-qtext" style="font-size:clamp(1.4rem,3vw,2.2rem)">${esc(r.question)}</div>${revealBody(r)}${lb}`;
    requestAnimationFrame(() => $$('[data-v]', stage).forEach((el) => { el.style.setProperty('--v', `${el.dataset.v}%`); }));
    setFoot(`<button class="hb-btn hb-btn--accent hb-btn--lg" id="next">${r.isLast ? '🏆 Voir le podium' : 'Question suivante →'}</button><button class="hb-btn hb-btn--ghost" id="end">Terminer</button>`);
    $('#next').addEventListener('click', () => emit('host:next'));
    bindEnd();
  }

  document.addEventListener('keydown', (e) => {
    if ((e.key === ' ' || e.key === 'ArrowRight') && !e.target.closest('input, textarea, button')) {
      const b = $('#next') || $('#start');
      if (b && !b.disabled) { e.preventDefault(); b.click(); }
    }
  });

  // ------------------------------------------------------------ tableau de bord (autonome / devoir)
  function renderDashboard(p) {
    if (!game) return;
    stopTick();
    const finished = p.players.filter((x) => x.finished).length;
    const avg = p.players.length ? Math.round(p.players.reduce((s, x) => s + x.score, 0) / p.players.length) : 0;
    stage.innerHTML = `<div class="dash hb-stack" style="--gap:20px;text-align:left">
      <div class="hb-row hb-row--between"><div class="hb-stack" style="--gap:4px"><span class="hb-eyebrow">${game.mode === 'homework' ? 'Devoir maison' : 'Rythme autonome'} · code</span>
        <span class="hb-pin" style="font-size:3.4rem">${esc(game.pin)}</span>${join ? `<span class="hb-muted">${esc(join.display)}</span>` : ''}</div>
        ${join ? `<img src="${join.qr}" alt="QR code" style="width:130px;height:130px;border-radius:12px;background:#fff;padding:6px">` : ''}</div>
      ${game.deadline ? `<span class="hb-chip hb-chip--warn" style="align-self:flex-start">⏰ Se ferme le ${HB.fmtDate(game.deadline)}</span>` : ''}
      <div class="hb-stats"><div class="hb-stat"><span class="hb-stat__value">${p.players.length}${game.className ? ` / ${game.classSize}` : ''}</span><span class="hb-stat__label">${game.className ? `élèves de ${esc(game.className)}` : 'joueurs'}</span></div>
        <div class="hb-stat"><span class="hb-stat__value">${finished}</span><span class="hb-stat__label">ont terminé</span></div>
        <div class="hb-stat"><span class="hb-stat__value">${HB.fmtNum(avg)}</span><span class="hb-stat__label">score moyen</span></div></div>
      <div class="hb-card" id="dash" style="--pad:8px 18px">${p.players.length ? `<table class="hb-table"><thead><tr><th>Rang</th><th>Joueur</th><th style="width:40%">Progression</th><th>Score</th></tr></thead><tbody>
        ${p.players.map((x) => `<tr style="${x.connected || x.finished ? '' : 'opacity:.5'}"><td><strong>${x.rank}</strong></td><td><strong>${esc(x.nickname)}</strong>${x.finished ? ' <span class="hb-chip hb-chip--ok">✓ terminé</span>' : ''}</td>
          <td><div class="hb-row" style="--gap:10px;flex-wrap:nowrap"><div class="hb-progress hb-grow"><span style="--v:${(100 * Math.min(x.current, p.total)) / p.total}%;--bar:${x.finished ? 'var(--ok)' : 'var(--brand)'}"></span></div><span class="hb-num hb-small">${Math.min(x.current, p.total)}/${p.total}</span></div></td>
          <td class="hb-num"><strong>${HB.fmtNum(x.score)}</strong></td></tr>`).join('')}</tbody></table>` : '<p class="hb-muted" style="padding:20px 0">En attente des joueurs…</p>'}</div></div>`;
    const started = game._started || p.players.some((x) => x.current > 0);
    setFoot(`${started ? '' : '<button class="hb-btn hb-btn--accent hb-btn--lg" id="start">▶ Ouvrir la partie</button>'}<button class="hb-btn hb-btn--danger" id="end">Clôturer et voir le podium</button>`);
    if ($('#start')) $('#start').addEventListener('click', () => emit('host:start'));
    bindEnd();
  }

  // ------------------------------------------------------------ fin
  function renderEnd({ leaderboard }) {
    stopTick();
    const top = [1, 2, 3].map((rank) => leaderboard.filter((p) => p.rank === rank));
    const step = (n, list) => (list.length ? `<div class="hb-podium__step hb-podium__step--${n}"><div class="hb-podium__name">${list.map((p) => esc(p.nickname)).join('<br>')}</div>
      <div class="hb-muted hb-num">${HB.fmtNum(list[0].score)} pts</div><div class="hb-podium__block">${n}</div></div>` : '<div></div>');
    stage.innerHTML = `<h1>🏆 Podium</h1><div class="hb-podium" style="width:min(720px,100%)">${step(2, top[1])}${step(1, top[0])}${step(3, top[2])}</div>
      <div class="lb-mini"><div class="hb-lb">${leaderboard.slice(3, 15).map((p) => `<div class="hb-lb__row" data-rank="${p.rank}"><span class="hb-lb__rank"><span>${p.rank}</span></span><span></span><span class="hb-lb__name">${esc(p.nickname)}</span><span class="hb-lb__score">${HB.fmtNum(p.score)}</span></div>`).join('')}</div></div>`;
    if (leaderboard.length) HB.confetti(140);
    setFoot(`<a class="hb-btn hb-btn--primary hb-btn--lg" href="/quiz#/partie/${game.id}">Résultats détaillés</a><a class="hb-btn hb-btn--lg" href="/quiz">Mes quiz</a>`);
  }
})();
