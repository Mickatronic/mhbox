/* Quorio · Arcade communautaire : accueil, thèmes, défis, résultats, classements, profils, questionnaires. */
(async () => {
  const { esc, $, $$, api, toast } = HB;
  const main = $('#main');
  let me = await HB.topbar('arcade');
  const logged = () => me.authenticated;
  const staff = () => HB.isStaff(me);
  const THEME_ICONS = ['✨', '🧠', '🌍', '🎬', '🎵', '⚽', '🔬', '📚', '🏛️', '🍕', '🎮', '💻', '🧪', '🎨', '🐾', '🚀', '⚡', '🗺️', '🧮', '🗣️', '🌱', '🏆', '🎭', '🩺'];
  const THEME_COLORS = ['#3D4BFF', '#FF5A5F', '#12B886', '#FFB020', '#9B5CFF', '#FF6FB1', '#2B8CFF', '#D6FF3D'];
  const PERIODS = [['week', 'Semaine'], ['month', 'Mois'], ['all', 'Tout temps']];
  const userLink = (u, size = 'sm') => `<a href="#/joueur/${encodeURIComponent(u.username)}" class="hb-row" style="--gap:8px;text-decoration:none;color:inherit;flex-wrap:nowrap">${HB.avatar(u, size)}<strong>${esc(u.username)}</strong></a>`;
  let activeTimer = null;
  const meta = await api('/api/arcade/meta').catch(() => ({ categories: [], patterns: ['dots'], pending_reviews: null }));
  const catOf = (key) => meta.categories.find((c) => c.key === key) || { key: 'divers', icon: '✨', label: 'Divers' };
  const PATTERN_LABELS = { dots: 'Pois', grid: 'Quadrillage', diagonal: 'Rayures', waves: 'Vagues', emoji: 'Icône', confetti: 'Confettis' };

  // Motif de fond d'un thème (bannière, cartes) : calque décoratif à la couleur du thème.
  function patternLayer(t, extra = '') {
    let style = `--tc:${esc(t.color)}`;
    if (t.pattern === 'emoji') {
      // L'icône est saisie par l'utilisateur : échappée pour le SVG, puis tout est encodé (apostrophes
      // comprises, que encodeURIComponent laisse passer) pour ne jamais sortir de l'attribut style.
      const icon = esc(t.icon);
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="72" height="72"><text x="6" y="30" font-size="22">${icon}</text><text x="42" y="66" font-size="22">${icon}</text></svg>`;
      style += `;--pat:url("data:image/svg+xml,${encodeURIComponent(svg).replace(/['()]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase())}")`;
    }
    return `<span class="pat-layer pat pat--${esc(t.pattern || 'dots')} ${extra}" style='${style}' aria-hidden="true"></span>`;
  }

  function requireLogin(message = 'Connecte-toi pour jouer, apparaître dans les classements et créer des questionnaires.') {
    if (logged()) return true;
    const next = encodeURIComponent(location.pathname + location.hash);
    HB.modal({
      title: 'Rejoins la communauté 🎲', html: `<p class="hb-soft">${esc(message)}</p>`,
      actions: [{ label: 'Se connecter', kind: 'quiet', onClick: () => { location.href = `/connexion?next=${next}`; } },
        { label: 'Créer un compte', kind: 'accent', onClick: () => { location.href = `/connexion?mode=inscription&next=${next}`; } }],
    });
    return false;
  }

  window.addEventListener('hashchange', route);
  async function route() {
    if (activeTimer) { activeTimer.stop(); activeTimer = null; }
    window.QuorioDuel.leave();
    window.scrollTo(0, 0);
    const [path, qs] = location.hash.replace(/^#\/?/, '').split('?');
    const [view, arg] = path.split('/').map(decodeURIComponent);
    try {
      if (view === 'duel') return await window.QuorioDuel.render(main, new URLSearchParams(qs || ''), { me, requireLogin });
      if (view === 'theme' && arg) return await renderTheme(arg);
      if (view === 'themes') return await renderAllThemes(new URLSearchParams(qs || '').get('cat'));
      if (view === 'moderation') return await renderModeration();
      if (view === 'defi' && arg) return await renderChallenge(arg);
      if (view === 'resultat' && arg) return await renderResult(arg);
      if (view === 'classement') return await renderLeaderboard();
      if (view === 'joueur' && arg) return await renderProfile(arg);
      if (view === 'creer') return await renderQuestionnaireEditor(null, new URLSearchParams(qs || '').get('theme'));
      if (view === 'questionnaire' && arg) return await renderQuestionnaireEditor(arg);
      if (view === 'mes-questionnaires') return await renderMine();
      await renderHome();
    } catch (err) {
      main.innerHTML = `<div class="hb-empty"><div class="hb-empty__icon">😕</div>${esc(err.message)}<br><a href="#/">Retour à l'accueil de l'arcade</a></div>`;
    }
  }

  // ================================================================ cartes réutilisables
  function themeCard(t) {
    const coverage = t.seen_count !== null && t.seen_count !== undefined && t.question_count ? Math.round((100 * t.seen_count) / t.question_count) : null;
    return `<a class="hb-theme" href="#/theme/${t.id}" style="--tc:${esc(t.color)}">${patternLayer(t, 'pat-layer--card')}
      <div class="hb-row hb-row--between" style="align-items:flex-start"><span class="hb-theme__icon">${esc(t.icon)}</span>
        ${coverage !== null ? `<span class="hb-ring" style="--v:${coverage};--size:46px;--c:${esc(t.color)}" title="Questions déjà vues">${coverage}%</span>` : ''}</div>
      <span class="hb-theme__name">${esc(t.name)}</span>
      <div class="hb-theme__meta"><span class="hb-chip" title="${esc(catOf(t.category).label)}">${catOf(t.category).icon}</span><span class="hb-chip">${HB.plural(t.question_count, 'question')}</span>
        ${t.player_count ? `<span class="hb-chip">👥 ${t.player_count}</span>` : ''}${t.official_count ? '<span class="hb-chip hb-chip--ok">✔ officiel</span>' : ''}
        ${t.recent_plays ? `<span class="hb-chip hb-chip--accent">🔥 ${t.recent_plays} cette semaine</span>` : ''}</div></a>`;
  }
  const statusChip = (q) => (q.status === 'pending' ? '<span class="hb-chip hb-chip--warn">⏳ en attente de validation</span>'
    : q.status === 'rejected' ? '<span class="hb-chip hb-chip--ko">✕ refusé</span>' : '');
  const lbRows = (rows, { value = (r) => `${HB.fmtNum(r.score)} pts`, meId = me.id } = {}) => rows.map((r) => `<a class="hb-lb__row ${r.id === meId ? 'hb-lb__row--me' : ''}" data-rank="${r.rank}" href="#/joueur/${encodeURIComponent(r.username)}">
    <span class="hb-lb__rank"><span>${r.rank}</span></span>${HB.avatar(r, 'sm')}<span class="hb-lb__name">${esc(r.username)}${r.level ? ` <span class="hb-chip" style="font-size:.7rem">niv. ${r.level}</span>` : ''}</span><span class="hb-lb__score">${value(r)}</span></a>`).join('');
  function levelBlock(s, onDark = true) {
    return `<div class="lvl"><div class="lvl__badge"><span><small>niv.</small>${s.level}</span></div><div class="hb-stack hb-grow" style="--gap:6px">
      <div class="hb-row hb-row--between"><strong style="font-size:1.1rem">${esc(s.title)}</strong><span class="${onDark ? 'hb-muted' : 'hb-soft'} hb-small hb-num">${HB.fmtNum(s.xp)} / ${HB.fmtNum(s.next)} XP</span></div>
      <div class="hb-progress hb-progress--accent hb-progress--lg"><span style="--v:${s.progress}%"></span></div></div></div>`;
  }

  // Niveau dans un thème (façon QuizUp) : badge à la couleur du thème, titre, barre d'XP.
  function themeLevelBlock(l, color) {
    return `<div class="lvl"><div class="lvl__badge lvl__badge--theme" style="--tc:${esc(color)}"><span><small>niv.</small>${l.level}</span></div><div class="hb-stack hb-grow" style="--gap:6px">
      <div class="hb-row hb-row--between"><strong style="font-size:1.05rem">${esc(l.title)}</strong><span class="hb-muted hb-small hb-num">${HB.fmtNum(l.xp)} / ${HB.fmtNum(l.next)} XP</span></div>
      <div class="hb-progress hb-progress--lg"><span style="--v:${l.progress}%;--bar:${esc(color)}"></span></div>
      ${l.next_title ? `<span class="hb-muted hb-small">Prochain titre : <strong>${esc(l.next_title.title)}</strong> au niveau ${l.next_title.level}</span>` : '<span class="hb-muted hb-small">Titre maximal atteint 👑</span>'}</div></div>`;
  }
  // Annonce des succès débloqués (fin de défi, de duel, publication).
  function announceAchievements(list) {
    (list || []).forEach((a, i) => setTimeout(() => toast(`${a.icon} Succès débloqué : ${a.name}`, 'ok'), 400 + i * 900));
  }
  const achievementChips = (list) => (list && list.length ? `<section class="hb-card hb-stack" style="--gap:10px"><h3>🏅 Succès débloqué${list.length > 1 ? 's' : ''}</h3>
    <div class="ach-grid">${list.map((a) => achCard({ ...a, unlocked_at: true })).join('')}</div></section>` : '');
  function achCard(a) {
    const done = Boolean(a.unlocked_at);
    const pct = a.target ? Math.round((100 * (a.current || 0)) / a.target) : 0;
    return `<div class="ach ${done ? 'ach--done' : ''}" title="${esc(a.desc)}"><span class="ach__icon">${esc(a.icon)}</span>
      <div class="hb-stack" style="--gap:3px;min-width:0"><strong>${esc(a.name)}</strong><span class="hb-muted hb-small">${esc(a.desc)}</span>
      ${done ? (a.unlocked_at === true ? '' : `<span class="hb-small" style="color:var(--ok);font-weight:700">✔ ${HB.relTime(a.unlocked_at)}</span>`)
        : a.target > 1 ? `<div class="hb-progress"><span style="--v:${pct}%"></span></div><span class="hb-muted hb-small hb-num">${a.current} / ${a.target}</span>` : ''}</div></div>`;
  }
  window.QuorioUI = { themeLevelBlock, announceAchievements, achievementChips };

  // ================================================================ ACCUEIL
  async function renderHome() {
    const [themes, feed, week, stats] = await Promise.all([api('/api/arcade/themes'), api('/api/arcade/feed'), api('/api/arcade/leaderboard?period=week'),
      logged() ? api('/api/arcade/me').catch(() => null) : null]);
    const welcome = sessionStorage.getItem('hb-welcome'); sessionStorage.removeItem('hb-welcome');
    main.innerHTML = `<div class="hb-stack" style="--gap:28px">
      ${stats ? `<section class="hb-hero hb-stack" style="--gap:22px"><span class="hb-hero__deco">${esc(stats.avatar)}</span>
        <div class="hb-row" style="--gap:16px">${HB.avatar(stats, 'lg')}<div><span class="hb-eyebrow" style="color:var(--accent)">${welcome ? 'Bienvenue dans la communauté !' : 'Content de te revoir'}</span><h1>${esc(stats.username)}</h1></div></div>
        ${levelBlock(stats)}
        <div class="hb-stats" style="color:var(--ink)">
          <div class="hb-stat"><span class="hb-stat__value">🔥 ${stats.streak}</span><span class="hb-stat__label">jour${stats.streak > 1 ? 's' : ''} d'affilée</span></div>
          <div class="hb-stat"><span class="hb-stat__value">${HB.fmtNum(stats.weekXp)}</span><span class="hb-stat__label">XP cette semaine</span></div>
          <div class="hb-stat"><span class="hb-stat__value">${stats.attempts}</span><span class="hb-stat__label">défis joués</span></div>
          <div class="hb-stat"><span class="hb-stat__value">${stats.accuracy === null ? '—' : stats.accuracy + ' %'}</span><span class="hb-stat__label">de bonnes réponses</span></div>
          <div class="hb-stat"><a href="#/joueur/${encodeURIComponent(stats.username)}" style="color:inherit;text-decoration:none"><span class="hb-stat__value">🏅 ${stats.achievements}/${stats.achievements_total}</span></a><span class="hb-stat__label">succès</span></div>
          <div class="hb-stat"><span class="hb-stat__value">⚔️ ${stats.duels.wins}</span><span class="hb-stat__label">duel${stats.duels.wins > 1 ? 's' : ''} gagné${stats.duels.wins > 1 ? 's' : ''}</span></div></div></section>`
      : `<section class="hb-hero hb-stack" style="--gap:16px;padding:40px"><span class="hb-hero__deco">🧠</span><span class="hb-eyebrow" style="color:var(--accent)">Quorio · arcade de quiz</span>
        <h1 style="max-width:640px">Prouve que tu es le meilleur de ton thème.</h1>
        <p class="hb-muted" style="max-width:560px;font-size:1.1rem">Défis chronométrés, classements de la semaine, niveaux, et des questionnaires écrits par la communauté.</p>
        <div class="hb-row"><a class="hb-btn hb-btn--accent hb-btn--lg" href="/connexion?mode=inscription&next=/arcade">Créer mon compte</a><a class="hb-btn hb-btn--lg" href="#/themes">Parcourir les thèmes</a></div></section>`}
      <div class="hb-split">
        <div class="hb-stack" style="--gap:16px">
          ${meta.pending_reviews ? `<a class="hb-card hb-card--sticker hb-row" href="#/moderation" style="--gap:12px;text-decoration:none;color:inherit;background:var(--accent);color:var(--accent-ink)">
            <span style="font-size:1.6rem">🛡️</span><div class="hb-grow"><strong>${HB.plural(meta.pending_reviews, 'questionnaire')} à valider</strong><div class="hb-small">Les contributions des joueurs attendent ta relecture.</div></div><span>→</span></a>` : ''}
          <div class="hb-row" style="--gap:6px">${meta.categories.filter((c) => themes.some((t) => t.category === c.key)).map((c) => `<a class="hb-chip" href="#/themes?cat=${c.key}" style="text-decoration:none">${c.icon} ${esc(c.label)}</a>`).join('')}</div>
          <div class="hb-row hb-row--between"><h2>Thèmes</h2><div class="hb-row"><a class="hb-btn hb-btn--ghost hb-btn--sm" href="#/themes">Tout voir →</a><button class="hb-btn hb-btn--sm hb-btn--primary" id="new-theme">+ Nouveau thème</button></div></div>
          <div class="hb-grid" style="--min:220px">${themes.slice(0, 9).map(themeCard).join('') || '<div class="hb-empty" style="grid-column:1/-1"><div class="hb-empty__icon">🌱</div>Aucun thème pour l\'instant. Lance le premier !</div>'}</div>
          ${logged() ? '<div class="hb-row"><a class="hb-btn hb-btn--quiet" href="#/mes-questionnaires">📚 Mes questionnaires</a><a class="hb-btn hb-btn--quiet" href="#/creer">✍️ Écrire un questionnaire</a></div>' : ''}
        </div>
        <aside class="hb-stack" style="--gap:16px">
          <section class="hb-card hb-stack" style="--gap:12px"><div class="hb-row hb-row--between"><h3>🏆 Top de la semaine</h3><a href="#/classement" class="hb-small">Classement</a></div>
            <div class="hb-lb">${lbRows(week.slice(0, 5), { value: (r) => `${HB.fmtNum(r.xp)} XP` }) || '<p class="hb-muted hb-small">Personne n\'a encore joué cette semaine. La place est libre !</p>'}</div></section>
          <section class="hb-card"><h3 style="margin-bottom:6px">⚡ En direct de la communauté</h3><ul class="hb-list feed">${feed.slice(0, 12).map(feedItem).join('') || '<li class="hb-muted hb-small">Rien pour l\'instant.</li>'}</ul></section>
        </aside></div></div>`;
    $('#new-theme').addEventListener('click', () => openThemeModal());
  }

  function feedItem(f) {
    const who = `<a href="#/joueur/${encodeURIComponent(f.username)}"><strong>${esc(f.username)}</strong></a>`;
    const theme = `<a href="#/theme/${f.theme_id}">${esc(f.icon)} ${esc(f.theme_name)}</a>`;
    let text = '';
    if (f.kind === 'challenge') text = `${who} a marqué <strong>${HB.fmtNum(f.score)} pts</strong> en ${theme} (${f.correct_count}/${f.question_count})`;
    else if (f.kind === 'duel') text = `${who} a battu <strong>${esc(f.title)}</strong> en duel ${theme} (${HB.fmtNum(f.score)} – ${HB.fmtNum(f.correct_count)}) ⚔️`;
    else if (f.kind === 'duel_draw') text = `${who} et <strong>${esc(f.title)}</strong> ont fait match nul en duel ${theme} (${HB.fmtNum(f.score)} partout)`;
    else if (f.kind === 'questionnaire') text = `${who} a publié « ${esc(f.title)} » dans ${theme} · ${HB.plural(f.question_count, 'question')}`;
    else text = `${who} a créé le thème ${theme}`;
    return `<li>${HB.avatar(f, 'sm')}<div class="hb-grow"><div class="feed__text">${text}</div><div class="hb-muted hb-small">${HB.relTime(f.at)}</div></div></li>`;
  }

  async function renderAllThemes(initialCat) {
    const themes = await api('/api/arcade/themes');
    let cat = initialCat || '';
    const cats = meta.categories.filter((c) => themes.some((t) => t.category === c.key));
    main.innerHTML = `<div class="hb-stack" style="--gap:20px"><a href="#/" class="hb-btn hb-btn--ghost hb-btn--sm" style="align-self:flex-start">← Arcade</a>
      <div class="hb-row hb-row--between"><h1>Tous les thèmes</h1><button class="hb-btn hb-btn--primary" id="new-theme">+ Nouveau thème</button></div>
      <div class="hb-row"><input class="hb-input" id="q" placeholder="Rechercher un thème…" style="max-width:320px"><div class="hb-seg" id="sort">
        <button data-s="pop" aria-pressed="true">Populaires</button><button data-s="new" aria-pressed="false">Nouveaux</button><button data-s="az" aria-pressed="false">A → Z</button></div></div>
      <div class="hb-row" style="--gap:6px" id="cats"><button class="hb-chip cat-chip" data-cat="" aria-pressed="${!cat}">Toutes</button>
        ${cats.map((c) => `<button class="hb-chip cat-chip" data-cat="${c.key}" aria-pressed="${cat === c.key}">${c.icon} ${esc(c.label)}</button>`).join('')}</div>
      <div class="hb-grid" style="--min:220px" id="grid"></div></div>`;
    let sort = 'pop';
    $$('#cats button').forEach((b) => b.addEventListener('click', () => { cat = b.dataset.cat; $$('#cats button').forEach((o) => o.setAttribute('aria-pressed', String(o === b))); paint(); }));
    const paint = () => {
      const q = $('#q').value.toLowerCase();
      const list = themes.filter((t) => (!cat || t.category === cat) && (t.name.toLowerCase().includes(q) || t.description.toLowerCase().includes(q)));
      if (sort === 'new') list.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
      if (sort === 'az') list.sort((a, b) => a.name.localeCompare(b.name, 'fr'));
      $('#grid').innerHTML = list.map(themeCard).join('') || '<p class="hb-muted">Aucun thème trouvé.</p>';
    };
    $('#q').addEventListener('input', paint);
    $$('#sort button').forEach((b) => b.addEventListener('click', () => { sort = b.dataset.s; $$('#sort button').forEach((o) => o.setAttribute('aria-pressed', String(o === b))); paint(); }));
    $('#new-theme').addEventListener('click', () => openThemeModal());
    paint();
  }

  function openThemeModal(theme = null) {
    if (!requireLogin('Connecte-toi pour créer un thème.')) return;
    const state = { icon: theme ? theme.icon : THEME_ICONS[0], color: theme ? theme.color : THEME_COLORS[0], pattern: theme ? theme.pattern : 'dots' };
    const m = HB.modal({
      title: theme ? 'Modifier le thème' : 'Nouveau thème',
      html: `<div class="hb-stack"><label class="hb-field"><span class="hb-label">Nom</span><input class="hb-input" id="t-name" maxlength="60" value="${esc(theme ? theme.name : '')}" placeholder="Ex. Géographie du monde"></label>
        <label class="hb-field"><span class="hb-label">Description</span><input class="hb-input" id="t-desc" maxlength="300" value="${esc(theme ? theme.description : '')}" placeholder="De quoi parle ce thème ?"></label>
        <div class="hb-field"><span class="hb-label">Icône</span><div class="emoji-pick">${THEME_ICONS.map((i) => `<button type="button" data-icon="${i}" aria-pressed="${i === state.icon}">${i}</button>`).join('')}</div></div>
        <div class="hb-field"><span class="hb-label">Couleur</span><div class="hb-row" style="--gap:8px">${THEME_COLORS.map((c) => `<button type="button" class="hb-avatar" data-tcolor="${c}" style="--av:${c};cursor:pointer;${c === state.color ? 'outline:3px solid var(--ink);outline-offset:2px' : ''}" aria-label="${c}"></button>`).join('')}</div></div>
        <label class="hb-field"><span class="hb-label">Catégorie</span><select class="hb-select" id="t-cat">${meta.categories.map((c) => `<option value="${c.key}" ${(theme ? theme.category : 'divers') === c.key ? 'selected' : ''}>${c.icon} ${esc(c.label)}</option>`).join('')}</select></label>
        <div class="hb-field"><span class="hb-label">Motif de la bannière</span><div class="pat-pick" id="t-pat"></div></div></div>`,
      actions: [{ label: 'Annuler', kind: 'quiet' }, { label: theme ? 'Enregistrer' : 'Créer le thème', kind: 'primary', onClick: async (close, btn) => {
        btn.disabled = true;
        try {
          const body = { name: $('#t-name', m.el).value, description: $('#t-desc', m.el).value, icon: state.icon, color: state.color, category: $('#t-cat', m.el).value, pattern: state.pattern };
          const t = theme ? await api(`/api/arcade/themes/${theme.id}`, { method: 'PUT', body }) : await api('/api/arcade/themes', { method: 'POST', body });
          close(); toast(theme ? 'Thème modifié' : 'Thème créé : ajoute-lui un premier questionnaire !', 'ok');
          if (theme) route(); else location.hash = `#/theme/${t.id}`;
        } catch (err) { btn.disabled = false; toast(err.message, 'error'); }
      } }],
    });
    // Aperçu des motifs avec l'icône et la couleur choisies.
    const paintPatterns = () => {
      $('#t-pat', m.el).innerHTML = meta.patterns.map((p) => `<button type="button" class="pat-pick__btn" data-pat="${p}" aria-pressed="${p === state.pattern}">
        ${patternLayer({ ...state, pattern: p })}<span>${PATTERN_LABELS[p] || p}</span></button>`).join('');
    };
    paintPatterns();
    m.el.addEventListener('click', (e) => {
      const i = e.target.closest('[data-icon]'); const c = e.target.closest('[data-tcolor]'); const pt = e.target.closest('[data-pat]');
      if (i) { state.icon = i.dataset.icon; $$('[data-icon]', m.el).forEach((b) => b.setAttribute('aria-pressed', String(b === i))); paintPatterns(); }
      if (c) { state.color = c.dataset.tcolor; $$('[data-tcolor]', m.el).forEach((b) => { b.style.outline = b === c ? '3px solid var(--ink)' : ''; b.style.outlineOffset = '2px'; }); paintPatterns(); }
      if (pt) { state.pattern = pt.dataset.pat; paintPatterns(); }
    });
  }

  // ================================================================ THÈME
  async function renderTheme(id) {
    const t = await api(`/api/arcade/themes/${id}`);
    const mine = t.mine;
    main.innerHTML = `<div class="hb-stack" style="--gap:24px"><a href="#/themes" class="hb-btn hb-btn--ghost hb-btn--sm" style="align-self:flex-start">← Thèmes</a>
      <section class="theme-banner hb-stack" style="--tc:${esc(t.color)};--gap:18px">${patternLayer(t, 'pat-layer--banner')}
        <div class="hb-row" style="--gap:20px"><span class="theme-banner__icon">${esc(t.icon)}</span><div class="hb-stack hb-grow" style="--gap:6px">
          <h1>${esc(t.name)}</h1>${t.description ? `<p class="hb-soft">${esc(t.description)}</p>` : ''}
          <div class="hb-row" style="--gap:6px"><a class="hb-chip" href="#/themes?cat=${esc(t.category)}" style="text-decoration:none">${catOf(t.category).icon} ${esc(catOf(t.category).label)}</a><span class="hb-chip">${HB.plural(t.question_count, 'question')}</span><span class="hb-chip">${HB.plural(t.questionnaires.filter((q) => q.status === 'approved').length, 'questionnaire')}</span>
            <span class="hb-chip">👥 ${HB.plural(t.players, 'joueur')}</span><span class="hb-chip">🎯 ${HB.plural(t.plays, 'défi')}</span>${t.creator ? `<span class="hb-chip">créé par ${esc(t.creator)}</span>` : ''}</div></div>
          ${t.can_edit ? `<div class="hb-row"><button class="hb-btn hb-btn--sm" id="edit-theme">Modifier</button>${t.can_moderate ? '<button class="hb-btn hb-btn--sm hb-btn--ghost" id="del-theme">Supprimer</button>' : ''}</div>` : ''}</div>
        <div class="hb-row" style="--gap:14px;align-items:center">
          <label class="hb-row" style="--gap:8px"><span class="hb-label">Questions :</span><select class="hb-select" id="count" style="width:auto">${[5, 7, 10, 15].map((n) => `<option value="${n}" ${n === 7 ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
          <button class="hb-btn hb-btn--accent hb-btn--lg" id="play" ${t.question_count ? '' : 'disabled'}>⚡ Lancer un défi</button>
          <a class="hb-btn hb-btn--primary hb-btn--lg" ${t.question_count >= 3 ? `href="#/duel?theme=${t.id}"` : 'aria-disabled="true" title="3 questions minimum pour un duel"'}>⚔️ Duel</a>
          ${t.question_count >= 3 ? `<a class="hb-btn hb-btn--lg" href="#/duel?theme=${t.id}&ami=1">🤝 Défier un ami</a>` : ''}
          ${mine && mine.in_progress ? `<a class="hb-btn hb-btn--lg" href="#/defi/${mine.in_progress.id}">Reprendre (${mine.in_progress.current_index}/${mine.in_progress.question_count})</a>` : ''}
          <a class="hb-btn hb-btn--quiet" href="#/creer?theme=${t.id}">✍️ Écrire un questionnaire</a>
          ${logged() ? '<button class="hb-btn hb-btn--quiet" id="import" title="Fichier JSON ou CSV (même format que l\'export de la bibliothèque de quiz)">⬆ Importer</button><input type="file" id="import-file" accept=".json,.csv" hidden>' : ''}</div></section>
      <div class="hb-split"><div class="hb-stack" style="--gap:18px">
        <section class="hb-card hb-stack"><div class="hb-row hb-row--between"><h3>🏆 Classement</h3><div class="hb-seg" id="lb-tabs">
          ${[...PERIODS, ['level', '🎖 Niveaux'], ['fast', '⚡ Fast run']].map(([k, l], i) => `<button data-p="${k}" aria-pressed="${i === 0}">${l}</button>`).join('')}</div></div>
          <div class="tab-panel" id="lb"></div></section>
        <section class="hb-card hb-stack"><h3>📚 Questionnaires</h3>
          ${t.questionnaires.length ? `<ul class="hb-list">${t.questionnaires.map((q) => `<li><div class="hb-grow"><div class="hb-row" style="--gap:8px"><strong>${esc(q.title)}</strong>${q.is_official ? '<span class="hb-chip hb-chip--ok hb-badge-official"> officiel</span>' : ''}${statusChip(q)}</div>
              ${q.status === 'rejected' && q.review_note ? `<div class="hb-small" style="color:var(--ko)">Refusé : ${esc(q.review_note)}</div>` : ''}
              <div class="hb-muted hb-small">${HB.plural(q.question_count, 'question')} · par ${q.author ? `<a href="#/joueur/${encodeURIComponent(q.author)}">${esc(q.author)}</a>` : 'compte supprimé'} · ${HB.relTime(q.created_at)}</div></div>
              <div class="hb-row" style="--gap:6px">${q.status === 'approved' ? `<button class="hb-btn hb-btn--sm" data-play-qn="${q.id}">Jouer</button>` : ''}
              ${t.can_moderate && q.status === 'pending' ? '<a class="hb-btn hb-btn--sm hb-btn--accent" href="#/moderation">Relire</a>' : ''}
              ${t.can_moderate && q.status === 'approved' ? `<button class="hb-btn hb-btn--sm hb-btn--quiet" data-official="${q.id}" data-v="${!q.is_official}">${q.is_official ? 'Retirer « officiel »' : '✔ Officialiser'}</button>` : ''}
              ${(logged() && q.created_by === me.id) || t.can_moderate ? `<a class="hb-btn hb-btn--sm hb-btn--ghost" href="/api/arcade/questionnaires/${q.id}/export" download title="Exporter en JSON">⬇</a><a class="hb-btn hb-btn--sm hb-btn--ghost" href="#/questionnaire/${q.id}">Modifier</a><button class="hb-btn hb-btn--sm hb-btn--ghost" data-del-qn="${q.id}" aria-label="Supprimer">🗑</button>` : ''}</div></li>`).join('')}</ul>`
            : `<div class="hb-empty"><div class="hb-empty__icon">✍️</div>Pas encore de questions dans ce thème.<br><a href="#/creer?theme=${t.id}">Écris le premier questionnaire</a> et deviens expert du thème.</div>`}</section></div>
        <aside class="hb-stack" style="--gap:18px">
          ${mine ? `<section class="hb-card hb-stack"><h3>Ma progression</h3>${themeLevelBlock(mine.level, t.color)}<div class="hb-row" style="--gap:16px"><span class="hb-ring" style="--v:${mine.coverage};--size:88px;--c:${esc(t.color)};font-size:1.2rem">${mine.coverage}%</span>
            <div class="hb-stack" style="--gap:4px"><strong>${mine.seen} / ${t.question_count} questions vues</strong><span class="hb-muted hb-small">Les défis piochent d'abord dans celles que tu n'as jamais vues : elles rapportent plein pot, les autres moitié moins.</span></div></div>
            <div class="hb-stats"><div class="hb-stat"><span class="hb-stat__value">${mine.best ?? '—'}</span><span class="hb-stat__label">record</span></div><div class="hb-stat"><span class="hb-stat__value">${HB.fmtNum(mine.xp)}</span><span class="hb-stat__label">XP gagnée ici</span></div>
              <div class="hb-stat"><span class="hb-stat__value hb-num">${mine.duels.wins}-${mine.duels.draws}-${mine.duels.losses}</span><span class="hb-stat__label">duels (V-N-D)</span></div></div></section>`
            : '<section class="hb-card hb-stack"><h3>Ta progression</h3><p class="hb-soft hb-small">Connecte-toi pour suivre les questions déjà vues, ton record et ton XP dans ce thème.</p></section>'}
          <section class="hb-card hb-stack"><h3>🎓 Experts</h3>
            ${t.experts.length ? `<ul class="hb-list">${t.experts.map((x) => `<li>${userLink(x)}<span class="hb-grow"></span>${x.tagged_by === 'staff' ? '<span class="hb-chip hb-chip--brand">désigné</span>' : '<span class="hb-chip">auteur</span>'}
              ${t.can_moderate ? `<button class="hb-btn hb-btn--ghost hb-btn--sm" data-unexpert="${x.id}" aria-label="Retirer">✕</button>` : ''}</li>`).join('')}</ul>` : '<p class="hb-muted hb-small">Écris un questionnaire pour devenir expert de ce thème.</p>'}
            ${t.can_moderate ? '<form class="hb-row" id="add-expert" style="--gap:6px;flex-wrap:nowrap"><input class="hb-input" name="u" placeholder="Pseudo à désigner" required><button class="hb-btn hb-btn--sm">Ajouter</button></form>' : ''}</section></aside></div></div>`;

    const loadLb = async (period) => {
      const box = $('#lb');
      box.innerHTML = '<p class="hb-muted">Chargement…</p>';
      const r = await api(`/api/arcade/themes/${t.id}/leaderboard?period=${period}`);
      // Le niveau du thème s'affiche à droite : on retire la pastille de niveau général de la ligne.
      if (period === 'level') [...r.top, ...(r.me ? [r.me] : [])].forEach((x) => { x.lvl = x.level; x.level = undefined; });
      const value = period === 'fast' ? (x) => HB.fmtMs(x.duration_ms)
        : period === 'level' ? (x) => `niv. ${x.lvl} · <span class="hb-muted hb-small">${esc(x.title)}</span>` : (x) => `${HB.fmtNum(x.score)} pts`;
      box.innerHTML = r.top.length ? `<div class="hb-lb">${lbRows(r.top, { value })}${r.me && !r.top.some((x) => x.id === r.me.id) ? `<div class="hb-center hb-muted">⋯</div>${lbRows([r.me], { value })}` : ''}</div>
        ${period === 'level' ? '<p class="hb-hint" style="margin-top:10px">Niveaux : XP cumulée dans ce thème, défis et duels compris.</p>' : ''}
        ${period === 'fast' ? '<p class="hb-hint" style="margin-top:10px">Fast run : défis sans aucune faute, 5 questions minimum, classés au temps de réponse cumulé.</p>' : ''}`
        : `<div class="hb-empty" style="padding:24px">${period === 'fast' ? 'Aucun défi parfait pour l\'instant. À toi de jouer !' : 'Aucun défi terminé sur cette période.'}</div>`;
    };
    $$('#lb-tabs button').forEach((b) => b.addEventListener('click', () => { $$('#lb-tabs button').forEach((o) => o.setAttribute('aria-pressed', String(o === b))); loadLb(b.dataset.p); }));
    loadLb('week');

    const startChallenge = async (body) => {
      if (!requireLogin()) return;
      try {
        const c = await api('/api/arcade/challenges', { method: 'POST', body });
        if (c.fully_explored) toast('Tu as vu toutes les questions de ce thème : chaque bonne réponse rapporte moitié moins. Écris-en de nouvelles !', 'info');
        sessionStorage.setItem(`hb-challenge-${c.attempt_id}`, JSON.stringify(c));
        location.hash = `#/defi/${c.attempt_id}`;
      } catch (err) { toast(err.message, 'error'); }
    };
    $('#play').addEventListener('click', () => startChallenge({ theme_id: t.id, count: Number($('#count').value) }));
    main.firstElementChild.addEventListener('click', async (e) => {
      const play = e.target.closest('[data-play-qn]');
      const off = e.target.closest('[data-official]');
      const del = e.target.closest('[data-del-qn]');
      const unexp = e.target.closest('[data-unexpert]');
      if (play) return startChallenge({ theme_id: t.id, questionnaire_id: Number(play.dataset.playQn), count: 30 });
      try {
        if (off) { await api(`/api/arcade/questionnaires/${off.dataset.official}/official`, { method: 'PATCH', body: { is_official: off.dataset.v === 'true' } }); toast('Statut mis à jour', 'ok'); route(); }
        if (del && await HB.confirm('Supprimer ce questionnaire et ses questions ?', { confirmLabel: 'Supprimer', danger: true })) { await api(`/api/arcade/questionnaires/${del.dataset.delQn}`, { method: 'DELETE' }); toast('Questionnaire supprimé', 'ok'); route(); }
        if (unexp) { await api(`/api/arcade/themes/${t.id}/experts/${unexp.dataset.unexpert}`, { method: 'DELETE' }); route(); }
      } catch (err) { toast(err.message, 'error'); }
    });
    if ($('#edit-theme')) $('#edit-theme').addEventListener('click', () => openThemeModal(t));
    if ($('#import')) {
      $('#import').addEventListener('click', () => $('#import-file').click());
      $('#import-file').addEventListener('change', async (e) => {
        const file = e.target.files[0];
        e.target.value = '';
        if (!file) return;
        try {
          const r = await api(`/api/arcade/themes/${t.id}/import`, { method: 'POST',
            body: { format: /\.csv$/i.test(file.name) ? 'csv' : 'json', content: await file.text(), title: file.name.replace(/\.(csv|json)$/i, '') } });
          toast(`${HB.plural(r.question_count, 'question')} importée${r.question_count > 1 ? 's' : ''} en ${HB.plural(r.questionnaires.length, 'questionnaire')}`
            + `${r.skipped ? ` (${r.skipped} non notée${r.skipped > 1 ? 's' : ''} ignorée${r.skipped > 1 ? 's' : ''})` : ''}`
            + `${r.status === 'pending' ? ' : en attente de validation par un prof.' : '.'}`, 'ok');
          announceAchievements(r.achievements);
          route();
        } catch (err) { toast(err.message, 'error'); }
      });
    }
    if ($('#del-theme')) $('#del-theme').addEventListener('click', async () => {
      if (!(await HB.confirm(`Supprimer le thème « ${t.name} », ses questionnaires et ses classements ?`, { confirmLabel: 'Supprimer', danger: true }))) return;
      try { await api(`/api/arcade/themes/${t.id}`, { method: 'DELETE' }); toast('Thème supprimé', 'ok'); location.hash = '#/themes'; } catch (err) { toast(err.message, 'error'); }
    });
    if ($('#add-expert')) $('#add-expert').addEventListener('submit', async (e) => {
      e.preventDefault();
      try { await api(`/api/arcade/themes/${t.id}/experts`, { method: 'POST', body: { username: e.target.u.value } }); toast('Expert ajouté', 'ok'); route(); } catch (err) { toast(err.message, 'error'); }
    });
  }

  // ================================================================ DÉFI
  async function renderChallenge(id) {
    if (!requireLogin()) { main.innerHTML = ''; return; }
    const cached = sessionStorage.getItem(`hb-challenge-${id}`);
    sessionStorage.removeItem(`hb-challenge-${id}`);
    const first = cached ? JSON.parse(cached) : await api(`/api/arcade/challenges/${id}/question`);
    if (first.completed) { location.replace(`#/resultat/${id}`); return; }
    const theme = first.theme;
    const results = [];
    let q = first;

    const paint = () => {
      main.innerHTML = `<div class="play-wrap">
        <div class="hb-row hb-row--between"><a class="hb-row" href="#/theme/${theme.id}" style="--gap:10px;text-decoration:none;color:inherit"><span class="hb-theme__icon" style="--tc:${esc(theme.color)};width:40px;height:40px;font-size:1.3rem">${esc(theme.icon)}</span><strong>${esc(theme.name)}</strong></a>
          <span class="hb-chip hb-chip--accent hb-num" style="font-size:1rem;padding:6px 12px"><span id="pts">${HB.fmtNum(q.score)}</span> pts</span></div>
        <div class="dots">${Array.from({ length: q.total }, (_, i) => `<i class="${results[i] || (i === q.index ? 'cur' : '')}"></i>`).join('')}</div>
        <div id="timer"></div>
        <div class="hb-row hb-row--between"><span class="hb-eyebrow">Question ${q.index + 1} / ${q.total}</span><span class="hb-chip">${HB.TYPE_ICONS[q.type]} ${esc(q.typeLabel || '')}</span></div>
        <div class="q-big">${esc(q.question)}</div><div id="answer"></div><div id="feedback"></div></div>`;
      const ui = HB.answerUI($('#answer'), q, (sub) => answer(sub, ui));
      activeTimer = HB.timer($('#timer'), q.remainingMs, q.time * 1000, () => { if (!ui.isLocked()) { ui.lock(); answer(ui.draft(), ui); } }, { tick: true });
    };

    async function answer(sub, ui) {
      ui.lock();
      if (activeTimer) activeTimer.stop();
      let r;
      try { r = await api(`/api/arcade/challenges/${id}/answer`, { method: 'POST', body: { submission: sub } }); } catch (err) { toast(err.message, 'error'); return; }
      results[r.index] = r.isCorrect ? 'ok' : r.ratio > 0 ? 'part' : 'ko';
      HB.markTiles($('#answer'), r.correctIndexes);
      const kind = r.isCorrect ? 'ok' : r.ratio > 0 ? 'partial' : 'ko';
      const title = r.late ? 'Temps écoulé ⏰' : r.isCorrect ? 'Bonne réponse !' : r.ratio > 0 ? `Presque ! ${Math.round(r.ratio * 100)} %` : 'Raté…';
      $('#feedback').innerHTML = `<div class="hb-feedback hb-feedback--${kind} hb-stack" style="--gap:10px"><div class="hb-row hb-row--between"><h2>${title}</h2><span class="hb-feedback__points" style="margin:0">+${r.points}</span></div>
        <div class="hb-row" style="justify-content:center;--gap:6px">${r.points ? (r.wasNew ? '<span class="hb-chip hb-chip--accent">✨ Nouvelle question · points pleins</span>' : '<span class="hb-chip">Déjà vue · points ×0,5</span>') : ''}</div>
        ${!r.isCorrect ? `<p style="font-weight:700">Réponse : ${esc(r.correctText)}</p>` : ''}
        <button class="hb-btn hb-btn--lg hb-btn--block" id="next" style="--btn-bg:var(--bg-elev);--btn-ink:var(--ink)">${r.completed ? 'Voir mon résultat 🏁' : 'Question suivante →'} <span class="hb-muted hb-small">(Entrée)</span></button></div>`;
      HB.sfx(r.isCorrect ? 'ok' : 'ko');
      if (r.points) { HB.countUp($('#pts'), (Number(String($('#pts').textContent).replace(/\D/g, '')) || 0) + r.points); HB.floatPoints($('#pts'), `+${r.points}`, 'is-me'); }
      if (r.isCorrect) HB.confetti(24);
      const go = async () => {
        document.removeEventListener('keydown', onKey);
        if (r.completed) { location.hash = `#/resultat/${id}`; return; }  // succès annoncés sur la page de résultat
        try { q = await api(`/api/arcade/challenges/${id}/question`); paint(); } catch (err) { toast(err.message, 'error'); }
      };
      const onKey = (e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } };
      setTimeout(() => document.addEventListener('keydown', onKey), 150);
      window.addEventListener('hashchange', () => document.removeEventListener('keydown', onKey), { once: true });
      $('#next').addEventListener('click', go);
      $('#next').focus({ preventScroll: true });
      $('#feedback').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
    paint();
  }

  // ================================================================ RÉSULTAT
  async function renderResult(id) {
    const r = await api(`/api/arcade/challenges/${id}/result`);
    if (r.status !== 'completed') { location.replace(`#/defi/${id}`); return; }
    me = await HB.me(true);
    main.innerHTML = `<div class="play-wrap" style="max-width:760px">
      <section class="hb-hero hb-center hb-stack" style="--gap:10px;align-items:center"><span class="hb-hero__deco">${esc(r.icon)}</span>
        <span class="hb-eyebrow" style="color:var(--accent)">${esc(r.icon)} ${esc(r.theme_name)} · défi terminé</span>
        <div class="result-score hb-num">${HB.fmtNum(r.score)}<span style="font-size:.35em"> pts</span></div>
        <div class="hb-row" style="justify-content:center">${r.personal_best ? '<span class="hb-chip hb-chip--accent">🎉 Nouveau record perso</span>' : ''}
          <span class="hb-chip" style="background:rgba(255,255,255,.12);color:inherit">🏅 ${HB.rankLabel(r.theme_rank)} du thème</span>
          ${r.level_up ? `<span class="hb-chip hb-chip--accent">⬆ Niveau ${r.level.level} : ${esc(r.level.title)} !</span>` : ''}
          ${r.theme_level_up ? `<span class="hb-chip hb-chip--accent">${esc(r.icon)} Niveau ${r.theme_level.level} du thème : ${esc(r.theme_level.title)} !</span>` : ''}</div></section>
      <div class="hb-stats"><div class="hb-stat"><span class="hb-stat__value">${r.correct_count}/${r.question_count}</span><span class="hb-stat__label">bonnes réponses</span></div>
        <div class="hb-stat"><span class="hb-stat__value">${HB.fmtMs(r.duration_ms)}</span><span class="hb-stat__label">temps de réponse</span></div>
        <div class="hb-stat"><span class="hb-stat__value">${r.new_count}</span><span class="hb-stat__label">nouvelles questions</span></div>
        <div class="hb-stat"><span class="hb-stat__value">${r.coverage} %</span><span class="hb-stat__label">du thème exploré</span></div></div>
      ${achievementChips(r.achievements)}
      <div class="hb-grid" style="--min:280px"><section class="hb-card hb-stack" style="--gap:10px"><span class="hb-eyebrow">${esc(r.icon)} Niveau dans le thème</span>${themeLevelBlock(r.theme_level, r.color)}</section>
        <section class="hb-card hb-stack" style="--gap:10px"><span class="hb-eyebrow">Niveau général</span>${levelBlock(r.level, false)}</section></div>
      <section class="hb-card"><h3 style="margin-bottom:6px">Détail</h3><ul class="hb-list">${r.answers.map((a) => `<li><span class="hb-chip ${a.is_correct ? 'hb-chip--ok' : a.ratio > 0 ? 'hb-chip--warn' : 'hb-chip--ko'}">${a.position + 1}</span>
        <div class="hb-grow"><strong>${esc(a.question_text)}</strong><div class="hb-muted hb-small">${a.is_correct ? '' : `Réponse : ${esc(a.correct_answer)} · `}${HB.fmtMs(a.response_ms)}${a.was_new ? ' · ✨ nouvelle' : ''}</div></div><strong class="hb-num">+${a.points}</strong></li>`).join('')}</ul></section>
      <div class="hb-row" style="justify-content:center"><button class="hb-btn hb-btn--accent hb-btn--lg" id="again">⚡ Rejouer</button><a class="hb-btn hb-btn--lg" href="#/theme/${r.theme_id}">Classement du thème</a></div></div>`;
    if (r.personal_best || r.level_up || r.theme_level_up) HB.confetti(r.level_up || r.theme_level_up ? 160 : 90);
    HB.sfx(r.level_up || r.theme_level_up ? 'level' : r.personal_best ? 'win' : 'go');
    const shownKey = `hb-ach-shown-${id}`;
    if (r.achievements.length && !sessionStorage.getItem(shownKey)) { sessionStorage.setItem(shownKey, '1'); announceAchievements(r.achievements); HB.confetti(120); }
    $('#again').addEventListener('click', async () => {
      try {
        const c = await api('/api/arcade/challenges', { method: 'POST', body: { theme_id: r.theme_id, count: r.question_count } });
        sessionStorage.setItem(`hb-challenge-${c.attempt_id}`, JSON.stringify(c));
        location.hash = `#/defi/${c.attempt_id}`;
      } catch (err) { toast(err.message, 'error'); }
    });
  }

  // ================================================================ CLASSEMENT GÉNÉRAL
  async function renderLeaderboard() {
    main.innerHTML = `<div class="hb-container--narrow hb-stack" style="--gap:20px;margin:0 auto"><a href="#/" class="hb-btn hb-btn--ghost hb-btn--sm" style="align-self:flex-start">← Arcade</a>
      <div class="hb-row hb-row--between"><h1>🏆 Classement général</h1><div class="hb-seg" id="tabs">${PERIODS.map(([k, l], i) => `<button data-p="${k}" aria-pressed="${i === 0}">${l}</button>`).join('')}</div></div>
      <p class="hb-soft">L'XP, c'est la somme des points gagnés en défi, tous thèmes confondus.</p><div id="lb"></div></div>`;
    const load = async (p) => {
      const rows = await api(`/api/arcade/leaderboard?period=${p}`);
      $('#lb').innerHTML = rows.length ? `<div class="hb-lb">${lbRows(rows, { value: (r) => `${HB.fmtNum(r.xp)} XP` })}</div>` : '<div class="hb-empty">Personne n\'a encore joué sur cette période.</div>';
    };
    $$('#tabs button').forEach((b) => b.addEventListener('click', () => { $$('#tabs button').forEach((o) => o.setAttribute('aria-pressed', String(o === b))); load(b.dataset.p); }));
    load('week');
  }

  // ================================================================ PROFIL
  async function renderProfile(username) {
    const p = await api(`/api/arcade/profile/${encodeURIComponent(username)}`);
    main.innerHTML = `<div class="hb-stack" style="--gap:24px">
      <section class="hb-hero hb-stack" style="--gap:20px"><span class="hb-hero__deco">${esc(p.avatar)}</span>
        <div class="hb-row" style="--gap:20px">${HB.avatar(p, 'xl')}<div class="hb-stack" style="--gap:6px"><div class="hb-row" style="--gap:8px"><h1>${esc(p.username)}</h1>${p.role !== 'joueur' ? `<span class="hb-chip hb-chip--accent">${HB.ROLE_LABELS[p.role]}</span>` : ''}</div>
          ${p.bio ? `<p class="hb-muted">${esc(p.bio)}</p>` : ''}<span class="hb-muted hb-small">Membre depuis ${new Date(p.member_since).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' })}</span>
          ${p.is_me ? '<a class="hb-btn hb-btn--sm" href="/compte" style="align-self:flex-start">Modifier mon profil</a>' : ''}</div></div>
        ${levelBlock(p)}
        <div class="hb-stats" style="color:var(--ink)"><div class="hb-stat"><span class="hb-stat__value">${p.global_rank ? '#' + p.global_rank : '—'}</span><span class="hb-stat__label">classement général</span></div>
          <div class="hb-stat"><span class="hb-stat__value">🔥 ${p.streak}</span><span class="hb-stat__label">série en cours</span></div>
          <div class="hb-stat"><span class="hb-stat__value">${p.attempts}</span><span class="hb-stat__label">défis</span></div>
          <div class="hb-stat"><span class="hb-stat__value">${p.accuracy === null ? '—' : p.accuracy + ' %'}</span><span class="hb-stat__label">de réussite</span></div>
          <div class="hb-stat"><span class="hb-stat__value hb-num">${p.duel_record.wins}-${p.duel_record.draws}-${p.duel_record.losses}</span><span class="hb-stat__label">duels (V-N-D)</span></div></div></section>
      ${p.experts.length ? `<section class="hb-row" style="--gap:8px"><span class="hb-label">🎓 Expert en</span>${p.experts.map((x) => `<a class="hb-chip hb-chip--brand" href="#/theme/${x.id}" style="text-decoration:none">${esc(x.icon)} ${esc(x.name)}</a>`).join('')}</section>` : ''}
      <section class="hb-card hb-stack"><div class="hb-row hb-row--between"><h3>🏅 Succès</h3><span class="hb-chip hb-num">${p.achievements.filter((a) => a.unlocked_at).length} / ${p.achievements.length}</span></div>
        <div class="ach-grid">${[...p.achievements].sort((a, b) => Boolean(b.unlocked_at) - Boolean(a.unlocked_at)).map(achCard).join('')}</div></section>
      <div class="hb-split"><div class="hb-stack" style="--gap:18px">
        <section class="hb-card hb-stack"><h3>Thèmes joués</h3>${p.themes.length ? p.themes.map((t) => {
          const cov = t.total ? Math.round((100 * t.seen) / t.total) : 0;
          return `<a href="#/theme/${t.id}" class="hb-row" style="--gap:14px;text-decoration:none;color:inherit;flex-wrap:nowrap"><span class="hb-theme__icon" style="--tc:${esc(t.color)};width:44px;height:44px;font-size:1.4rem">${esc(t.icon)}</span>
            <div class="hb-grow hb-stack" style="--gap:6px"><div class="hb-row hb-row--between"><strong>${esc(t.name)}${t.expert ? ' 🎓' : ''} <span class="hb-chip" style="font-size:.72rem">niv. ${t.theme_level.level} · ${esc(t.theme_level.title)}</span></strong><span class="hb-muted hb-small">${HB.fmtNum(t.xp)} XP · record ${t.best}</span></div>
            <div class="hb-progress"><span style="--v:${cov}%;--bar:${esc(t.color)}"></span></div><span class="hb-muted hb-small">${cov} % des questions vues · ${HB.plural(t.attempts, 'défi')}</span></div></a>`;
        }).join('') : '<p class="hb-muted">Pas encore de défi joué.</p>'}</section>
        ${p.authored.length ? `<section class="hb-card"><h3 style="margin-bottom:6px">Questionnaires publiés</h3><ul class="hb-list">${p.authored.map((q) => `<li><span style="font-size:1.4rem">${esc(q.icon)}</span><div class="hb-grow"><strong>${esc(q.title)}</strong> ${q.is_official ? '<span class="hb-chip hb-chip--ok">✔ officiel</span>' : ''}
          <div class="hb-muted hb-small"><a href="#/theme/${q.theme_id}">${esc(q.theme_name)}</a> · ${HB.plural(q.question_count, 'question')}</div></div></li>`).join('')}</ul></section>` : ''}</div>
        <aside class="hb-stack" style="--gap:18px">${p.duels.length ? `<section class="hb-card"><h3 style="margin-bottom:6px">⚔️ Derniers duels</h3><ul class="hb-list">${p.duels.map((x) => `<li>
          <span class="hb-chip ${x.outcome === 'win' ? 'hb-chip--ok' : x.outcome === 'loss' ? 'hb-chip--ko' : ''}">${{ win: 'V', loss: 'D', draw: 'N' }[x.outcome]}</span>
          <div class="hb-grow"><strong>${x.opponent_type === 'ghost' ? '👻 ' : x.opponent_type === 'bot' ? '🤖 ' : ''}${esc(x.opponent)}</strong>
          <div class="hb-muted hb-small"><a href="#/theme/${x.theme_id}">${esc(x.icon)} ${esc(x.theme_name)}</a> · ${HB.relTime(x.created_at)}</div></div>
          <strong class="hb-num" style="white-space:nowrap">${HB.fmtNum(x.score)} – ${HB.fmtNum(x.opponent_score)}</strong></li>`).join('')}</ul></section>` : ''}
        <section class="hb-card"><h3 style="margin-bottom:6px">Derniers défis</h3><ul class="hb-list">${p.recent.map((a) => `<li><span style="font-size:1.3rem">${esc(a.icon)}</span><div class="hb-grow"><a href="#/theme/${a.theme_id}"><strong>${esc(a.theme_name)}</strong></a>
          <div class="hb-muted hb-small">${a.correct_count}/${a.question_count} · ${HB.relTime(a.completed_at)}</div></div><strong class="hb-num">${HB.fmtNum(a.score)}</strong></li>`).join('') || '<li class="hb-muted hb-small">Aucun défi.</li>'}</ul></section></aside></div></div>`;
  }

  // ================================================================ QUESTIONNAIRES
  // ================================================================ MODÉRATION (profs, admin)
  async function renderModeration() {
    if (!staff()) { main.innerHTML = '<div class="hb-empty"><div class="hb-empty__icon">🛡️</div>Réservé aux profs.<br><a href="#/">Retour</a></div>'; return; }
    const { pending, recent } = await api('/api/arcade/moderation');
    const qView = (q, i) => `<li><span class="hb-chip">${i + 1}</span><div class="hb-grow"><strong>${esc(q.q)}</strong>
      <div class="hb-small hb-muted">${HB.TYPE_ICONS[q.type] || ''} ${esc(q.typeLabel || q.type)}${q.choices ? ' · ' + q.choices.map(esc).join(' / ') : ''} · ${q.time} s</div>
      <div class="hb-small" style="color:var(--ok);font-weight:700">✔ ${esc(q.answer)}</div></div></li>`;
    main.innerHTML = `<div class="hb-container--narrow hb-stack" style="--gap:20px;margin:0 auto"><a href="#/" class="hb-btn hb-btn--ghost hb-btn--sm" style="align-self:flex-start">← Arcade</a>
      <div class="hb-row hb-row--between"><h1>🛡️ Contributions à valider</h1><span class="hb-chip hb-num">${pending.length}</span></div>
      <p class="hb-soft">Les questionnaires des joueurs n'entrent dans les défis et les duels qu'une fois validés. Vérifie l'exactitude des réponses et le ton ; en cas de refus, explique à l'auteur quoi corriger.</p>
      ${pending.length ? pending.map((p) => `<section class="hb-card hb-stack" data-qn="${p.id}">
        <div class="hb-row hb-row--between" style="align-items:flex-start"><div class="hb-stack" style="--gap:4px"><h3>${esc(p.title)}</h3>
          <div class="hb-row hb-small hb-muted" style="--gap:6px"><a href="#/theme/${p.theme_id}">${esc(p.icon)} ${esc(p.theme_name)}</a> · par ${p.author ? `<a href="#/joueur/${encodeURIComponent(p.author)}">${esc(p.author)}</a>` : 'compte supprimé'}
            ${p.author_approved ? `(${HB.plural(p.author_approved, 'questionnaire')} déjà validé${p.author_approved > 1 ? 's' : ''})` : '(première contribution)'} · ${HB.relTime(p.submitted_at)}</div></div>
          <span class="hb-chip">${HB.plural(p.questions.length, 'question')}</span></div>
        <ul class="hb-list">${p.questions.map(qView).join('')}</ul>
        <div class="hb-row" style="justify-content:flex-end"><a class="hb-btn hb-btn--ghost" href="#/questionnaire/${p.id}">Corriger</a>
          <button class="hb-btn hb-btn--quiet" data-reject="${p.id}">✕ Refuser</button><button class="hb-btn hb-btn--accent" data-approve="${p.id}">✔ Valider</button></div></section>`).join('')
        : '<div class="hb-empty"><div class="hb-empty__icon">🎉</div>Rien à valider pour l\'instant.</div>'}
      ${recent.length ? `<section class="hb-card"><h3 style="margin-bottom:6px">Décisions récentes</h3><ul class="hb-list">${recent.map((r) => `<li>${r.status === 'approved' ? '<span class="hb-chip hb-chip--ok">✔</span>' : r.status === 'rejected' ? '<span class="hb-chip hb-chip--ko">✕</span>' : '<span class="hb-chip hb-chip--warn">⏳</span>'}
        <div class="hb-grow"><strong>${esc(r.title)}</strong><div class="hb-muted hb-small">${esc(r.icon)} ${esc(r.theme_name)} · ${esc(r.author || '—')} · par ${esc(r.reviewer || '—')} ${HB.relTime(r.reviewed_at)}${r.review_note ? ` · « ${esc(r.review_note)} »` : ''}</div></div></li>`).join('')}</ul></section>` : ''}</div>`;
    main.firstElementChild.addEventListener('click', async (e) => {
      const ok = e.target.closest('[data-approve]'); const ko = e.target.closest('[data-reject]');
      if (ok) {
        ok.disabled = true;
        try { await api(`/api/arcade/questionnaires/${ok.dataset.approve}/review`, { method: 'POST', body: { decision: 'approve' } }); toast('Validé : ses questions entrent dans les défis', 'ok'); meta.pending_reviews = Math.max(0, (meta.pending_reviews || 1) - 1); route(); }
        catch (err) { ok.disabled = false; toast(err.message, 'error'); }
      }
      if (ko) {
        const m = HB.modal({ title: 'Refuser ce questionnaire', html: `<label class="hb-field"><span class="hb-label">Message pour l'auteur</span>
            <textarea class="hb-textarea" id="note" rows="4" maxlength="500" placeholder="Ex. la question 3 a deux bonnes réponses possibles…"></textarea></label>`,
          actions: [{ label: 'Annuler', kind: 'quiet' }, { label: 'Refuser', kind: 'primary', onClick: async (close, btn) => {
            btn.disabled = true;
            try { await api(`/api/arcade/questionnaires/${ko.dataset.reject}/review`, { method: 'POST', body: { decision: 'reject', note: $('#note', m.el).value } }); close(); toast('Refusé, l\'auteur verra ton message', 'ok'); meta.pending_reviews = Math.max(0, (meta.pending_reviews || 1) - 1); route(); }
            catch (err) { btn.disabled = false; toast(err.message, 'error'); }
          } }] });
      }
    });
  }

  async function renderMine() {
    if (!requireLogin()) { main.innerHTML = ''; return; }
    const list = await api('/api/arcade/questionnaires/mine');
    main.innerHTML = `<div class="hb-stack" style="--gap:20px"><a href="#/" class="hb-btn hb-btn--ghost hb-btn--sm" style="align-self:flex-start">← Arcade</a>
      <div class="hb-row hb-row--between"><h1>Mes questionnaires</h1><a class="hb-btn hb-btn--primary" href="#/creer">✍️ Nouveau questionnaire</a></div>
      ${list.length ? `<div class="hb-card" style="--pad:6px 18px"><ul class="hb-list">${list.map((q) => `<li><span class="hb-theme__icon" style="--tc:${esc(q.color)};width:44px;height:44px;font-size:1.3rem">${esc(q.icon)}</span>
        <div class="hb-grow"><strong>${esc(q.title)}</strong> ${q.is_official ? '<span class="hb-chip hb-chip--ok">✔ officiel</span>' : ''} ${statusChip(q)}
        ${q.status === 'rejected' && q.review_note ? `<div class="hb-small" style="color:var(--ko)">Refusé : ${esc(q.review_note)} — corrige-le puis enregistre pour le renvoyer.</div>` : ''}<div class="hb-muted hb-small"><a href="#/theme/${q.theme_id}">${esc(q.theme_name)}</a> · ${HB.plural(q.question_count, 'question')} · ${HB.plural(q.times_answered, 'réponse')} de joueurs</div></div>
        <a class="hb-btn hb-btn--sm" href="#/questionnaire/${q.id}">Modifier</a></li>`).join('')}</ul></div>`
        : '<div class="hb-empty"><div class="hb-empty__icon">✍️</div>Tu n\'as encore rien publié. Écris un questionnaire : tu deviendras expert de son thème.</div>'}</div>`;
  }

  async function renderQuestionnaireEditor(id, themeId) {
    if (!requireLogin('Connecte-toi pour écrire un questionnaire.')) { main.innerHTML = ''; return; }
    const [themes, qn] = await Promise.all([api('/api/arcade/themes'), id ? api(`/api/arcade/questionnaires/${id}`) : null]);
    if (!themes.length) { main.innerHTML = '<div class="hb-empty"><div class="hb-empty__icon">🌱</div>Crée d\'abord un thème depuis l\'accueil de l\'arcade.<br><a href="#/">Retour</a></div>'; return; }
    const selected = qn ? qn.theme_id : Number(themeId) || themes[0].id;
    main.innerHTML = `<div class="hb-container--narrow hb-stack" style="--gap:20px;margin:0 auto">
      <a href="${qn ? `#/theme/${qn.theme_id}` : '#/'}" class="hb-btn hb-btn--ghost hb-btn--sm" style="align-self:flex-start">← Retour</a>
      <h1>${qn ? 'Modifier le questionnaire' : 'Nouveau questionnaire'}</h1>
      <section class="hb-card hb-card--sticker hb-stack"><div class="hb-row" style="align-items:flex-end">
        <label class="hb-field hb-grow"><span class="hb-label">Titre</span><input class="hb-input" id="title" maxlength="100" value="${esc(qn ? qn.title : '')}" placeholder="Ex. Capitales d'Europe"></label>
        <label class="hb-field"><span class="hb-label">Thème</span><select class="hb-select" id="theme" ${qn ? 'disabled' : ''}>${themes.map((t) => `<option value="${t.id}" ${t.id === selected ? 'selected' : ''}>${esc(t.icon)} ${esc(t.name)}</option>`).join('')}</select></label></div>
        <p class="hb-hint">Les questions rejoignent la réserve du thème : chaque défi en pioche au hasard. Vérifie bien tes réponses, la communauté compte sur toi !
          ${staff() ? '' : '<br>Un prof relit chaque questionnaire (et chaque modification) avant qu\'il entre dans les défis et les duels.'}</p></section>
      <div id="editor"></div>
      <div class="hb-row" style="justify-content:flex-end"><button class="hb-btn hb-btn--accent hb-btn--lg" id="publish">${qn ? 'Enregistrer' : '🚀 Publier'}</button></div></div>`;
    const editor = HB.questionEditor($('#editor'), qn ? qn.questions : [{ type: 'qcm', q: '', choices: ['', '', '', ''], correct: [0], time: 20 }],
      { types: ['qcm', 'vrai_faux', 'texte_libre', 'curseur', 'puzzle', 'association'], maxTime: 60 });
    $('#publish').addEventListener('click', async () => {
      const body = { title: $('#title').value, theme_id: Number($('#theme').value), questions: editor.get() };
      try {
        const r = qn ? await api(`/api/arcade/questionnaires/${qn.id}`, { method: 'PUT', body }) : await api('/api/arcade/questionnaires', { method: 'POST', body });
        if (r.status === 'pending') toast(qn ? 'Enregistré et renvoyé en validation : un prof va le relire.' : 'Envoyé ! Un prof va le relire avant qu\'il entre dans les défis.', 'ok');
        else { toast(qn ? 'Questionnaire enregistré' : 'Publié ! Tu es désormais expert de ce thème 🎓', 'ok'); if (!qn) HB.confetti(80); }
        announceAchievements(r.achievements);
        location.hash = `#/theme/${body.theme_id}`;
      } catch (err) { toast(err.message, 'error'); }
    });
  }

  route();
})();
