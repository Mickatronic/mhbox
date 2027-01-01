// ⏱️ Horloge partagée + minuteurs fluides (TV et téléphones).
// - HVTime.now() : heure du SERVEUR (décalage mesuré via /api/time), pour que les comptes à rebours
//   de la TV et des téléphones tombent à zéro en même temps, même si l'horloge d'un appareil dérive.
// - Barres : <i data-hv-bar="DEADLINE" data-hv-total="MS"> se vident en continu (animation gérée par
//   le navigateur via transform, donc fluide), sans repartir de zéro si l'écran est redessiné.
// - Compteurs : tout élément [data-hv-deadline] (ou [data-cg-deadline]) affiche le temps restant ;
//   un .timer-ring dessine en plus un anneau qui se vide.
(function () {
  const HVTime = {
    offset: 0,
    now() { return Date.now() + this.offset; },
    async sync() {
      let best = null;
      for (let i = 0; i < 3; i++) {
        try {
          const t0 = Date.now();
          const r = await fetch('/api/time', { cache: 'no-store' });
          const { now } = await r.json();
          const t1 = Date.now();
          if (!best || t1 - t0 < best.rtt) best = { rtt: t1 - t0, offset: now + (t1 - t0) / 2 - t1 };
        } catch (e) { /* hors ligne : on garde l'horloge locale */ }
      }
      if (best && Math.abs(best.offset) > 150) this.offset = Math.round(best.offset);
    },
  };
  // Durée totale vue pour une échéance donnée (pour que l'anneau/la barre ne « repartent » pas pleins
  // quand l'écran est redessiné en cours de route).
  const totals = new Map();
  function totalFor(deadline, hint) {
    if (hint > 0) return hint;
    if (!totals.has(deadline)) totals.set(deadline, Math.max(1000, deadline - HVTime.now()));
    if (totals.size > 50) totals.delete(totals.keys().next().value);
    return totals.get(deadline);
  }
  const canAnimVar = !!(window.CSS && CSS.registerProperty);
  if (canAnimVar) {
    try { CSS.registerProperty({ name: '--hv-p', syntax: '<number>', inherits: true, initialValue: '1' }); } catch (e) { /* déjà enregistré */ }
  }
  function startBar(el) {
    const deadline = Number(el.dataset.hvBar);
    const total = totalFor(deadline, Number(el.dataset.hvTotal) || 0);
    const left = Math.max(0, deadline - HVTime.now());
    const r = Math.max(0, Math.min(1, left / total));
    el.style.transformOrigin = 'left center';
    // Sans Web Animations (vieux navigateurs de TV / box) : la barre est mise à jour à chaque tick.
    if (!el.animate || !left) { el.dataset.hvOn = 'js'; el.style.transform = `scaleX(${r})`; return; }
    el.dataset.hvOn = '1';
    el.animate([{ transform: `scaleX(${r})` }, { transform: 'scaleX(0)' }], { duration: left, easing: 'linear', fill: 'forwards' });
  }
  function startRing(el, deadline) {
    const total = totalFor(deadline, Number(el.dataset.hvTotal) || 0);
    const left = Math.max(0, deadline - HVTime.now());
    const r = Math.max(0, Math.min(1, left / total));
    el.dataset.hvOn = String(deadline);
    el.classList.add('hv-ring');
    el.style.setProperty('--hv-p', r);
    delete el.dataset.hvJs;
    if (canAnimVar && el.animate && left) {
      try { el.animate([{ '--hv-p': r }, { '--hv-p': 0 }], { duration: left, easing: 'linear', fill: 'forwards' }); return; } catch (e) { /* repli ci-dessous */ }
    }
    if (left) el.dataset.hvJs = '1'; // anneau mis à jour à chaque tick (navigateurs de TV sans CSS.registerProperty)
  }
  const ratio = (deadline, el) => Math.max(0, Math.min(1, (deadline - HVTime.now()) / totalFor(deadline, Number(el.dataset.hvTotal) || 0)));
  function fmt(left, mode) {
    const s = Math.max(0, Math.ceil(left / 1000));
    return mode === 's' ? `${s}s` : mode === 'n' ? String(s) : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }
  function tick() {
    document.querySelectorAll('[data-hv-bar]:not([data-hv-on])').forEach(startBar);
    document.querySelectorAll('[data-hv-bar][data-hv-on="js"]').forEach(el => { el.style.transform = `scaleX(${ratio(Number(el.dataset.hvBar), el)})`; });
    document.querySelectorAll('[data-hv-deadline], [data-cg-deadline]').forEach(el => {
      const deadline = Number(el.dataset.hvDeadline || el.dataset.cgDeadline);
      if (!deadline) return;
      const left = deadline - HVTime.now();
      const txt = fmt(left, el.dataset.hvFormat || el.dataset.cgFormat);
      if (el.firstChild && el.firstChild.nodeType === 3 && el.childNodes.length === 1) { if (el.firstChild.nodeValue !== txt) el.firstChild.nodeValue = txt; } else el.textContent = txt;
      el.classList.toggle('low', left <= (Number(el.dataset.hvLow) || 10) * 1000);
      if (el.classList.contains('timer-ring') && el.dataset.hvOn !== String(deadline)) startRing(el, deadline);
      else if (el.dataset.hvJs) el.style.setProperty('--hv-p', ratio(deadline, el));
    });
  }
  setInterval(tick, 200);
  // Une barre ou un anneau qui vient d'être inséré démarre tout de suite (avant l'affichage), au
  // lieu d'apparaître plein jusqu'au tick suivant : plus de « flash » quand l'écran est redessiné.
  let queued = false;
  if (window.MutationObserver) {
    new MutationObserver(() => {
      if (queued) return;
      queued = true;
      Promise.resolve().then(() => { queued = false; tick(); });
    }).observe(document.documentElement, { childList: true, subtree: true });
  }
  HVTime.kick = tick;
  HVTime.sync().then(tick);
  window.HVTime = HVTime;
})();

