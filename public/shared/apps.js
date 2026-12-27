/* Catalogue unique de toutes les applis (menu « Toutes les applis », barre du hub, /espace).
   staff : réservé aux comptes prof/admin ; admin : réservé aux admins. */
(function () {
  const APPS = [
    { group: 'Jouer', icon: '📱', name: 'Rejoindre une partie', desc: 'Code de soirée, de séance ou PIN de quiz', href: '/' },
    { group: 'Jouer', icon: '🧠', name: 'Quorio · Arcade', desc: 'Défis de quiz, classements, thèmes communautaires', href: '/arcade' },
    { group: 'Soirée HVLT', icon: '🎉', name: 'Soirée jeux (écran TV)', desc: 'Quiz Duel, Undercover, Time\'s Up… les téléphones servent de manettes', href: '/host' },
    { group: 'Soirée HVLT', icon: '🗂️', name: 'Coulisses : contenu des jeux', desc: 'Questions, mots, cartes et avis des joueurs', href: '/admin', admin: true },
    { group: 'En classe', icon: '⏱️', name: 'Séance de cours · Chronopéda', desc: 'Minuteur projeté, TP en étapes, mains levées, tiers-temps', href: '/seance', staff: true },
    { group: 'En classe', icon: '📽️', name: 'Projection de la séance', desc: 'Écran à projeter pendant la séance', href: '/seance/display', staff: true },
    { group: 'En classe', icon: '📝', name: 'Quiz en classe', desc: 'Direct projeté ou devoir maison, résultats exportables', href: '/quiz', staff: true },
    { group: 'En classe', icon: '📋', name: 'Épreuves · Top épreuve', desc: 'Consignes, chrono, tiers-temps, planning des oraux', href: '/epreuve', staff: true },
    { group: 'Compte', icon: '🏠', name: 'Accueil', desc: 'Toutes les applis en un coup d\'œil', href: '/espace' },
    { group: 'Compte', icon: '⚙️', name: 'Mon compte', desc: 'Profil, mot de passe, rôles', href: '/compte' },
  ];

  let mePromise = null;
  const me = () => mePromise || (mePromise = fetch('/api/auth/me', { credentials: 'same-origin' })
    .then((r) => (r.ok ? r.json() : { authenticated: false })).catch(() => ({ authenticated: false })));
  const isStaff = (u) => Boolean(u && u.authenticated && (u.role === 'admin' || u.role === 'prof'));
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // Accès à une appli : libre, ou « Compte prof » / « Admin » si l'utilisateur n'a pas le rôle.
  function lockFor(app, u) {
    if (app.admin && !(u && u.role === 'admin')) return 'Admin';
    if (app.staff && !isStaff(u)) return 'Compte prof';
    return '';
  }
  // Lien d'une appli verrouillée : connexion puis retour vers l'appli.
  const hrefFor = (app, u) => (lockFor(app, u) && !(u && u.authenticated) && app.href !== '/admin'
    ? `/connexion?next=${encodeURIComponent(app.href)}` : app.href);

  function menuHtml(u) {
    const groups = [...new Set(APPS.map((a) => a.group))];
    return groups.map((g) => `<h3>${esc(g)}</h3>${APPS.filter((a) => a.group === g).map((a) => {
      const lock = lockFor(a, u);
      return `<a class="hv-app" href="${esc(hrefFor(a, u))}"><span class="hv-ico">${a.icon}</span><span>${esc(a.name)}<small>${esc(a.desc)}</small></span>${lock ? `<span class="hv-lock">🔒 ${lock}</span>` : ''}</a>`;
    }).join('')}`).join('');
  }

  let panel = null;
  async function openMenu() {
    const u = await me();
    if (!panel) {
      panel = document.createElement('div');
      panel.className = 'hv-menu';
      panel.addEventListener('click', (e) => { if (e.target === panel) panel.hidden = true; });
      document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && panel) panel.hidden = true; });
      document.body.appendChild(panel);
    }
    panel.innerHTML = `<div class="hv-menu-panel" role="dialog" aria-label="Toutes les applis">
      <div style="display:flex;align-items:center;justify-content:space-between"><b style="letter-spacing:3px">TOUTES LES APPLIS</b>
      <button class="secondary" type="button" data-close style="margin:0;padding:6px 14px">✕</button></div>
      ${u.authenticated ? `<p class="hint">Connecté : ${esc(u.username)}</p>` : '<p class="hint">Les applis 🔒 demandent un compte prof : <a href="/connexion">se connecter</a>.</p>'}
      ${menuHtml(u)}</div>`;
    panel.querySelector('[data-close]').onclick = () => { panel.hidden = true; };
    panel.hidden = false;
  }

  // Barre HVLT en haut des pages de soirée. opts.label : nom de la page courante.
  function mountNav(opts = {}) {
    if (document.querySelector('.hv-nav')) return;
    const bar = document.createElement('header');
    bar.className = 'hv-nav';
    bar.innerHTML = `<a class="hv-nav-brand" href="/espace" title="Accueil"><i><b>HV</b></i>HVLT</a>
      ${opts.label ? `<span class="hint" style="margin:0">· ${esc(opts.label)}</span>` : ''}
      <span class="hv-nav-spacer"></span>
      <button class="secondary" type="button" data-apps>☰ Toutes les applis</button>`;
    bar.querySelector('[data-apps]').onclick = openMenu;
    document.body.prepend(bar);
  }

  window.HVApps = { APPS, me, isStaff, lockFor, hrefFor, openMenu, mountNav };
})();
