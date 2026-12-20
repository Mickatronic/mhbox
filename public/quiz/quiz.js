/* Quorio, mode classe : espace prof (bibliothèque, éditeur, lancement, historique, résultats). */
(async () => {
  const { esc, $, $$, api, toast } = HB;
  const main = $('#main');
  const me = await HB.topbar('quiz');
  if (!me.authenticated) { location.replace('/connexion?next=/quiz'); return; }
  if (!HB.isStaff(me)) { main.innerHTML = '<div class="hb-empty"><div class="hb-empty__icon">🔒</div>Le quiz en classe est réservé aux comptes prof. <a href="/arcade">Va plutôt jouer dans l\'arcade →</a></div>'; return; }

  const COLORS = ['#3D4BFF', '#FF5A5F', '#12B886', '#FFB020', '#9B5CFF', '#FF6FB1', '#2B8CFF', '#16142B'];
  const MODE_LABEL = (g) => (g.mode === 'homework' ? '🏠 Devoir' : g.pacing === 'self' ? '🏃 Autonome' : '🎓 Piloté');
  const STATUS = { lobby: ['Salle d\'attente', 'warn'], question: ['En cours', 'ko'], reveal: ['En cours', 'ko'], active: ['Ouverte', 'ko'], ended: ['Terminée', ''] };
  const statusChip = (g) => { const [l, k] = STATUS[g.status] || [g.status, '']; return `<span class="hb-chip ${k ? 'hb-chip--' + k : ''}">${g.status !== 'ended' ? '<span class="live-dot"></span>' : ''} ${l}</span>`; };
  const projectionUrl = (pin) => `/quiz/projection?pin=${pin}`;
  let editor = null; let dirty = false;

  window.addEventListener('beforeunload', (e) => { if (dirty) { e.preventDefault(); e.returnValue = ''; } });
  window.addEventListener('hashchange', () => route());

  async function route() {
    const h = location.hash.replace(/^#\/?/, '').split('/');
    editor = null; dirty = false;
    try {
      if (h[0] === 'quiz' && h[1] && h[2] === 'historique') return await renderHistory(h[1]);
      if (h[0] === 'quiz' && h[1]) return await renderEditor(h[1]);
      if (h[0] === 'partie' && h[1]) return await renderResults(h[1]);
      if (h[0] === 'classes') return await renderClasses();
      if (h[0] === 'classe' && h[1]) return await renderClassReport(h[1]);
      await renderLibrary();
    } catch (err) {
      main.innerHTML = `<div class="hb-empty"><div class="hb-empty__icon">😕</div>${esc(err.message)}<br><a href="#/">Retour à la bibliothèque</a></div>`;
    }
  }

  // ================================================================ BIBLIOTHÈQUE
  async function renderLibrary() {
    const [quizzes, games] = await Promise.all([api('/api/quiz/quizzes'), api('/api/quiz/games')]);
    const open = games.filter((g) => g.status !== 'ended');
    const players = games.reduce((s, g) => s + g.player_count, 0);
    main.innerHTML = `<div class="hb-stack" style="--gap:26px">
      <section class="hb-hero"><span class="hb-hero__deco">📝</span>
        <div class="hb-row hb-row--between" style="align-items:flex-end">
          <div class="hb-stack" style="--gap:8px"><span class="hb-eyebrow" style="color:var(--accent)">Quorio · mode classe</span><h1>Mes quiz</h1>
            <p class="hb-muted">Projette un quiz en direct, laisse chacun avancer à son rythme ou donne-le en devoir.</p></div>
          <div class="hb-row"><a class="hb-btn" href="#/classes">👥 Suivi des classes</a><button class="hb-btn" id="import">⬆ Importer</button><button class="hb-btn hb-btn--accent" id="new">+ Nouveau quiz</button></div>
        </div>
        <div class="hb-stats" style="margin-top:22px;color:var(--ink)">
          <div class="hb-stat"><span class="hb-stat__value">${quizzes.length}</span><span class="hb-stat__label">quiz</span></div>
          <div class="hb-stat"><span class="hb-stat__value">${games.length}</span><span class="hb-stat__label">parties lancées</span></div>
          <div class="hb-stat"><span class="hb-stat__value">${HB.fmtNum(players)}</span><span class="hb-stat__label">participations</span></div>
        </div></section>
      ${open.length ? `<section class="hb-card hb-stack" style="border:2px solid var(--ko)"><div class="hb-row"><span class="live-dot"></span><h3>Parties ouvertes</h3></div>
        <ul class="hb-list">${open.map((g) => `<li><div class="hb-grow"><strong>${esc(g.title)}</strong><div class="hb-muted hb-small">PIN <strong class="hb-num">${g.pin}</strong> · ${MODE_LABEL(g)}${g.class_name ? ` · 👥 ${esc(g.class_name)}` : ''} · ${HB.plural(g.player_count, 'joueur')}${g.deadline ? ` · jusqu'au ${HB.fmtDate(g.deadline)}` : ''}</div></div>
          ${statusChip(g)}<a class="hb-btn hb-btn--sm hb-btn--primary" href="${projectionUrl(g.pin)}" target="_blank" rel="noopener">Projection ↗</a></li>`).join('')}</ul></section>` : ''}
      <section class="hb-stack">
        <div class="hb-row hb-row--between"><h2>Bibliothèque</h2>${quizzes.length > 4 ? '<input class="hb-input" id="search" placeholder="Rechercher…" style="max-width:260px">' : ''}</div>
        <div class="hb-grid" id="grid">${quizzes.length ? '' : `<div class="hb-empty" style="grid-column:1/-1"><div class="hb-empty__icon">✨</div>Aucun quiz pour l'instant.<br>Crée ton premier quiz ou importe un fichier JSON / CSV (y compris un export de l'ancien Quorio).</div>`}</div>
      </section>
      ${games.length ? `<section class="hb-stack"><h2>Dernières parties</h2><div class="hb-card hb-table-wrap" style="--pad:6px 14px"><table class="hb-table"><thead><tr><th>Quiz</th><th>Format</th><th>Classe</th><th>Joueurs</th><th>Moyenne</th><th>Date</th><th></th></tr></thead><tbody>
        ${games.slice(0, 12).map((g) => `<tr><td><strong>${esc(g.title)}</strong></td><td>${MODE_LABEL(g)}</td><td>${g.class_name ? `<a href="#/classe/${g.class_id}">${esc(g.class_name)}</a>` : '<span class="hb-muted">pseudo libre</span>'}</td><td class="hb-num">${g.player_count}</td><td class="hb-num">${g.avg_score ?? '—'}</td>
          <td class="hb-muted hb-small">${HB.relTime(g.created_at)}</td><td><a class="hb-btn hb-btn--sm hb-btn--quiet" href="#/partie/${g.id}">Résultats</a></td></tr>`).join('')}</tbody></table></div></section>` : ''}
    </div>`;
    const paintGrid = (filter = '') => {
      const list = quizzes.filter((q) => q.title.toLowerCase().includes(filter.toLowerCase()));
      if (!quizzes.length) return;
      $('#grid').innerHTML = list.map((q) => `<article class="hb-card hb-card--sticker qcard" style="--tc:${esc(q.color)}"><div class="qcard__band"></div>
        <div class="qcard__body"><div class="qcard__title">${esc(q.title)}</div>
          ${q.description ? `<p class="hb-soft hb-small">${esc(q.description)}</p>` : ''}
          <div class="hb-row" style="--gap:6px;margin-top:auto"><span class="hb-chip">${HB.plural(q.question_count, 'question')}</span>
            <span class="hb-chip">${q.game_count ? `joué ${HB.relTime(q.last_played_at)}` : 'jamais joué'}</span></div></div>
        <div class="qcard__foot"><button class="hb-btn hb-btn--ok hb-btn--sm" data-launch="${q.id}" ${q.question_count ? '' : 'disabled'}>▶ Lancer</button>
          <a class="hb-btn hb-btn--sm" href="#/quiz/${q.id}">Éditer</a>
          <button class="hb-btn hb-btn--ghost hb-btn--sm" data-menu="${q.id}" aria-label="Plus d'actions">•••</button></div></article>`).join('') || '<p class="hb-muted">Aucun résultat.</p>';
    };
    paintGrid();
    if ($('#search')) $('#search').addEventListener('input', (e) => paintGrid(e.target.value));
    $('#new').addEventListener('click', async () => {
      const q = await api('/api/quiz/quizzes', { method: 'POST', body: { title: 'Nouveau quiz', color: COLORS[Math.floor(Math.random() * COLORS.length)] } });
      location.hash = `#/quiz/${q.id}`;
    });
    $('#import').addEventListener('click', () => $('#import-file').click());
    // Écouteur posé sur le contenu de la page (remplacé à chaque navigation, donc jamais en double).
    main.firstElementChild.addEventListener('click', (e) => {
      const launch = e.target.closest('[data-launch]');
      const menu = e.target.closest('[data-menu]');
      if (launch) openLaunch(quizzes.find((q) => q.id === Number(launch.dataset.launch)));
      if (menu) openMenu(menu, quizzes.find((q) => q.id === Number(menu.dataset.menu)));
    });
  }

  function openMenu(anchor, q) {
    $$('.menu').forEach((m) => m.remove());
    const m = document.createElement('div');
    m.className = 'menu';
    m.innerHTML = `<button data-a="dup">⧉ Dupliquer</button><a href="#/quiz/${q.id}/historique">🕘 Historique des parties</a>
      <a href="/api/quiz/quizzes/${q.id}/export?format=json">⬇ Exporter en JSON</a><a href="/api/quiz/quizzes/${q.id}/export?format=csv">⬇ Exporter en CSV (tableur)</a>
      <button data-a="del" style="color:var(--ko)">🗑 Supprimer</button>`;
    const r = anchor.getBoundingClientRect();
    m.style.top = `${r.bottom + window.scrollY + 6}px`;
    m.style.left = `${Math.max(8, r.right + window.scrollX - 200)}px`;
    document.body.appendChild(m);
    const close = (e) => { if (!m.contains(e.target) && e.target !== anchor) { m.remove(); document.removeEventListener('mousedown', close); } };
    setTimeout(() => document.addEventListener('mousedown', close), 0);
    m.addEventListener('click', async (e) => {
      const a = e.target.closest('[data-a]');
      if (!a) { m.remove(); return; }
      m.remove();
      if (a.dataset.a === 'dup') { await api(`/api/quiz/quizzes/${q.id}/duplicate`, { method: 'POST' }); toast('Quiz dupliqué', 'ok'); route(); }
      if (a.dataset.a === 'del' && await HB.confirm(`Supprimer « ${q.title} » ? Les résultats des parties déjà jouées sont conservés.`, { confirmLabel: 'Supprimer', danger: true })) {
        await api(`/api/quiz/quizzes/${q.id}`, { method: 'DELETE' }); toast('Quiz supprimé', 'ok'); route();
      }
    });
  }

  $('#import-file').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    const isCsv = /\.csv$/i.test(file.name);
    try {
      const text = await file.text();
      const q = await api('/api/quiz/quizzes/import', { method: 'POST', body: { format: isCsv ? 'csv' : 'json', content: text, title: file.name.replace(/\.(csv|json)$/i, '') } });
      toast(`« ${q.title} » importé (${HB.plural(q.question_count, 'question')})`, 'ok');
      location.hash = `#/quiz/${q.id}`;
    } catch (err) { toast(err.message, 'error'); }
  });

  // ================================================================ LANCEMENT
  async function openLaunch(quiz) {
    const classes = await api('/api/quiz/classes').catch(() => []);
    const lastClass = localStorage.getItem('quiz-last-class') || '';
    const choice = (name, value, icon, title, sub, checked) => `<label class="hb-choice"><input type="radio" name="${name}" value="${value}" ${checked ? 'checked' : ''}>
      <span class="hb-choice__icon">${icon}</span><span><span class="hb-choice__title">${title}</span><br><span class="hb-choice__sub">${sub}</span></span></label>`;
    const tomorrow = new Date(Date.now() + 7 * 86400000); tomorrow.setHours(20, 0, 0, 0);
    const local = new Date(tomorrow.getTime() - tomorrow.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    const m = HB.modal({
      title: `Lancer « ${quiz.title} »`, wide: true,
      html: `<form class="hb-stack" style="--gap:18px" id="launch">
        <div class="hb-field"><span class="hb-label">Format</span><div class="hb-choices">
          ${choice('mode', 'live', '📡', 'En direct', 'Projeté en classe', true)}${choice('mode', 'homework', '🏠', 'Devoir maison', 'Chacun chez soi, avec une date limite')}</div></div>
        <label class="hb-field"><span class="hb-label">Qui joue ?</span>
          <select class="hb-select" name="class_id" style="max-width:420px">
            <option value="">Pseudo libre (sans classe)</option>
            ${classes.map((c) => `<option value="${c.id}" ${String(c.id) === lastClass ? 'selected' : ''} ${c.student_count ? '' : 'disabled'}>👥 ${esc(c.name)} · ${HB.plural(c.student_count, 'élève')}</option>`).join('')}
          </select>
          <span class="hb-hint" id="class-hint"></span></label>
        <div class="hb-field" data-when="live"><span class="hb-label">Rythme</span><div class="hb-choices">
          ${choice('pacing', 'host', '🎓', 'Piloté', 'Tout le monde avance ensemble', true)}${choice('pacing', 'self', '🏃', 'Autonome', 'Chacun à son rythme, tableau de bord pour toi')}</div></div>
        <label class="hb-field" data-when="homework" hidden><span class="hb-label">Date limite</span><input class="hb-input" type="datetime-local" name="deadline" value="${local}" style="max-width:280px">
          <span class="hb-hint">Le devoir se ferme tout seul à cette date.</span></label>
        <div class="hb-field"><span class="hb-label">Correction pour les élèves</span><div class="hb-choices">
          ${choice('reveal_mode', 'after_each', '👀', 'Après chaque question', 'Feedback immédiat', true)}${choice('reveal_mode', 'at_end', '⏳', 'Seulement à la fin', 'Le suspense est gardé')}</div></div>
        <div class="hb-field"><span class="hb-label">Récapitulatif final</span><div class="hb-choices">
          ${choice('show_recap', 'answers', '📋', 'Avec le corrigé', 'Détail question par question', true)}${choice('show_recap', 'scores_only', '🔒', 'Score seulement', 'Sans les bonnes réponses')}</div></div>
        <label class="hb-check"><input type="checkbox" name="speed" checked> Points selon la rapidité</label>
        <p class="hb-hint" id="speed-hint">Une bonne réponse rapporte 100 points, plus un bonus jusqu'à 100 points si elle est donnée vite.</p>
      </form>`,
      actions: [{ label: 'Annuler', kind: 'quiet' }, { label: '▶ Lancer la partie', kind: 'ok', onClick: launch }],
    });
    const form = $('#launch', m.el);
    const sync = () => {
      const mode = form.mode.value;
      $$('[data-when]', form).forEach((el) => { el.hidden = el.dataset.when !== mode; });
      $('#class-hint', form).innerHTML = form.class_id.value
        ? 'Chaque élève choisit son nom dans la liste de la classe : tu verras qui n\'a pas joué et son suivi d\'un quiz à l\'autre.'
        : `Chacun choisit un pseudo.${classes.length ? '' : ' Pour suivre tes élèves, crée une classe dans <a href="/seance">Séances › Classes &amp; étudiants</a>.'}`;
      $('#speed-hint', form).textContent = form.speed.checked
        ? 'Une bonne réponse rapporte 100 points, plus un bonus jusqu\'à 100 points si elle est donnée vite.'
        : 'Points fixes : 100 par bonne réponse, le temps ne compte pas. Des égalités sont possibles.';
    };
    form.addEventListener('change', sync); sync();
    async function launch(close, btn) {
      btn.disabled = true;
      const mode = form.mode.value;
      try {
        const g = await api('/api/quiz/games', { method: 'POST', body: {
          quiz_id: quiz.id, mode, pacing: form.pacing.value, reveal_mode: form.reveal_mode.value, show_recap: form.show_recap.value,
          speed_scoring: form.speed.checked, class_id: form.class_id.value ? Number(form.class_id.value) : null, deadline: mode === 'homework' && form.deadline.value ? new Date(form.deadline.value).toISOString() : null,
        } });
        localStorage.setItem('quiz-last-class', form.class_id.value);
        close();
        if (mode === 'homework') return showHomework(g);
        window.open(projectionUrl(g.pin), '_blank', 'noopener');
        toast(`Partie ouverte, PIN ${g.pin}`, 'ok');
        route();
      } catch (err) { btn.disabled = false; toast(err.message, 'error'); }
    }
  }

  function showHomework(g) {
    const link = `${location.origin}/quiz/jouer?pin=${g.pin}`;
    HB.modal({
      title: 'Devoir prêt à partager 🏠',
      html: `<div class="hb-stack hb-center" style="--gap:14px"><span class="hb-eyebrow">Code PIN</span><div class="hb-pin" style="font-size:4rem">${g.pin}</div>
        <div class="hb-row" style="--gap:8px;flex-wrap:nowrap"><input class="hb-input" readonly value="${esc(link)}" id="hw-link"><button class="hb-btn" id="hw-copy">Copier</button></div>
        <p class="hb-hint">Ouvert jusqu'au ${HB.fmtDate(g.deadline) || '(pas de date limite)'}. Suis la progression depuis l'écran de projection.</p></div>`,
      actions: [{ label: 'Suivre la progression ↗', kind: 'primary', onClick: (close) => { window.open(projectionUrl(g.pin), '_blank', 'noopener'); close(); route(); } }],
    });
    $('#hw-copy').addEventListener('click', async () => { await navigator.clipboard.writeText(link).catch(() => {}); toast('Lien copié', 'ok'); });
  }

  // ================================================================ ÉDITEUR
  async function renderEditor(id) {
    const quiz = await api(`/api/quiz/quizzes/${id}`);
    main.innerHTML = `<div class="hb-stack" style="--gap:22px">
      <a href="#/" class="hb-btn hb-btn--ghost hb-btn--sm" style="align-self:flex-start">← Bibliothèque</a>
      <section class="hb-card hb-card--sticker hb-stack">
        <div class="hb-row" style="align-items:flex-end">
          <label class="hb-field hb-grow"><span class="hb-label">Titre</span><input class="hb-input" id="title" maxlength="120" value="${esc(quiz.title)}" style="font:800 1.3rem var(--font-display)"></label>
          <div class="hb-field"><span class="hb-label">Couleur</span><div class="hb-row" style="--gap:6px">${COLORS.map((c) => `<button type="button" class="hb-avatar hb-avatar--sm" data-color="${c}" style="--av:${c};cursor:pointer;${c === quiz.color ? 'outline:3px solid var(--ink);outline-offset:2px' : ''}" aria-label="Couleur ${c}"></button>`).join('')}</div></div>
        </div>
        <label class="hb-field"><span class="hb-label">Description <span class="hb-muted">(facultatif)</span></span><input class="hb-input" id="desc" maxlength="500" value="${esc(quiz.description)}" placeholder="Niveau, chapitre, objectifs…"></label>
      </section>
      <section class="hb-stack"><div class="hb-row hb-row--between"><h2>Questions</h2><span class="hb-chip" id="count"></span></div><div id="editor"></div></section>
      <div class="savebar"><span class="hb-muted hb-small hb-grow" id="save-state" style="align-self:center">Tout est enregistré.</span>
        <button class="hb-btn" id="preview-launch">▶ Lancer</button><button class="hb-btn hb-btn--primary" id="save">Enregistrer</button></div></div>`;
    let color = quiz.color;
    editor = HB.questionEditor($('#editor'), quiz.questions, { types: Object.keys(HB.TYPE_LABELS), maxTime: 120 });
    const markDirty = () => { dirty = true; $('#save-state').textContent = 'Modifications non enregistrées'; $('#count').textContent = HB.plural(editor.count(), 'question'); };
    $('#count').textContent = HB.plural(editor.count(), 'question');
    main.firstElementChild.addEventListener('input', markDirty);
    $('#editor').addEventListener('click', (e) => { if (e.target.closest('[data-act]')) setTimeout(markDirty, 0); });
    $$('[data-color]').forEach((b) => b.addEventListener('click', () => {
      color = b.dataset.color;
      $$('[data-color]').forEach((o) => { o.style.outline = o === b ? '3px solid var(--ink)' : ''; o.style.outlineOffset = '2px'; });
      markDirty();
    }));
    async function save() {
      try {
        const saved = await api(`/api/quiz/quizzes/${quiz.id}`, { method: 'PUT', body: { title: $('#title').value, description: $('#desc').value, color, questions: editor.get() } });
        dirty = false;
        $('#save-state').textContent = `Enregistré à ${new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}`;
        toast('Quiz enregistré', 'ok');
        return saved;
      } catch (err) { toast(err.message, 'error'); return null; }
    }
    $('#save').addEventListener('click', save);
    $('#preview-launch').addEventListener('click', async () => {
      const saved = await save();
      if (saved) openLaunch({ id: saved.id, title: saved.title });
    });
    document.addEventListener('keydown', function onKey(e) {
      if (!location.hash.startsWith(`#/quiz/${quiz.id}`)) return document.removeEventListener('keydown', onKey);
      if ((e.ctrlKey || e.metaKey) && e.key === 's') { e.preventDefault(); save(); }
    });
  }

  // ================================================================ HISTORIQUE D'UN QUIZ
  async function renderHistory(id) {
    const [quiz, games] = await Promise.all([api(`/api/quiz/quizzes/${id}`), api(`/api/quiz/quizzes/${id}/games`)]);
    main.innerHTML = `<div class="hb-stack" style="--gap:22px"><a href="#/" class="hb-btn hb-btn--ghost hb-btn--sm" style="align-self:flex-start">← Bibliothèque</a>
      <div class="hb-stack" style="--gap:6px"><span class="hb-eyebrow">Historique</span><h1>${esc(quiz.title)}</h1></div>
      ${games.length ? `<div class="hb-card hb-table-wrap" style="--pad:6px 14px"><table class="hb-table"><thead><tr><th>Date</th><th>PIN</th><th>Format</th><th>Statut</th><th>Joueurs</th><th>Moyenne</th><th></th></tr></thead><tbody>
        ${games.map((g) => `<tr><td>${HB.fmtDate(g.created_at)}</td><td class="hb-num">${g.pin}</td><td>${MODE_LABEL(g)}${g.speed_scoring ? '' : ' · points fixes'}</td><td>${statusChip(g)}</td>
          <td class="hb-num">${g.player_count}</td><td class="hb-num">${g.avg_score ?? '—'}</td>
          <td class="hb-row" style="--gap:6px;flex-wrap:nowrap">${g.status !== 'ended' ? `<a class="hb-btn hb-btn--sm hb-btn--primary" href="${projectionUrl(g.pin)}" target="_blank" rel="noopener">Projection ↗</a>` : ''}
            <a class="hb-btn hb-btn--sm hb-btn--quiet" href="#/partie/${g.id}">Résultats</a><a class="hb-btn hb-btn--sm hb-btn--quiet" href="/api/quiz/games/${g.id}/export.csv">CSV</a></td></tr>`).join('')}
      </tbody></table></div>` : '<div class="hb-empty"><div class="hb-empty__icon">🕘</div>Ce quiz n\'a pas encore été joué.</div>'}</div>`;
  }

  // ================================================================ RÉSULTATS D'UNE PARTIE
  async function renderResults(id) {
    const r = await api(`/api/quiz/games/${id}/results`);
    const g = r.game;
    const graded = r.questions.filter((q) => q.graded && q.success_rate !== null);
    const avgSuccess = graded.length ? Math.round(graded.reduce((s, q) => s + q.success_rate, 0) / graded.length) : null;
    const hardest = [...graded].sort((a, b) => a.success_rate - b.success_rate)[0];
    const cell = (a, q) => {
      if (!a) return '<span class="cell cell--none" title="Sans réponse">–</span>';
      if (!q.graded) return `<span class="cell cell--open" title="${esc(a.text || '')}">✎</span>`;
      if (a.is_correct) return `<span class="cell cell--ok" title="${a.points} pts">✓</span>`;
      if (a.ratio > 0) return `<span class="cell cell--part" title="${Math.round(a.ratio * 100)} % · ${a.points} pts">½</span>`;
      return '<span class="cell cell--ko" title="Faux">✗</span>';
    };
    main.innerHTML = `<div class="hb-stack" style="--gap:22px">
      <div class="hb-row hb-row--between"><a href="${g.quiz_id ? `#/quiz/${g.quiz_id}/historique` : '#/'}" class="hb-btn hb-btn--ghost hb-btn--sm">← Historique</a>
        <div class="hb-row"><a class="hb-btn hb-btn--sm" href="/api/quiz/games/${g.id}/export.csv">⬇ Export CSV</a>
        ${g.status === 'ended' ? '<button class="hb-btn hb-btn--sm hb-btn--ghost" id="del">Supprimer</button>' : `<a class="hb-btn hb-btn--sm hb-btn--primary" href="${projectionUrl(g.pin)}" target="_blank" rel="noopener">Projection ↗</a>`}</div></div>
      <div class="hb-stack" style="--gap:6px"><span class="hb-eyebrow">Résultats · ${HB.fmtDate(g.created_at)} · ${MODE_LABEL(g)}${g.class_name ? ` · 👥 <a href="#/classe/${g.class_id}">${esc(g.class_name)}</a>` : ''}</span><h1>${esc(g.title)}</h1></div>
      <div class="hb-stats">
        <div class="hb-stat"><span class="hb-stat__value">${r.players.length}${r.absent ? ` / ${r.players.length + r.absent.length}` : ''}</span><span class="hb-stat__label">${r.absent ? 'élèves ont joué' : 'joueurs'}</span></div>
        <div class="hb-stat"><span class="hb-stat__value">${avgSuccess === null ? '—' : avgSuccess + ' %'}</span><span class="hb-stat__label">réussite moyenne</span></div>
        <div class="hb-stat"><span class="hb-stat__value">${r.players[0] ? HB.fmtNum(r.players[0].score) : '—'}</span><span class="hb-stat__label">meilleur score</span></div>
        <div class="hb-stat"><span class="hb-stat__value">${hardest ? 'Q' + (hardest.index + 1) : '—'}</span><span class="hb-stat__label">question la plus difficile</span></div>
      </div>
      <section class="hb-card hb-stack"><h3>Réussite par question</h3>
        ${r.questions.map((q) => `<div class="qbar"><span class="hb-chip hb-chip--ink">${q.index + 1}</span>
          <div style="min-width:0"><div style="font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(q.q)}</div><div class="hb-muted hb-small" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${HB.TYPE_ICONS[q.type]} ${q.graded ? 'Réponse : ' + esc(q.correct) : 'Non noté'}</div></div>
          ${q.graded ? `<div class="hb-progress"><span style="--v:${q.success_rate || 0}%;--bar:${(q.success_rate || 0) >= 70 ? 'var(--ok)' : (q.success_rate || 0) >= 40 ? 'var(--warn)' : 'var(--ko)'}"></span></div><strong class="hb-num">${q.success_rate === null ? '—' : q.success_rate + ' %'}</strong>`
            : `<span class="hb-muted hb-small">${HB.plural(q.answered, 'réponse')}</span><span></span>`}</div>`).join('')}
      </section>
      <section class="hb-card hb-stack"><h3>Classement et réponses</h3>
        ${r.players.length ? `<div class="hb-table-wrap"><table class="hb-table"><thead><tr><th>Rang</th><th>Joueur</th><th>Score</th>${r.questions.map((q) => `<th title="${esc(q.q)}">Q${q.index + 1}</th>`).join('')}</tr></thead><tbody>
          ${r.players.map((p, i, arr) => `<tr><td><strong>${HB.rankLabel(p.rank, arr.filter((x) => x.rank === p.rank).length > 1)}</strong></td><td><strong>${esc(p.nickname)}</strong>${p.finished || g.pacing === 'host' ? '' : ` <span class="hb-chip">${p.current_index}/${r.questions.length}</span>`}</td>
            <td class="hb-num"><strong>${HB.fmtNum(p.score)}</strong></td>${p.answers.map((a, qi) => `<td>${cell(a, r.questions[qi])}</td>`).join('')}</tr>`).join('')}
        </tbody></table></div>` : '<p class="hb-muted">Personne n\'a rejoint cette partie.</p>'}
      </section>
      ${r.absent && r.absent.length ? `<section class="hb-card hb-stack" style="border:2px solid var(--warn)"><h3>${g.mode === 'homework' && g.status !== 'ended' ? '⏳ Pas encore commencé' : '🚫 N\'ont pas joué'} · ${r.absent.length}</h3>
        <div class="hb-row" style="--gap:6px">${r.absent.map((a) => `<span class="hb-chip">${esc(a.name)}</span>`).join('')}</div></section>` : ''}
      ${r.questions.some((q) => q.type === 'question_ouverte' || q.type === 'nuage_mots') ? `<section class="hb-card hb-stack"><h3>Réponses libres</h3>
        ${r.questions.filter((q) => !q.graded).map((q) => `<div class="hb-stack" style="--gap:8px"><strong>Q${q.index + 1}. ${esc(q.q)}</strong>
          <ul class="hb-list">${r.players.filter((p) => p.answers[q.index] && p.answers[q.index].text).map((p) => `<li><strong>${esc(p.nickname)}</strong><span class="hb-soft">${esc(p.answers[q.index].text)}</span></li>`).join('') || '<li class="hb-muted">Aucune réponse.</li>'}</ul></div>`).join('')}</section>` : ''}
    </div>`;
    const del = $('#del');
    if (del) del.addEventListener('click', async () => {
      if (!(await HB.confirm('Supprimer définitivement cette partie et ses résultats ?', { confirmLabel: 'Supprimer', danger: true }))) return;
      await api(`/api/quiz/games/${g.id}`, { method: 'DELETE' });
      toast('Partie supprimée', 'ok');
      location.hash = g.quiz_id ? `#/quiz/${g.quiz_id}/historique` : '#/';
    });
  }

  // ================================================================ SUIVI DES CLASSES
  async function renderClasses() {
    const classes = await api('/api/quiz/classes');
    main.innerHTML = `<div class="hb-stack" style="--gap:22px"><a href="#/" class="hb-btn hb-btn--ghost hb-btn--sm" style="align-self:flex-start">← Bibliothèque</a>
      <div class="hb-stack" style="--gap:6px"><span class="hb-eyebrow">Quiz en classe</span><h1>Suivi des classes</h1>
        <p class="hb-soft">Les classes et les élèves se gèrent dans <a href="/seance">Séances › Classes &amp; étudiants</a> (ajout un par un ou import CSV). Lance un quiz « pour une classe » pour le retrouver ici.</p></div>
      ${classes.length ? `<div class="hb-grid" style="--min:240px">${classes.map((c) => `<a class="hb-card hb-card--sticker hb-stack" href="#/classe/${c.id}" style="text-decoration:none;color:inherit;--gap:8px">
        <span style="font-size:1.8rem">👥</span><strong style="font:800 1.25rem var(--font-display)">${esc(c.name)}</strong>
        <div class="hb-row" style="--gap:6px"><span class="hb-chip">${HB.plural(c.student_count, 'élève')}</span><span class="hb-chip ${c.game_count ? 'hb-chip--brand' : ''}">${HB.plural(c.game_count, 'quiz joué', 'quiz joués')}</span></div>
        <span class="hb-muted hb-small">${c.last_game_at ? `Dernier quiz ${HB.relTime(c.last_game_at)}` : 'Aucun quiz pour l\'instant'}</span></a>`).join('')}</div>`
        : '<div class="hb-empty"><div class="hb-empty__icon">👥</div>Aucune classe pour l\'instant.<br><a href="/seance">Crée ta première classe dans Séances</a>.</div>'}</div>`;
  }

  async function renderClassReport(id) {
    const r = await api(`/api/quiz/classes/${id}/report`);
    const color = (v) => (v === null ? 'var(--ink-3)' : v >= 70 ? 'var(--ok)' : v >= 40 ? 'var(--warn)' : 'var(--ko)');
    const totalCells = r.students.length * r.games.length;
    const played = r.students.reduce((s, x) => s + x.played, 0);
    const avgs = r.students.map((s) => s.avg_success).filter((v) => v !== null);
    const classAvg = avgs.length ? Math.round(avgs.reduce((a, b) => a + b, 0) / avgs.length) : null;
    const cell = (c, g) => {
      if (!c) return `<span class="cell cell--none" title="${g.mode === 'homework' && g.status !== 'ended' ? 'Pas encore fait' : 'Absent'}">–</span>`;
      const label = c.success === null ? '✎' : `${c.success}`;
      const ongoing = g.status !== 'ended' && c.progress && !c.finished;
      return `<span class="rcell" style="--c:${color(c.success)}" title="${HB.fmtNum(c.score)} pts · ${HB.rankLabel(c.rank)} / ${c.of}${ongoing ? ` · en cours ${c.progress}` : ''}">${label}${ongoing ? '<small>…</small>' : ''}</span>`;
    };
    main.innerHTML = `<div class="hb-stack" style="--gap:22px">
      <div class="hb-row hb-row--between"><a href="#/classes" class="hb-btn hb-btn--ghost hb-btn--sm">← Classes</a>
        ${r.games.length ? `<a class="hb-btn hb-btn--sm" href="/api/quiz/classes/${r.class.id}/report.csv">⬇ Export CSV</a>` : ''}</div>
      <div class="hb-stack" style="--gap:6px"><span class="hb-eyebrow">Suivi de classe</span><h1>${esc(r.class.name)}</h1></div>
      <div class="hb-stats">
        <div class="hb-stat"><span class="hb-stat__value">${r.class.student_count}</span><span class="hb-stat__label">élèves</span></div>
        <div class="hb-stat"><span class="hb-stat__value">${r.games.length}</span><span class="hb-stat__label">quiz joués</span></div>
        <div class="hb-stat"><span class="hb-stat__value">${totalCells ? Math.round((100 * played) / totalCells) + ' %' : '—'}</span><span class="hb-stat__label">participation</span></div>
        <div class="hb-stat"><span class="hb-stat__value">${classAvg === null ? '—' : classAvg + ' %'}</span><span class="hb-stat__label">réussite moyenne</span></div></div>
      ${r.games.length ? `<section class="hb-card hb-stack"><div class="hb-row hb-row--between"><h3>Élèves × quiz</h3><span class="hb-muted hb-small">Taux de réussite en % · survole une case pour le score et le rang</span></div>
        <div class="hb-table-wrap"><table class="hb-table report"><thead><tr><th>Élève</th><th>Moyenne</th><th>Joués</th>
          ${r.games.map((g, i) => `<th><a href="#/partie/${g.id}" title="${esc(g.title)} · ${HB.fmtDate(g.created_at)}">${i + 1}. ${esc(g.title.length > 14 ? g.title.slice(0, 13) + '…' : g.title)}</a><div class="hb-muted" style="font-weight:600;text-transform:none;letter-spacing:0">${new Date(g.created_at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })}${g.mode === 'homework' ? ' · 🏠' : ''}</div></th>`).join('')}</tr></thead>
          <tbody>${r.students.map((s) => `<tr><td><strong>${esc(s.name)}</strong></td>
            <td><strong class="hb-num" style="color:${color(s.avg_success)}">${s.avg_success === null ? '—' : s.avg_success + ' %'}</strong></td>
            <td class="hb-num ${s.played < r.games.length ? '' : 'hb-muted'}">${s.played}/${r.games.length}</td>
            ${s.results.map((c, i) => `<td>${cell(c, r.games[i])}</td>`).join('')}</tr>`).join('')}
          <tr class="report__foot"><td>Classe</td><td></td><td></td>${r.games.map((g) => `<td><strong class="hb-num" style="color:${color(g.avg_success)}">${g.avg_success === null ? '—' : g.avg_success + ' %'}</strong><div class="hb-muted hb-small">${g.participants}/${r.class.student_count}</div></td>`).join('')}</tr>
          </tbody></table></div></section>`
        : '<div class="hb-empty"><div class="hb-empty__icon">📝</div>Aucun quiz joué avec cette classe.<br>Dans la bibliothèque, clique sur « Lancer » et choisis cette classe dans « Qui joue ? ».</div>'}
    </div>`;
  }

  route();
})();