// 🎯 Qui doit jouer ? Quand un seul joueur agit (capitaine, conteur, juge, devineur…), les écrans
// le mettent en avant. Détection générique à partir des champs envoyés par les jeux.
(function () {
  const ROLES = [
    ['captainId', 'captainName', 'écrit le mot'],
    ['storytellerId', 'storytellerName', 'raconte'],
    ['describerId', 'describerName', 'fait deviner'],
    ['estimatorId', 'estimatorName', 'estime'],
    ['activeId', 'activeName', 'répond'],
    ['currentPlayerId', 'currentPlayerName', 'joue'],
    ['judgeId', 'judgeName', 'est le juge'],
  ];
  const players = new Map();
  window.HVUi = {
    setPlayers(list) { players.clear(); (list || []).forEach(p => players.set(p.id, p.name)); },
    // Pastille de difficulté : niveau 1/2/3, ou booléen « difficile » (Quiz Duel, La Cagnotte).
    levelChip(l) {
      if (l === undefined || l === null || l === '') return '';
      const lv = l === true ? 3 : l === false ? 0 : Number(l);
      const [cls, txt] = { 0: ['lv1', '🟢 Classique'], 1: ['lv1', '🟢 Facile'], 2: ['lv2', '🟡 Moyen'], 3: ['lv3', '🔴 Difficile'] }[lv] || [];
      return cls ? `<span class="hv-lv ${cls}">${txt}</span>` : '';
    },
    // → { id, name, verb } ou null (écrans de résultats exclus)
    activeOf(d) {
      if (!d || /reveal|result|end|score|podium|recap|summary|vote|choose|collect/i.test(String(d.phase || ''))) return null;
      for (const [idK, nameK, verb] of ROLES) {
        if (d[idK]) return { id: d[idK], name: d[nameK] || players.get(d[idK]) || '?', verb };
      }
      return null;
    },
  };
})();
