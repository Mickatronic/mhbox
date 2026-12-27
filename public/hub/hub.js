/* Outils communs aux pages de la charte MHBox Studio (sans build, script classique).
   Expose window.HB : api, échappement, toasts, modales, barre du haut, avatars, rendu des
   questions côté joueur (8 types), barre de temps, confettis. */
(function () {
  const HB = {};

  // ------------------------------------------------------------ thème clair / sombre
  const savedTheme = localStorage.getItem('hb-theme');
  if (savedTheme) document.documentElement.dataset.theme = savedTheme;
  HB.toggleTheme = () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    localStorage.setItem('hb-theme', next);
  };

  // ------------------------------------------------------------ utilitaires
  HB.esc = (s) => String(s === undefined || s === null ? '' : s).replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
  HB.$ = (sel, root = document) => root.querySelector(sel);
  HB.$$ = (sel, root = document) => [...root.querySelectorAll(sel)];
  HB.plural = (n, one, many) => `${n} ${n > 1 ? (many || one + 's') : one}`;
  HB.fmtNum = (n) => Number(n || 0).toLocaleString('fr-FR');
  HB.fmtDate = (iso) => (iso ? new Date(iso).toLocaleString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
  HB.fmtMs = (ms) => (ms === null || ms === undefined ? '—' : `${(ms / 1000).toFixed(1).replace('.', ',')} s`);
  HB.relTime = (iso) => {
    if (!iso) return '';
    const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
    if (s < 60) return 'à l\'instant';
    if (s < 3600) return `il y a ${Math.floor(s / 60)} min`;
    if (s < 86400) return `il y a ${Math.floor(s / 3600)} h`;
    if (s < 86400 * 7) return `il y a ${Math.floor(s / 86400)} j`;
    return new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
  };
  HB.rankLabel = (rank, exaequo) => (rank === 1 ? '1er' : `${rank}e`) + (exaequo ? ' ex aequo' : '');

  const ERRORS = {
    auth_required: 'Connecte-toi pour continuer.', staff_only: 'Réservé aux comptes prof.', admin_only: 'Réservé aux administrateurs.',
    invalid_credentials: 'Identifiant ou mot de passe incorrect.', too_many_attempts: 'Trop d\'essais : réessaie dans quelques minutes.',
    invalid_username: 'Pseudo invalide : 3 à 20 caractères (lettres, chiffres, . _ -).', invalid_email: 'Adresse e-mail invalide.',
    password_too_short: 'Le mot de passe doit faire au moins 8 caractères.', username_taken: 'Ce pseudo est déjà pris.',
    email_taken: 'Cette adresse e-mail est déjà utilisée.', wrong_password: 'Mot de passe actuel incorrect.',
    cannot_change_own_role: 'Tu ne peux pas changer ton propre rôle.', cannot_delete_self: 'Tu ne peux pas supprimer ton propre compte.',
    server_error: 'Erreur du serveur, réessaie.',
  };
  HB.api = async (path, { method = 'GET', body } = {}) => {
    const res = await fetch(path, {
      method, credentials: 'include',
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(ERRORS[data.error] || data.error || 'Erreur inattendue.');
      err.status = res.status; err.code = data.error;
      throw err;
    }
    return data;
  };

  // ------------------------------------------------------------ toasts, modales
  HB.toast = (msg, type = 'info') => {
    let box = HB.$('.hb-toasts');
    if (!box) { box = document.createElement('div'); box.className = 'hb-toasts'; box.setAttribute('role', 'status'); document.body.appendChild(box); }
    const el = document.createElement('div');
    el.className = `hb-toast ${type === 'ok' ? 'hb-toast--ok' : type === 'error' ? 'hb-toast--ko' : ''}`;
    el.innerHTML = `<span>${type === 'ok' ? '✓' : type === 'error' ? '!' : 'ℹ'}</span><span>${HB.esc(msg)}</span>`;
    box.appendChild(el);
    setTimeout(() => { el.style.opacity = '0'; el.style.transition = 'opacity .3s'; setTimeout(() => el.remove(), 300); }, 4200);
  };

  // HB.modal({ title, html, wide, actions: [{ label, kind, onClick(close) }] }) → { el, close }
  HB.modal = ({ title, html = '', wide = false, actions = [], onClose } = {}) => {
    const overlay = document.createElement('div');
    overlay.className = 'hb-overlay';
    overlay.innerHTML = `<div class="hb-modal ${wide ? 'hb-modal--wide' : ''}" role="dialog" aria-modal="true" aria-label="${HB.esc(title || '')}">
      <div class="hb-modal__head"><h3>${HB.esc(title || '')}</h3><button class="hb-iconbtn" data-close aria-label="Fermer">✕</button></div>
      <div class="hb-modal__body">${html}</div>
      ${actions.length ? '<div class="hb-modal__foot"></div>' : ''}</div>`;
    const close = () => { overlay.remove(); document.removeEventListener('keydown', onKey); if (onClose) onClose(); };
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) close(); });
    HB.$('[data-close]', overlay).addEventListener('click', close);
    const foot = HB.$('.hb-modal__foot', overlay);
    actions.forEach((a) => {
      const b = document.createElement('button');
      b.className = `hb-btn ${a.kind ? 'hb-btn--' + a.kind : ''}`;
      b.textContent = a.label;
      b.addEventListener('click', () => (a.onClick ? a.onClick(close, b) : close()));
      foot.appendChild(b);
    });
    document.body.appendChild(overlay);
    const first = HB.$('input, select, textarea', overlay);
    if (first) setTimeout(() => first.focus(), 30);
    return { el: overlay, close };
  };

  HB.confirm = (message, { confirmLabel = 'Confirmer', danger = false } = {}) => new Promise((resolve) => {
    let done = false;
    const m = HB.modal({
      title: 'Confirmation', html: `<p class="hb-soft">${HB.esc(message)}</p>`,
      onClose: () => { if (!done) resolve(false); },
      actions: [
        { label: 'Annuler', kind: 'quiet', onClick: (close) => close() },
        { label: confirmLabel, kind: danger ? 'danger' : 'primary', onClick: (close) => { done = true; close(); resolve(true); } },
      ],
    });
    return m;
  });

  // ------------------------------------------------------------ compte connecté
  let meCache = null;
  HB.me = async (refresh = false) => {
    if (meCache && !refresh) return meCache;
    try { meCache = await HB.api('/api/auth/me'); } catch { meCache = { authenticated: false }; }
    return meCache;
  };
  HB.isStaff = (me) => Boolean(me && me.authenticated && (me.role === 'admin' || me.role === 'prof'));
  HB.ROLE_LABELS = { admin: 'Admin', prof: 'Prof', joueur: 'Joueur' };

  HB.avatar = (u, size = '') => `<span class="hb-avatar ${size ? 'hb-avatar--' + size : ''}" style="--av:${HB.esc((u && u.color) || '#E3E5FF')}" aria-hidden="true">${HB.esc((u && u.avatar) || '🙂')}</span>`;

  HB.logout = async () => {
    await HB.api('/api/auth/logout', { method: 'POST' }).catch(() => {});
    meCache = null;
    location.href = '/arcade';
  };

  // Barre du haut commune. active : 'arcade' | 'quiz' | 'seance' | 'epreuve' | 'soiree' | 'espace' | 'compte'
  HB.topbar = async (active) => {
    const me = await HB.me();
    const staff = HB.isStaff(me);
    const links = [
      ['espace', '/espace', 'Accueil'],
      ['arcade', '/arcade', 'Arcade'],
      // Toutes les applis restent visibles : celles réservées aux profs mènent à la connexion.
      ['seance', staff ? '/seance' : '/connexion?next=/seance', 'Séances'],
      ['quiz', staff ? '/quiz' : '/connexion?next=/quiz', 'Quiz en classe'],
      ['epreuve', staff ? '/epreuve' : '/connexion?next=/epreuve', 'Épreuves'],
      ['soiree', '/host', 'Soirée HVLT'],
      ['rejoindre', '/', 'Rejoindre'],
    ];
    const next = encodeURIComponent(location.pathname + location.search + location.hash);
    const bar = document.createElement('header');
    bar.className = 'hb-topbar';
    bar.innerHTML = `<div class="hb-container hb-topbar__inner">
      <a class="hb-brand" href="/espace"><span class="hb-brand__mark">MH</span><span class="hb-brand__name">MHBox<small>Studio</small></span></a>
      <nav class="hb-nav" aria-label="Navigation principale">${links.map(([k, href, label]) => `<a href="${href}" ${k === active ? 'aria-current="page"' : ''}>${label}</a>`).join('')}</nav>
      <div class="hb-topbar__end">
        ${active === 'arcade' ? `<button class="hb-iconbtn" id="hb-sound-toggle" title="Sons on / off" aria-label="Activer ou couper les sons">${HB.soundOn() ? '🔊' : '🔇'}</button>` : ''}
        <button class="hb-iconbtn" id="hb-theme-toggle" title="Thème clair / sombre" aria-label="Changer de thème">◐</button>
        ${me.authenticated
          ? `<a class="hb-userchip" href="/compte" title="Mon compte">${HB.avatar(me, 'sm')}<span>${HB.esc(me.username)}</span></a>`
          : `<a class="hb-btn hb-btn--sm hb-btn--quiet" href="/connexion?next=${next}">Se connecter</a>
             <a class="hb-btn hb-btn--sm hb-btn--primary" href="/connexion?mode=inscription&next=${next}">Créer un compte</a>`}
      </div></div>`;
    document.body.prepend(bar);
    HB.$('#hb-theme-toggle', bar).addEventListener('click', HB.toggleTheme);
    const snd = HB.$('#hb-sound-toggle', bar);
    if (snd) snd.addEventListener('click', () => { HB.setSound(!HB.soundOn()); snd.textContent = HB.soundOn() ? '🔊' : '🔇'; HB.sfx('pop'); });
    return me;
  };

  // ------------------------------------------------------------ formes des tuiles
  const SHAPES = [
    '<polygon points="12,2 22,21 2,21"/>',
    '<polygon points="12,1 23,12 12,23 1,12"/>',
    '<circle cx="12" cy="12" r="10"/>',
    '<rect x="3" y="3" width="18" height="18" rx="3"/>',
    '<polygon points="12,2 15,9 22,9 16.5,13.5 18.5,21 12,16.5 5.5,21 7.5,13.5 2,9 9,9"/>',
    '<polygon points="12,2 21,7 21,17 12,22 3,17 3,7"/>',
  ];
  HB.shape = (i) => `<span class="hb-tile__shape"><svg viewBox="0 0 24 24" fill="currentColor">${SHAPES[i % 6]}</svg></span>`;
  HB.TILE_COLORS = ['var(--a0)', 'var(--a1)', 'var(--a2)', 'var(--a3)', 'var(--a4)', 'var(--a5)'];

  // ------------------------------------------------------------ barre de temps
  // HB.timer(el, remainingMs, totalMs, onEnd) → { stop }
  HB.timer = (el, remainingMs, totalMs, onEnd, opts = {}) => {
    el.innerHTML = '<span></span>';
    el.classList.add('hb-timer');
    const fill = el.firstChild;
    const end = Date.now() + remainingMs;
    let raf; let stopped = false; let lastTick = null;
    const tick = () => {
      if (stopped) return;
      const left = Math.max(0, end - Date.now());
      fill.style.transform = `scaleX(${totalMs ? left / totalMs : 0})`;
      el.classList.toggle('is-low', left < Math.min(5000, totalMs * 0.25));
      if (opts.tick && left > 0 && left <= 3000) { const sec = Math.ceil(left / 1000); if (sec !== lastTick) { lastTick = sec; HB.sfx('tick'); } }
      if (left <= 0) { stopped = true; if (onEnd) onEnd(); return; }
      raf = requestAnimationFrame(tick);
    };
    tick();
    return { stop: () => { stopped = true; cancelAnimationFrame(raf); }, left: () => Math.max(0, end - Date.now()) };
  };

  // ------------------------------------------------------------ réponse joueur (8 types)
  // HB.answerUI(container, view, onSubmit) → { draft(), lock() }
  // view = question préparée par le serveur (sans la bonne réponse).
  HB.answerUI = (root, view, onSubmit) => {
    let locked = false;
    const submit = (sub) => { if (locked) return; locked = true; onSubmit(sub); };
    const esc = HB.esc;
    let draft = () => ({});

    if (view.type === 'qcm' || view.type === 'vrai_faux') {
      const multiple = Boolean(view.multiple);
      const picked = new Set();
      root.innerHTML = `${multiple ? '<p class="hb-muted hb-center hb-small" style="margin-bottom:10px">Plusieurs bonnes réponses : sélectionne-les puis valide.</p>' : ''}
        <div class="hb-tiles">${view.choices.map((c, i) => `<button class="hb-tile" data-i="${i}" aria-pressed="false">${HB.shape(i)}<span>${esc(c)}</span></button>`).join('')}</div>
        ${multiple ? '<button class="hb-btn hb-btn--primary hb-btn--lg hb-btn--block" data-validate style="margin-top:16px" disabled>Valider</button>' : ''}`;
      const tiles = HB.$$('.hb-tile', root);
      const validate = HB.$('[data-validate]', root);
      tiles.forEach((t) => t.addEventListener('click', () => {
        if (locked) return;
        const i = Number(t.dataset.i);
        if (!multiple) {
          tiles.forEach((o) => o.classList.toggle('is-dim', o !== t));
          t.setAttribute('aria-pressed', 'true');
          return submit({ choice: i });
        }
        if (picked.has(i)) picked.delete(i); else picked.add(i);
        t.setAttribute('aria-pressed', String(picked.has(i)));
        validate.disabled = picked.size === 0;
      }));
      if (validate) validate.addEventListener('click', () => submit({ choices: [...picked] }));
      draft = () => (multiple ? { choices: [...picked] } : {});
    } else if (view.type === 'texte_libre' || view.type === 'nuage_mots' || view.type === 'question_ouverte') {
      const long = view.type === 'question_ouverte';
      const ph = view.type === 'nuage_mots' ? 'Un mot ou une courte expression' : long ? 'Rédige ta réponse…' : 'Ta réponse';
      root.innerHTML = `<form class="hb-stack" style="--gap:12px">
        ${long ? `<textarea class="hb-textarea" rows="5" maxlength="500" placeholder="${ph}" required></textarea>`
          : `<input class="hb-input hb-input--lg" maxlength="${view.type === 'nuage_mots' ? 40 : 80}" placeholder="${ph}" autocomplete="off" autocapitalize="off" spellcheck="false" required>`}
        <button class="hb-btn hb-btn--primary hb-btn--lg hb-btn--block" type="submit">Valider</button></form>`;
      const input = HB.$('input, textarea', root);
      setTimeout(() => input.focus(), 50);
      HB.$('form', root).addEventListener('submit', (e) => { e.preventDefault(); if (input.value.trim()) submit({ text: input.value.trim() }); });
      draft = () => ({ text: input.value.trim() });
    } else if (view.type === 'curseur') {
      const mid = Math.round(((view.min + view.max) / 2) / view.step) * view.step;
      root.innerHTML = `<div class="hb-stack" style="--gap:12px">
        <div class="hb-bigvalue"><span data-val>${mid}</span><span class="hb-muted" style="font-size:1.2rem"> ${esc(view.unit || '')}</span></div>
        <input type="range" class="hb-slider" min="${view.min}" max="${view.max}" step="${view.step}" value="${mid}" aria-label="Valeur">
        <div class="hb-row hb-row--between hb-muted hb-small"><span>${view.min}</span><span>${view.max}</span></div>
        <button class="hb-btn hb-btn--primary hb-btn--lg hb-btn--block">Valider</button></div>`;
      const range = HB.$('input', root);
      range.addEventListener('input', () => { HB.$('[data-val]', root).textContent = range.value; });
      HB.$('button', root).addEventListener('click', () => submit({ value: Number(range.value) }));
      draft = () => ({ value: Number(range.value) });
    } else if (view.type === 'puzzle') {
      const order = view.items.slice();
      const paint = () => {
        HB.$('.hb-order', root).innerHTML = order.map((it, i) => `<div class="hb-order__item"><span class="hb-order__rank">${i + 1}</span><span>${esc(it.text)}</span>
          <span class="hb-order__moves"><button data-up="${i}" ${i === 0 ? 'disabled' : ''} aria-label="Monter">▲</button><button data-down="${i}" ${i === order.length - 1 ? 'disabled' : ''} aria-label="Descendre">▼</button></span></div>`).join('');
      };
      root.innerHTML = `<p class="hb-muted hb-center hb-small" style="margin-bottom:10px">Remets les éléments dans le bon ordre.</p>
        <div class="hb-order"></div><button class="hb-btn hb-btn--primary hb-btn--lg hb-btn--block" style="margin-top:16px">Valider l'ordre</button>`;
      HB.$('.hb-order', root).addEventListener('click', (e) => {
        const b = e.target.closest('[data-up],[data-down]');
        if (!b || locked) return;
        const i = Number(b.dataset.up !== undefined ? b.dataset.up : b.dataset.down);
        const j = b.dataset.up !== undefined ? i - 1 : i + 1;
        [order[i], order[j]] = [order[j], order[i]];
        paint();
      });
      paint();
      HB.$('.hb-btn', root).addEventListener('click', () => submit({ order: order.map((it) => it.id) }));
      draft = () => ({ order: order.map((it) => it.id) });
    } else if (view.type === 'association') {
      root.innerHTML = `<p class="hb-muted hb-center hb-small" style="margin-bottom:10px">Associe chaque élément de gauche à sa réponse.</p>
        <div class="hb-pairs">${view.lefts.map((l) => `<div class="hb-pair"><div class="hb-pair__left">${esc(l.text)}</div><span class="hb-muted hb-center">→</span>
          <select class="hb-select" data-left="${esc(l.id)}"><option value="">Choisir…</option>${view.rights.map((r) => `<option value="${esc(r.id)}">${esc(r.text)}</option>`).join('')}</select></div>`).join('')}</div>
        <button class="hb-btn hb-btn--primary hb-btn--lg hb-btn--block" style="margin-top:16px">Valider</button>`;
      const pairs = () => HB.$$('select', root).filter((s) => s.value).map((s) => ({ leftId: s.dataset.left, rightId: s.value }));
      HB.$('.hb-btn', root).addEventListener('click', () => submit({ pairs: pairs() }));
      draft = () => ({ pairs: pairs() });
    }
    return {
      draft: () => draft(),
      lock: () => { locked = true; HB.$$('button, input, select, textarea', root).forEach((el) => { el.disabled = true; }); },
      isLocked: () => locked,
    };
  };

  // Surligne les bonnes / mauvaises tuiles après correction (QCM, Vrai/Faux).
  HB.markTiles = (root, correctIndexes) => {
    if (!correctIndexes || !correctIndexes.length) return;
    HB.$$('.hb-tile', root).forEach((t) => {
      const i = Number(t.dataset.i);
      t.classList.remove('is-dim');
      if (correctIndexes.includes(i)) t.classList.add('is-correct');
      else if (t.getAttribute('aria-pressed') === 'true') t.classList.add('is-wrong');
      else t.classList.add('is-dim');
    });
  };

  // ------------------------------------------------------------ sons (synthétisés, aucun fichier)
  // HB.sfx('ok' | 'ko' | 'tick' | 'pop' | 'vs' | 'go' | 'win' | 'lose' | 'draw' | 'level')
  // Coupés par le bouton 🔊 de la barre (mémorisé), et tant que la page n'a pas reçu de clic.
  let actx = null;
  HB.soundOn = () => { try { return localStorage.getItem('hb-sound') !== 'off'; } catch { return true; } };
  HB.setSound = (on) => { try { localStorage.setItem('hb-sound', on ? 'on' : 'off'); } catch { /* stockage indisponible */ } };
  const SFX = {
    ok: [[660, 0, .09], [880, .08, .09], [1320, .16, .16]],
    ko: [[220, 0, .16, 'sawtooth'], [165, .13, .26, 'sawtooth']],
    tick: [[1200, 0, .035, 'square']],
    pop: [[520, 0, .05], [780, .04, .06]],
    vs: [[110, 0, .35, 'sawtooth'], [220, .05, .3, 'square'], [440, .32, .18]],
    go: [[880, 0, .1, 'square'], [1760, .09, .18, 'square']],
    win: [[523, 0, .12], [659, .12, .12], [784, .24, .12], [1047, .36, .35], [784, .5, .1], [1047, .6, .45]],
    lose: [[392, 0, .2, 'triangle'], [330, .2, .2, 'triangle'], [262, .4, .5, 'triangle']],
    draw: [[440, 0, .15], [440, .2, .3]],
    level: [[523, 0, .08], [784, .08, .08], [1047, .16, .08], [1568, .24, .4]],
  };
  HB.sfx = (name) => {
    if (!HB.soundOn() || !SFX[name] || !(navigator.userActivation ? navigator.userActivation.hasBeenActive : true)) return;
    try {
      actx = actx || new (window.AudioContext || window.webkitAudioContext)();
      if (actx.state === 'suspended') actx.resume();
      const t0 = actx.currentTime + .01;
      for (const [f, at, dur, type] of SFX[name]) {
        const o = actx.createOscillator(); const g = actx.createGain();
        o.type = type || 'sine'; o.frequency.setValueAtTime(f, t0 + at);
        g.gain.setValueAtTime(.0001, t0 + at);
        g.gain.exponentialRampToValueAtTime(type === 'sawtooth' || type === 'square' ? .06 : .16, t0 + at + .012);
        g.gain.exponentialRampToValueAtTime(.0001, t0 + at + dur);
        o.connect(g).connect(actx.destination); o.start(t0 + at); o.stop(t0 + at + dur + .02);
      }
    } catch { /* audio indisponible */ }
  };

  // Compteur animé : le nombre défile de sa valeur affichée vers la nouvelle.
  HB.countUp = (el, to, ms = 700) => {
    if (!el) return;
    const from = Number(String(el.textContent).replace(/\D/g, '')) || 0;
    if (from === to || matchMedia('(prefers-reduced-motion: reduce)').matches) { el.textContent = HB.fmtNum(to); return; }
    const t0 = performance.now();
    const step = (t) => {
      const k = Math.min(1, (t - t0) / ms); const e = 1 - (1 - k) ** 3;
      el.textContent = HB.fmtNum(Math.round(from + (to - from) * e));
      if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  };
  // Petit « +120 » qui s'envole au-dessus d'un élément.
  HB.floatPoints = (el, text, cls = '') => {
    if (!el || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const r = el.getBoundingClientRect();
    const f = document.createElement('span');
    f.className = `hb-float ${cls}`; f.textContent = text;
    f.style.left = `${r.left + r.width / 2 + scrollX}px`; f.style.top = `${r.top + scrollY}px`;
    document.body.appendChild(f);
    setTimeout(() => f.remove(), 1300);
  };

  // ------------------------------------------------------------ confettis
  HB.confetti = (n = 90) => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const colors = ['#FF5A5F', '#2B8CFF', '#FFB020', '#12B886', '#9B5CFF', '#D6FF3D'];
    for (let i = 0; i < n; i++) {
      const c = document.createElement('i');
      c.className = 'hb-confetti';
      c.style.left = `${Math.random() * 100}vw`;
      c.style.background = colors[i % colors.length];
      c.style.animationDuration = `${1.8 + Math.random() * 1.8}s`;
      c.style.animationDelay = `${Math.random() * 0.4}s`;
      c.style.transform = `rotate(${Math.random() * 360}deg)`;
      document.body.appendChild(c);
      setTimeout(() => c.remove(), 4200);
    }
  };

  HB.TYPE_LABELS = {
    qcm: 'QCM', vrai_faux: 'Vrai / Faux', texte_libre: 'Réponse à écrire', curseur: 'Curseur',
    puzzle: 'Remettre dans l\'ordre', association: 'Associer les paires', nuage_mots: 'Nuage de mots', question_ouverte: 'Question ouverte',
  };
  HB.TYPE_ICONS = { qcm: '🔠', vrai_faux: '⚖️', texte_libre: '⌨️', curseur: '🎚️', puzzle: '🧩', association: '🔗', nuage_mots: '☁️', question_ouverte: '📝' };

  window.HB = HB;
})();
