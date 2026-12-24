(function () {
  'use strict';
  const P = window.Planif, M = window.Modeles, app = document.getElementById('app');
  const LETTRES = ['p1', 'p2', 'p3', 'p4'], coul = i => LETTRES[i % 4];
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const p2 = n => String(n).padStart(2, '0');
  const hm = m => { m = ((Math.floor(m + 1e-6) % 1440) + 1440) % 1440; return p2(Math.floor(m / 60)) + ':' + p2(m % 60); };
  const mn = s => { const [h, m] = String(s).split(':'); return (+h || 0) * 60 + (+m || 0); };
  const dureeTxt = m => { m = Math.ceil(m - 1e-6); return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + p2(m % 60) : ''); };
  // Sous 5 minutes, on passe aux secondes.
  const reste = m => m <= 0 ? '0 min' : m < 5 ? Math.floor(Math.ceil(m * 60 - 1e-6) / 60) + ':' + p2(Math.ceil(m * 60 - 1e-6) % 60) : dureeTxt(m);
  const parts = m => { const t = reste(m); return t.endsWith('min') ? `${t.slice(0, -4)}<small>min</small>` : t.replace(' h', '<small>h</small>'); };

  let film = null, S = null, route = { vue: 'accueil' }, simu = 0, zoom = 1, nuit = false, connecte = false, cle = '', avant = {}, propos = null, listeCache = [];
  try { zoom = +localStorage.getItem('te-zoom') || 1; nuit = localStorage.getItem('te-nuit') === '1'; } catch { }
  const memo = (k, v) => { try { localStorage.setItem(k, v); } catch { } };

  const instant = () => new Date(Store.maintenant() + simu * 60000);
  const minuteDe = s => { const [a, m, j] = s.date.split('-').map(Number); return (instant() - new Date(a, m - 1, j)) / 60000; };
  const noter = (s, t) => { s.journal.push({ t: Date.now(), m: t }); if (s.journal.length > 300) s.journal.shift(); };

  /* ---------- Illustrations ---------- */
  const DESSINS = {
    papiers: '<rect x="30" y="18" width="104" height="138" class="a"/><path d="M46 40h52M46 58h72M46 70h72M46 82h50" class="b"/><rect x="46" y="100" width="72" height="22" class="c"/><rect x="104" y="92" width="112" height="72" rx="7" class="d"/><circle cx="132" cy="120" r="11" class="f"/><path d="M116 148c3-18 29-18 32 0z" class="f"/><path d="M162 114h38M162 128h38M162 142h24" class="b"/>',
    tel: '<rect x="50" y="22" width="62" height="118" rx="9" class="a"/><path d="M73 32h16" class="b"/><circle cx="81" cy="80" r="15" class="n"/><path d="M81 60v18" class="k"/><path d="M154 34h34l5 28h-44zM149 110h44l-5 28h-34z" class="d"/><rect x="143" y="60" width="56" height="52" rx="12" class="a"/><circle cx="171" cy="86" r="11" class="n"/><path d="M171 71v13" class="k"/>',
    table: '<path d="M20 128h210M44 128v34M206 128v34" class="b"/><path d="M60 112l74-52 6 8-74 52-11 3z" class="d"/><rect x="146" y="58" width="50" height="62" rx="5" class="a"/><rect x="154" y="66" width="34" height="13" class="c"/><path d="M156 90h6M168 90h6M180 90h6M156 102h6M168 102h6M180 102h6" class="b"/>',
    entete: '<rect x="54" y="12" width="142" height="154" class="a"/><rect x="66" y="24" width="118" height="54" class="c"/><path d="M74 38h34M74 52h50M74 66h42" class="b"/><path d="M114 38h60M130 52h44M122 66h52" class="e"/><path d="M82 90v66" class="r"/><path d="M92 100h92M92 114h92M92 128h92M92 142h92" class="l"/>',
    encre: '<rect x="40" y="26" width="130" height="136" class="a"/><path d="M62 26v136" class="r"/><path d="M74 54h80M74 72h80M74 90h52" class="e"/><path d="M130 96l64-70 14 12-64 70-20 8z" class="d"/>',
    porte: '<rect x="56" y="20" width="96" height="134" class="a"/><path d="M72 46h64M72 62h64M72 78h40" class="l"/><path d="M168 60a34 34 0 1 1 0 68 34 34 0 0 1 0-68z" class="d"/><path d="M168 74v20l14 9" class="b"/>',
    poste: '<rect x="46" y="24" width="158" height="98" rx="6" class="a"/><path d="M62 48l14 11-14 11M86 72h28" class="b"/><path d="M102 122v20h46v-20M78 146h94" class="b"/><circle cx="176" cy="98" r="9" class="v"/>'
  };
  const dessin = k => {
    if (k === 'pages') return `<div class="pages">${[1, 2, 3, 4, 5, 6, 7, 8].map(n => `<i class="${n === 1 ? 'une' : ''}"><b>${n}/8</b></i>`).join('')}</div>`;
    if (k === 'temps' && S.phases) return feuilles(-1, null);
    if (k === 'entete' && S.type === 'ecrit') return enTete(S, true);
    return DESSINS[k] ? `<svg viewBox="0 0 250 176" class="dessin" aria-hidden="true">${DESSINS[k]}</svg>` : '';
  };
  const PICTOS = {
    tel: '<rect x="14" y="5" width="20" height="38" rx="4"/><path d="M22 37h4"/>', montre: '<rect x="13" y="14" width="22" height="20" rx="5"/><path d="M17 14l2-9h10l2 9M17 34l2 9h10l2-9"/>',
    sac: '<rect x="9" y="17" width="30" height="24" rx="5"/><path d="M17 17v-5a7 7 0 0 1 14 0v5M9 28h30"/>', parler: '<path d="M6 9h26v18H18l-8 7v-7H6z"/><path d="M37 17h5v17h-4v6l-7-6h-9"/>',
    preter: '<path d="M8 17h28l-7-7M40 31H12l7 7"/>', ia: '<rect x="11" y="13" width="26" height="22" rx="4"/><path d="M24 13V6M19 22v4M29 22v4M6 22v6M42 22v6M18 41h12"/>'
  };
  const picto = k => `<svg viewBox="0 0 48 48" aria-hidden="true">${PICTOS[k] || ''}<path d="M6 42L42 6" class="barre"/></svg>`;

  /* ---------- En-tête de copie (modèle national CCYC) ----------
     Dessin de l'en-tête de la copie d'examen : les zones personnelles restent vides et numérotées,
     les zones de l'épreuve sont pré-remplies, une lettre par case, avec la valeur à recopier. */
  const LIB_COPIE = { 'Examen': 'Concours / Examen', 'Spécialité ou option': 'Section / Spécialité / Série', 'Épreuve': 'Épreuve / Sous-épreuve', 'Matière': 'Matière', 'Session': 'Session', 'Repère': 'Repère de l’épreuve', 'Académie': 'Académie' };
  const ORDRE_COPIE = Object.keys(LIB_COPIE);
  const cases = (n, v = '') => { const l = [...String(v).toUpperCase()].slice(0, n); return `<span class="cc__cases" style="--n:${n}">${Array.from({ length: n }, (_, i) => `<i>${l[i] && l[i] !== ' ' ? esc(l[i]) : ''}</i>`).join('')}</span>`; };
  const pastille = n => `<b class="cc__n">${n}</b>`;
  function enTete(s, grand) {
    const ex = Object.entries(s.copie || {}).filter(([, v]) => v).sort((a, b) => ORDRE_COPIE.indexOf(a[0]) - ORDRE_COPIE.indexOf(b[0]));
    const feuille = `<div class="cc__feuille">
      <div class="cc__haut"><span>Modèle CCYC : ©DNE</span><span>Copie d’examen</span></div>
      <div class="cc__perso">
        <div class="cc__l">${pastille(1)}<span class="cc__lib">Nom de famille<small>(naissance) suivi, s’il y a lieu, du nom d’usage</small></span>${cases(22)}</div>
        <div class="cc__l">${pastille(2)}<span class="cc__lib">Prénom(s)</span>${cases(22)}</div>
        <div class="cc__l cc__l--2"><div class="cc__l">${pastille(3)}<span class="cc__lib">N° candidat</span>${cases(10)}</div><div class="cc__l"><span class="cc__lib">N° d’inscription</span>${cases(10)}</div></div>
        <div class="cc__l">${pastille(4)}<span class="cc__lib">Né(e) le</span>${cases(2)}<em>/</em>${cases(2)}<em>/</em>${cases(4)}</div>
        <p class="cc__aide">(Les numéros figurent sur la convocation, si besoin demander à un surveillant.)</p>
      </div>
      ${ex.length ? `<div class="cc__examen">${pastille(5)}<div class="cc__grille">${ex.map(([k, v]) => `<div class="cc__l"><span class="cc__lib">${esc(LIB_COPIE[k] || k)}</span>${cases(Math.min(18, Math.max(String(v).length, 4)), v)}</div>`).join('')}</div></div>` : ''}
      <p class="cc__pli">Il est interdit aux candidats de signer leur composition ou d’y mettre un signe quelconque pouvant indiquer sa provenance.</p></div>`;
    const leg = [['Votre nom de famille de naissance, en majuscules, une lettre par case'], ['Votre premier prénom, en majuscules'], ['Les numéros de votre convocation'], ['Votre date de naissance'], ex.length ? ['Recopiez ces informations telles qu’elles sont affichées'] : null].map((x, i) => x && `<li>${pastille(i + 1)}<span>${x[0]}</span></li>`).filter(Boolean).join('');
    return `<figure class="cc ${grand ? 'cc--grand' : ''}">${feuille}${grand ? `<ol class="cc__legende">${leg}</ol>` : ''}</figure>`;
  }

  /* ---------- Règle graduée ---------- */
  function regle(a, b, t, marques = []) {
    const L = b - a, pas = L > 420 ? 15 : L > 200 ? 10 : 5, gros = L > 300 ? 60 : L > 130 ? 30 : 15, x = m => ((m - a) / L * 100).toFixed(3) + '%';
    let h = '';
    for (let m = Math.ceil(a / pas) * pas; m <= b; m += pas) {
      const g = m % gros === 0, moy = m % (gros / (gros === 15 ? 3 : 2)) === 0;
      h += `<i class="${g ? 'g' : moy ? 'm' : ''}" style="left:${x(m)}">${g && m - a > L * .015 && b - m > L * .015 ? `<b>${hm(m)}</b>` : ''}</i>`;
    }
    return `<div class="regle"><span class="use" style="width:${Math.max(0, Math.min(100, (t - a) / L * 100)).toFixed(3)}%"></span>${h}${marques.map(q => `<u class="${q.c || ''}" style="left:${x(q.m)}"><b>${esc(q.t)}</b></u>`).join('')}</div>`;
  }

  /* ---------- Frise des candidats ---------- */
  const bornes = plans => [Math.floor(Math.min(...plans.map(p => p[0].s)) / 10) * 10, Math.ceil(Math.max(...plans.map(p => p[p.length - 1].e)) / 10) * 10];
  function frise(s, plans, t = null, o = {}) {
    const [a, b] = bornes(plans), L = b - a, x = m => ((m - a) / L * 100).toFixed(3) + '%';
    const conf = P.conflits(s.phases, plans).filter(c => c.type === 'jury');
    const attend = c => s.cands[c].lance === false;
    const prog = (p, c) => t === null || attend(c) || t < p.s ? '' : p.e <= t ? 'passe' : 'cours';
    const bande = (p, i, c) => `<i class="bande ${coul(i)} ${prog(p, c)} ${conf.some(k => (k.a === c && k.i === i) || (k.b === c && k.j === i)) ? 'conflit' : ''}" style="left:${x(p.s)};width:${((p.e - p.s) / L * 100).toFixed(3)}%;--f:${t === null ? 0 : ((t - p.s) / (p.e - p.s) * 100).toFixed(2)}%" title="${esc(s.phases[i].nom)}, ${hm(p.s)} à ${hm(p.e)}"><b>${i + 1}</b>${o.heures ? `<em>${o.minutes ? Math.round(p.e - p.s) + ' min' : hm(p.s)}</em>` : ''}</i>`;
    const lignes = plans.map((pl, c) => `<div class="fl"><span class="fn">${esc(s.cands[c].nom)}</span><div class="piste">${pl.map((p, i) => bande(p, i, c)).join('')}</div>${o.droite ? o.droite(c) : ''}</div>`).join('');
    const jury = plans.flatMap((pl, c) => pl.map((p, i) => ({ ...p, i, c }))).filter(p => s.phases[p.i].jury);
    return `<div class="frise ${o.mini ? 'mini' : ''}">
      ${o.mini ? '' : `<div class="fl"><span class="fn"></span><div class="piste sansfond">${regle(a, b, t ?? a)}</div>${o.droite ? '<span class="fd"></span>' : ''}</div>`}${lignes}
      <div class="fl jury"><span class="fn">Commission</span><div class="piste">${jury.map(p => `<i class="bande j ${conf.some(k => (k.a === p.c && k.i === p.i) || (k.b === p.c && k.j === p.i)) ? 'conflit' : ''}" style="left:${x(p.s)};width:${((p.e - p.s) / L * 100).toFixed(3)}%" title="${esc(s.cands[p.c].nom)}, ${hm(p.s)} à ${hm(p.e)}"><b>${esc(s.cands[p.c].nom)}</b></i>`).join('')}</div>${o.droite ? '<span class="fd"></span>' : ''}</div>
      ${t !== null && t >= a && t <= b ? `<div class="fl curseur ${o.droite ? 'avecd' : ''}"><span class="fn"></span><div class="piste sansfond"><span class="trait" style="left:${x(t)}"></span></div>${o.droite ? '<span class="fd"></span>' : ''}</div>` : ''}</div>`;
  }

  const listes = p => `<div class="droits"><div class="oui"><h4>Autorisé</h4><ul>${p.oui.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div><div class="non"><h4>Interdit</h4><ul>${p.non.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div></div>`;

  // Les temps de l'épreuve, posés côte à côte comme des feuilles de brouillon de couleur.
  function feuilles(actif, plan, t, etat) {
    return `<div class="feuilles n${S.phases.length} ${actif >= 0 ? 'encours' : ''}">${S.phases.map((p, i) => {
      const d = plan ? plan[i] : null, on = i === actif;
      return `<section class="feuille ${coul(i)} ${on ? 'on' : ''} ${plan && d.e <= t && !on ? 'passe' : ''}">
        <header><b class="num">${i + 1}</b><h3>${esc(p.nom)}</h3></header>
        <p class="quand">${d ? `${hm(d.s)} à ${hm(d.e)}` : dureeTxt(p.min)}${p.jury ? ', avec la commission' : ''}</p>
        ${on ? `<p class="gros">${etat.st === 'temps' ? parts(d.e - t) : 'Terminé'}</p>${etat.st === 'temps' ? regle(d.s, d.e, t) : `<p class="quand">Suite à ${hm(etat.fin)}. Cessez de travailler et attendez la commission.</p>`}` : ''}
        ${listes(p)}</section>`;
    }).join('')}</div>`;
  }

  /* Prévision affichée : si un départ prévu est dépassé, ou si un départ réel crée un double oral,
     les candidats non lancés prennent les horaires conseillés. Leur chrono ne tourne pas avant le lancement. */
  function vif(s, t) {
    if (s.type === 'ecrit') return s.epreuves.some(e => e.pause != null) ? { ...s, epreuves: s.epreuves.map(e => e.pause != null ? { ...e, min: e.min + Math.max(0, t - e.pause), suspendue: true } : e) } : s;
    if (!s.plans) return s;
    // Un candidat en pause : son temps en cours est figé, la suite glisse d'autant.
    if (s.cands.some(c => c.pause != null)) s = { ...s, plans: s.plans.map((p, i) => s.cands[i].pause != null ? P.retarder(p, s.cands[i].pause, Math.max(0, t - s.cands[i].pause)) : p) };
    const libre = i => s.cands[i].lance === false;
    if (!s.plans.some((p, i) => libre(i))) return s;
    if (!s.plans.some((p, i) => libre(i) && p[0].s <= t) && !P.conflits(s.phases, s.plans).some(c => libre(c.a) || libre(c.b))) return s;
    const r = conseiller(s, t); if (!r) return s;
    return { ...s, glisse: true, plans: s.plans.map((p, i) => (r.find(x => x.i === i) || { plan: p }).plan) };
  }
  const enRetard = (s, i, t) => S.cands[i].lance === false && S.plans[i][0].s <= t;
  const enPause = i => S.cands && S.cands[i] && S.cands[i].pause != null;
  // Jauge des temps : chaque segment a la largeur de sa durée et se vide.
  const jauge = (s, pl, t, fige) => `<div class="jauge">${pl.map((p, i) => `<i class="${coul(i)} ${fige || t < p.s ? '' : t >= p.e ? 'passe' : 'cours'}" style="flex:${p.e - p.s};--f:${((t - p.s) / (p.e - p.s) * 100).toFixed(2)}%"><b>${Math.round(p.e - p.s)}</b></i>`).join('')}</div>`;

  /* ---------- Écran de projection ---------- */
  function stade(s, t) {
    if (s.vue === 'consignes') return 'consignes';
    if (s.type === 'ecrit') {
      const d = Math.min(...s.epreuves.map(e => e.debut)), f = Math.max(...s.epreuves.map(e => finMax(e)));
      return s.vue === 'epreuve' ? 'epreuve' : t < d ? 'consignes' : t < f ? 'epreuve' : 'fin';
    }
    if (!s.plans) return s.vue === 'epreuve' ? 'vide' : 'consignes';
    const [a, b] = [Math.min(...s.plans.map(p => p[0].s)), Math.max(...s.plans.map(p => p[p.length - 1].e))];
    return s.vue === 'epreuve' ? 'epreuve' : t < a ? 'consignes' : t < b ? 'epreuve' : 'fin';
  }
  const finMax = e => e.debut + e.min * (e.tt ? 4 / 3 : 1);
  const debutDe = s => s.type === 'ecrit' ? Math.min(...s.epreuves.map(e => e.debut)) : s.plans ? Math.min(...s.plans.map(p => p[0].s)) : s.debut;

  function consigneActive(s) {
    const n = s.consignes.length; if (!n) return -1;
    return s.auto > 0 ? Math.floor(Store.maintenant() / 1000 / s.auto) % n : Math.min(s.consigne, n - 1);
  }

  function htmlConsignes(s, t) {
    const i = consigneActive(s), c = s.consignes[i], d = debutDe(s), r = d - t;
    return `<main class="consignes">
      ${c ? `<section class="consigne ${c.img === 'temps' || (c.img === 'entete' && s.type === 'ecrit') ? 'large' : ''} ${c.img === 'entete' ? 'cons-entete' : ''}">${dessin(c.img)}<div><h2>${esc(c.t)}</h2>${c.d ? `<p>${esc(c.d)}</p>` : ''}</div></section>` : ''}
      <ol class="fil">${s.consignes.map((x, k) => `<li class="${k === i ? 'on' : ''}"><b>${k + 1}</b>${esc(x.t)}</li>`).join('')}</ol>
      <aside class="depart"><span>${r > 0 ? 'Début dans' : 'Début prévu à'}</span><strong>${r > 1440 ? Math.ceil(r / 1440) + '<small>jours</small>' : r > 0 ? parts(r) : hm(d)}</strong>${r > 0 ? `<span>à ${hm(d)}</span>` : ''}</aside></main>`;
  }

  /* Écrit : une carte par épreuve, cadran qui se vide, jalons de l'épreuve, puis la copie et les interdits. */
  const etatE = (e, t) => {
    const f = e.debut + e.min, ft = finMax(e);
    if (e.suspendue) return 'pause';
    if (t < e.debut) return 'avant';
    if (t >= (e.tt ? ft : f)) return 'fini';
    if (t >= f) return 'tiers';
    return f - t <= 5 ? 'urgent' : f - t <= 15 ? 'bientot' : 'cours';
  };
  const LIB_E = { avant: 'À venir', cours: 'En cours', bientot: 'Dernier quart d’heure', urgent: 'Dernières minutes', tiers: 'Tiers temps en cours', fini: 'Terminé', pause: 'Épreuve suspendue' };
  function anneau(f) {
    const r = 52, c = 2 * Math.PI * r;
    return `<svg class="anneau" viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r="${r}" class="anneau__fond"/><circle cx="60" cy="60" r="${r}" class="anneau__arc" stroke-dasharray="${c.toFixed(1)}" stroke-dashoffset="${(c * Math.min(1, Math.max(0, f))).toFixed(1)}"/></svg>`;
  }
  function htmlEcrit(s, t) {
    const cartes = s.epreuves.map(e => {
      const f = e.debut + e.min, ft = finMax(e), so = s.sortie ? e.debut + s.sortie : 0, st = etatE(e, t);
      const total = st === 'tiers' ? ft - f : e.min, restant = st === 'tiers' ? ft - t : f - t;
      const frac = st === 'avant' ? 0 : st === 'fini' ? 1 : 1 - restant / total;
      const grand = st === 'avant' ? `<small>début dans</small><strong>${parts(e.debut - t)}</strong>` : st === 'fini' ? '<strong class="fini">Terminé</strong>'
        : `<small>${st === 'pause' ? 'suspendue, reste' : st === 'tiers' ? 'tiers temps, reste' : 'temps restant'}</small><strong>${parts(restant)}</strong>`;
      const jalons = [{ ico: '▶', lib: 'Début', h: e.debut }, so && so < f ? { ico: '🚪', lib: 'Sortie autorisée', h: so } : null,
        { ico: '⏹', lib: e.tt ? 'Fin sans tiers temps' : 'Fin', h: f }, e.tt ? { ico: '⅓', lib: 'Fin du tiers temps', h: ft } : null].filter(Boolean);
      const marques = [{ m: f, t: 'Fin ' + hm(f), c: 'fin' }]; if (e.tt) marques.push({ m: ft, t: '⅓ ' + hm(ft), c: 'fin' });
      return `<section class="carteE st-${st}">
        <div class="cadran">${anneau(frac)}<div class="cadran__txt">${grand}</div></div>
        <div class="carteE__corps"><header><h2>${esc(e.nom)}</h2><span class="puce">${LIB_E[st]}</span></header>
          <p class="carteE__duree">Durée ${dureeTxt(e.min)}${e.tt ? ` · avec tiers temps ${dureeTxt(ft - e.debut)}` : ''}${so && so < f ? (t >= so ? ' · <b class="ok">Sortie autorisée</b>' : ` · aucune sortie avant ${hm(so)}`) : ''}</p>
          <ol class="jalons">${jalons.map(j => `<li class="${t >= j.h ? 'fait' : ''}"><span class="ico">${j.ico}</span><b>${hm(j.h)}</b><span>${j.lib}</span></li>`).join('')}</ol>
          ${regle(e.debut, e.tt ? ft : f, t, marques)}</div></section>`;
    }).join('');
    return `<main class="ecrit2 n${s.epreuves.length}"><div class="cartesE">${cartes}</div><div class="bas2">
      <section class="copieM"><h3>À reporter sur la copie</h3>${enTete(s, false)}<p class="cc__rappel"><b class="cc__n">1</b>–<b class="cc__n">4</b> comme sur la convocation · <b class="cc__n">5</b> à recopier · numérotez chaque page : <b>1/8, 2/8…</b></p></section>
      ${s.interdits.length ? `<section class="interdits2"><h3>Interdit pendant l’épreuve</h3><ul>${s.interdits.map(k => `<li>${picto(k)}<span>${esc(M.INTERDITS[k])}</span></li>`).join('')}</ul></section>` : ''}</div></main>`;
  }

  function htmlTemps(s, t) {
    if (route.cand != null && s.plans[route.cand]) {
      const pl = s.plans[route.cand], e = P.etat(s.phases, pl, t);
      if (e.st === 'avant') return enRetard(s, route.cand, t) ? `<main class="seul"><p class="annonce">Tenez-vous prêt, l’enseignant va lancer votre épreuve.</p>${jauge(s, pl, t, true)}${feuilles(-1, null)}</main>` : `<main class="seul"><p class="annonce">Votre épreuve commence dans <b>${reste(e.fin - t)}</b>, à ${hm(e.fin)}</p>${jauge(s, pl, t, true)}${feuilles(-1, pl, t)}</main>`;
      if (e.st === 'fini') return htmlFin();
      return `<main class="seul"><p class="annonce qui">${esc(s.cands[route.cand].nom)}</p>${jauge(s, pl, t)}${feuilles(e.i, pl, t, e)}</main>`;
    }
    const et = s.plans.map(p => P.etat(s.phases, p, t));
    const droite = c => { const e = et[c]; return `<span class="fd ${e.st === 'temps' && e.fin - t <= 5 ? 'alerte' : ''}">${e.st === 'fini' ? 'Terminé' : e.st === 'avant' ? (enRetard(s, c, t) ? '<small>en attente</small>Prêt' : `<small>débute dans</small>${reste(e.fin - t)}`) : `<small>${e.st === 'temps' ? 'reste' : 'reprise dans'}</small>${reste(e.fin - t)}`}</span>`; };
    const actifs = et.map((e, c) => ({ e, c })).filter(x => x.e.st !== 'fini').sort((a, b) => (a.e.st === 'avant') - (b.e.st === 'avant')).slice(0, 3).sort((a, b) => a.c - b.c);
    return `<main class="multi">${frise(s, s.plans, t, { droite, heures: true, minutes: true })}<div class="cartes n${actifs.length}">${actifs.map(({ e, c }) => {
      const i = Math.max(0, e.i), p = s.phases[i];
      return `<section class="feuille ${e.st === 'temps' ? coul(i) : 'neutre'}"><header>${e.st === 'temps' ? `<b class="num">${i + 1}</b>` : ''}<h3>${esc(s.cands[c].nom)}</h3><span class="quand">${enPause(c) ? '⏸ En pause, ' + esc(p.nom) : e.st === 'temps' ? esc(p.nom) + ', jusqu’à ' + hm(e.fin) : e.st === 'avant' ? (enRetard(s, c, t) ? 'Attend le lancement' : 'Débute à ' + hm(e.fin)) : e.st === 'marge' ? 'Marge technique, reprise à ' + hm(e.fin) : 'Attente, reprise à ' + hm(e.fin)}</span></header>${e.st === 'temps' ? listes(p) : `<p class="quand">${e.st === 'avant' ? 'Convocation et pièce d’identité prêtes.' : 'La réalisation est arrêtée. La commission appelle le candidat.'}</p>`}</section>`;
    }).join('')}</div></main>`;
  }
  const htmlFin = () => `<main class="fin"><h2>L’épreuve est terminée</h2><p>${S.type === 'ecrit' ? 'Posez vos stylos et restez assis. Vérifiez la numérotation des pages avant de rendre votre copie et d’émarger.' : 'Laissez l’environnement en l’état et reprenez vos affaires en silence. Les notes ne sont pas communiquées.'}</p></main>`;

  function corpsEcran() {
    const t = minuteDe(S), d = instant(), s = vif(S, t), st = stade(s, t);
    const corps = st === 'consignes' ? htmlConsignes(s, t) : st === 'fin' ? htmlFin() : st === 'vide' ? '<main class="fin"><h2>Aucun planning retenu</h2><p>Choisissez un planning dans les réglages.</p></main>' : S.type === 'ecrit' ? htmlEcrit(s, t) : htmlTemps(s, t);
    signaler(st, t, s);
    return `<header class="haut"><div class="horloge"><strong>${p2(d.getHours())}:${p2(d.getMinutes())}<small>${p2(d.getSeconds())}</small></strong></div><div class="titre"><h1>${esc(S.titre)}</h1><p>${esc([d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }), S.salle && 'salle ' + S.salle, S.centre].filter(Boolean).join(', '))}</p></div>${simu ? '<p class="repet">Répétition, heure simulée</p>' : ''}${Store.connecte() ? '' : '<p class="repet">Serveur injoignable, le chrono continue</p>'}</header>${corps}${S.message ? `<p class="message">${esc(S.message)}</p>` : ''}`;
  }

  /* ---------- Sons et voix ---------- */
  let audio = null;
  function bip(n) {
    if (!audio) return;
    for (let k = 0; k < n; k++) { const o = audio.createOscillator(), g = audio.createGain(), t = audio.currentTime + k * .45; o.frequency.value = 660; g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(.18, t + .02); g.gain.exponentialRampToValueAtTime(.001, t + .4); o.connect(g).connect(audio.destination); o.start(t); o.stop(t + .42); }
  }
  function signaler(st, t, s) {
    const f = S.type === 'ecrit' ? S.epreuves.flatMap(e => e.tt ? [e.debut + e.min, finMax(e)] : [e.debut + e.min]) : s.plans ? (route.cand != null && s.plans[route.cand] ? [s.plans[route.cand]] : s.plans).flatMap(p => p.map(x => x.e)) : [];
    if (S.sons && avant.t != null && t > avant.t && t - avant.t < .2) for (const [q, n] of [[5, 1], [0, 3]]) if (f.some(x => avant.t < x - q && t >= x - q)) { bip(n); break; }
    avant.t = t;
    const i = st === 'consignes' ? consigneActive(S) : -1;
    if (S.voix && audio && i >= 0 && i !== avant.i && 'speechSynthesis' in window) { speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(S.consignes[i].t + '. ' + S.consignes[i].d); u.lang = 'fr-FR'; speechSynthesis.speak(u); }
    avant.i = i;
  }

  function vueEcran() {
    const t = minuteDe(S) - simu, d = debutDe(S), f = S.type === 'ecrit' ? Math.max(...S.epreuves.map(finMax)) : S.plans ? Math.max(...S.plans.map(p => p[p.length - 1].e)) : d + 60;
    app.innerHTML = `<div class="ecran ${nuit ? 'nuit' : ''}" style="--z:${zoom}"><div id="scene"></div><nav class="outils" aria-label="Outils d’affichage">
      <button data-a="plein">Plein écran</button><button data-a="nuit">${nuit ? 'Fond clair' : 'Fond sombre'}</button><button data-a="zoom" data-v="-0.05" aria-label="Réduire">−</button><button data-a="zoom" data-v="0.05" aria-label="Agrandir">+</button>
      ${S.type === 'temps' ? `<select data-a="cand" aria-label="Candidat affiché"><option value="">Tous les candidats</option>${S.cands.map((c, i) => `<option value="${i}" ${route.cand === i ? 'selected' : ''}>${esc(c.nom)}</option>`).join('')}</select>` : ''}
      <label class="repeter">Répéter <input type="range" data-a="simu" min="${Math.floor(d - 10)}" max="${Math.ceil(f + 5)}" step="1" value="${Math.round(t + simu)}"></label><button data-a="film">${film ? 'Arrêter' : 'Faire défiler'}</button><button data-a="reel">Heure réelle</button>${connecte ? `<a href="#pilote-${S.id}">Piloter</a>` : ''}</nav></div>`;
    battre();
  }

  /* ---------- Accueil ---------- */
  async function vueAccueil() {
    listeCache = (await Store.liste()).sort((a, b) => b.date.localeCompare(a.date) || a.titre.localeCompare(b.titre));
    app.innerHTML = `<div class="page"><header class="entete"><span class="hb-eyebrow">Outil prof · ex-Top épreuve</span><h1>Épreuves</h1><p>Consignes, chronomètre et planning de passage, à projeter en salle d’examen et à piloter depuis le téléphone.</p></header>
      <section class="creer"><h2>Préparer une épreuve</h2><div class="choix">
        <button data-a="creer" data-v="ecrit" class="p3"><b>Écrit sur table</b><span>Consignes, copie, tiers temps, une ou plusieurs épreuves</span></button>
        <button data-a="creer" data-v="sisr" class="p4"><b>BTS SIO E6, SISR</b><span>Les 4 temps et le planning de passage</span></button>
        <button data-a="creer" data-v="slam" class="p2"><b>BTS SIO E6, SLAM</b><span>Les 4 temps et le planning de passage</span></button>
        <button data-a="creer" data-v="libre" class="p1"><b>Oral avec préparation</b><span>À vous de définir les temps</span></button></div></section>
      <section><h2>Mes épreuves</h2>${listeCache.length ? `<ul class="liste">${listeCache.map(s => `<li><div><b>${esc(s.titre)}</b><span>${new Date(s.date + 'T12:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })}${s.salle ? ', salle ' + esc(s.salle) : ''}${s.type === 'temps' ? ', ' + s.cands.length + ' candidat' + (s.cands.length > 1 ? 's' : '') : ''}${s.auteur ? ', par ' + esc(s.auteur) : ''}</span></div><div class="actions"><a class="bt plein" href="#ecran-${s.id}">Projeter</a><a class="bt" href="#pilote-${s.id}">Piloter</a><a class="bt" href="#reglages-${s.id}">Régler</a><button class="bt" data-a="copie" data-v="${s.id}">Dupliquer</button><button class="bt danger" data-a="suppr" data-v="${s.id}">Supprimer</button></div></li>`).join('')}</ul>` : '<p class="vide">Aucune épreuve pour l’instant. Choisissez un modèle ci-dessus.</p>'}</section>
      ${Store.local ? '<p class="note">Version de démonstration : les réglages restent dans ce navigateur. Les candidats sont fictifs.</p>' : ''}</div>`;
  }

  function vueEntrer() {
    app.innerHTML = `<div class="page etroite"><header class="entete"><h1>Épreuves</h1><p>Connectez-vous avec un compte prof pour préparer et piloter les épreuves. L’écran de projection s’ouvre sans compte, avec son lien.</p></header><button class="bt plein" data-a="entrer">Se connecter</button></div>`;
  }

  /* ---------- Réglages ---------- */
  const champ = (lib, k, v, type = 'text', plus = '') => `<label>${lib}<input data-k="${k}" data-t="${type}" type="${type === 'heure' ? 'time' : type}" value="${esc(type === 'heure' ? hm(v) : v)}" ${plus}></label>`;
  const coche = (lib, k, v) => `<label class="coche"><input type="checkbox" data-k="${k}" data-t="bool" ${v ? 'checked' : ''}>${lib}</label>`;
  const choixMaj = (c, i) => `<label>Tiers temps<select data-k="cands.${i}.maj" data-t="text">${[['', 'Aucun'], ['prep', 'Écrit et pratique'], ['oral', 'Oral'], ['tout', 'Écrit et oral']].map(([v, l]) => `<option value="${v}" ${c.maj === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>`;
  const empreinte = s => JSON.stringify([s.phases.map(p => [p.min, p.marge, p.jury, p.poste]), s.cands.map(c => c.maj), s.debut, s.postes, s.pause]);

  const options = s => ({ debut: s.debut, postes: s.postes, pause: s.pause, limite: s.limite, deroge: s.deroge });
  const RYTHMES = { 0: ['Au plus serré', 'Les entretiens s’enchaînent sans pause.'], 5: ['5 min entre deux oraux', 'Le temps de noter avant le candidat suivant.'], 10: ['10 min entre deux oraux', 'De quoi absorber un petit retard.'] };
  const org = q => ({ battement: q.battement, attente: q.attente || 0, marge: q.marge });
  const nomQ = q => q.ecart ? 'Avec dérogation' : RYTHMES[q.battement][0];
  const cleQ = q => q.ecart ? 'ecart' : q.battement;
  const estChoisi = (s, q) => s.plans && s.choix === cleQ(q);

  // Ce qui s'écarte de la circulaire dans un planning, candidat par candidat.
  function ecarts(s, plans) {
    const l = [];
    plans.forEach((pl, c) => pl.forEach((p, i) => {
      const f = s.phases[i], ref = s.ref && s.ref.min.length === s.phases.length ? s.ref : { min: s.phases.map(x => x.min), marge: s.phases.map(x => x.marge) };
      const d = P.duree({ ...f, min: ref.min[i] }, s.cands[c]), vu = p.e - p.s, n = esc(s.cands[c].nom);
      if (vu !== d) l.push({ grave: vu < d, t: `${n}, ${esc(f.nom)} : ${vu} min au lieu de ${d}` });
      if (i + 1 < pl.length) {
        const trou = pl[i + 1].s - p.e, m = ref.marge[i];
        if (trou < m) l.push({ t: `${n} : marge technique de ${trou} min au lieu de ${m}` });
        else if (trou > m) l.push({ t: `${n} attend ${trou - m} min avant ${esc(s.phases[i + 1].nom.toLowerCase())}` });
      }
    }));
    const n = P.postesUtiles(s.phases, plans);
    if (s.ref && n > 2) l.push({ t: `${n} postes en parallèle, l’organisation type en prévoit 2` });
    return l;
  }
  const blocEcarts = (s, plans) => { const l = ecarts(s, plans); return l.length ? `<details class="ecarts" ${l.some(x => x.grave) ? 'open' : ''}><summary>${l.length} écart${l.length > 1 ? 's' : ''} à la circulaire</summary><ul>${l.map(x => `<li class="${x.grave ? 'grave' : ''}">${x.t}</li>`).join('')}</ul>${l.some(x => x.grave) ? '<p>Un temps raccourci crée une inégalité entre candidats. Faites-le valider par la commission et inscrivez-le au procès-verbal.</p>' : ''}</details>` : '<p class="note">Aucun écart à la circulaire.</p>'; };

  function blocPlanning(s) {
    propos = s.cands.length && s.phases.length ? P.proposer(s.phases, s.cands, options(s)) : [];
    const per = s.plans && s.empreinte !== empreinte(s), ordre = P.meilleurOrdre(s.phases, s.cands, options(s)), lance = s.plans && s.cands.some(c => c.lance);
    const seq = s.cands.reduce((t, c) => t + P.derouler(s.phases, c, 0).at(-1).e, 0);
    return `<section><h2>Planning de passage</h2><div class="champs">${champ('Premier départ', 'debut', s.debut, 'heure')}${champ('Fin au plus tard', 'limite', s.limite, 'heure')}${champ('Postes équipés', 'postes', s.postes, 'number', 'min="1" max="20"')}${coche('Pause de la commission', 'pause', !!s.pause)}${s.pause ? champ('De', 'pause.s', s.pause.s, 'heure') + champ('À', 'pause.e', s.pause.e, 'heure') : ''}${coche('Autoriser de légères dérogations', 'deroge', s.deroge)}</div>
      <p class="note nonimp">Une dérogation joue sur l’attente avant un entretien, puis sur la marge technique. Elle ne raccourcit jamais un temps.</p>
      ${s.cands.length > 5 ? '<p class="alerte-t">Plus de 5 candidats : la circulaire E6 2025 fixe cette limite par jour et par commission.</p>' : ''}
      ${ordre ? `<p class="conseil nonimp">En passant dans l’ordre ${ordre.map(i => esc(s.cands[i].nom)).join(', ')}, vous finiriez plus tôt.</p>${lance ? '' : `<button class="bt nonimp" data-a="ordre" data-v="${ordre.join(',')}">Adopter cet ordre</button>`}` : ''}
      ${!propos.length ? '<p class="alerte-t">Aucun planning possible avec ces réglages. Ajoutez un poste ou déplacez la pause.</p>' : `<div class="propositions">${propos.map((q, i) => { const on = !per && estChoisi(s, q), n = P.postesUtiles(s.phases, q.plans), g = seq - (q.fin - s.debut); return `<article class="${on ? 'choisi' : ''}"><h3>${nomQ(q)}${q.conseil ? ' <mark>Conseillé</mark>' : ''}</h3><p>${q.ecart ? `Jusqu’à ${q.attente} min d’attente avant un entretien${q.marge < Math.max(...s.phases.map(p => p.marge)) ? `, marge technique réduite à ${q.marge} min` : ''}.` : RYTHMES[q.battement][1]}</p>${frise(s, q.plans, null, { mini: true })}<p class="bilan"><b>Départs ${q.plans.map(p => hm(p[0].s)).join(', ')}</b><br>Fin à ${hm(q.fin)}${q.tient ? '' : `, <strong class="rouge">${dureeTxt(q.fin - s.limite)} de trop</strong>`}. ${n} poste${n > 1 ? 's' : ''} à la fois${g > 0 ? `, ${dureeTxt(g)} de moins qu’à la suite` : ''}.</p><button class="bt ${on ? '' : 'plein'}" data-a="retenir" data-v="${i}">${on ? 'Reprendre ces horaires' : 'Retenir ce planning'}</button></article>`; }).join('')}</div>`}
      ${s.plans && per ? '<p class="alerte-t">Le planning retenu ne correspond plus aux réglages. Choisissez-en un nouveau.</p>' : ''}
      ${s.plans && !per ? `<h3>Planning retenu</h3><div class="defile">${frise(s, s.plans, null, { heures: true })}</div>${avertir(s)}${blocEcarts(s, s.plans)}${editeurs(s)}<div class="actions"><button class="bt" data-a="imprimer">Imprimer</button><button class="bt" data-a="csv">Copier pour un tableur</button></div>` : ''}</section>`;
  }

  // Début et durée de chaque temps, modifiables un par un.
  const editeurs = s => `<h3>Ajuster un créneau</h3><p class="note court">Changer un début ou une durée décale la suite du même candidat.</p><div class="defile"><table class="creneaux"><thead><tr><th>Candidat</th>${s.phases.map((p, i) => `<th>${i + 1}. ${esc(p.nom)}</th>`).join('')}</tr></thead><tbody>${s.plans.map((pl, c) => `<tr><th>${esc(s.cands[c].nom)}</th>${pl.map((p, i) => `<td class="${coul(i)}"><input type="time" value="${hm(p.s)}" data-e="debut" data-c="${c}" data-i="${i}" aria-label="Début, ${esc(s.phases[i].nom)}, ${esc(s.cands[c].nom)}"><span><input type="number" min="1" max="480" value="${Math.round(p.e - p.s)}" data-e="duree" data-c="${c}" data-i="${i}" aria-label="Durée en minutes, ${esc(s.phases[i].nom)}, ${esc(s.cands[c].nom)}"> min</span></td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  function avertir(s) {
    const direct = route.vue === 'pilote', c = P.conflits(s.phases, s.plans, { postes: s.postes, pause: s.pause }).filter(x => !direct || (x.type === 'jury' && s.cands[x.a].lance !== false && s.cands[x.b].lance !== false));
    return c.map(x => `<p class="alerte-t">${x.type === 'jury' ? `À ${hm(x.s)}, la commission est attendue à la fois par ${esc(s.cands[x.a].nom)} et ${esc(s.cands[x.b].nom)}.` : x.type === 'poste' ? `${x.n} postes seraient occupés en même temps, vous en déclarez ${s.postes}.` : `Le passage de ${esc(s.cands[x.a].nom)} empiète sur la pause.`}</p>`).join('') + (c.some(x => x.type === 'jury') ? '<button class="bt plein" data-a="resoudre">Repousser les entretiens en conflit</button>' : '');
  }

  function vueReglages() {
    const s = S, lignes = a => esc(a.join('\n'));
    app.innerHTML = `<div class="page reglages"><header class="barre"><a href="#accueil">Mes épreuves</a><span class="actions"><a class="bt" href="#pilote-${s.id}">Piloter</a><a class="bt plein" href="#ecran-${s.id}">Projeter</a></span></header>
      <section class="imp"><h1>${esc(s.titre)}</h1><div class="champs nonimp">${champ('Titre affiché', 'titre', s.titre, 'text', 'class="long"')}${champ('Date', 'date', s.date, 'date')}${champ('Salle', 'salle', s.salle)}${champ('Établissement', 'centre', s.centre)}</div></section>
      ${s.type === 'temps' ? `<section class="nonimp"><h2>Candidats</h2><div class="rangs">${s.cands.map((c, i) => `<div class="rang">${champ('Nom ou numéro affiché', `cands.${i}.nom`, c.nom)}${choixMaj(c, i)}<button class="bt danger" data-a="retirer" data-l="cands" data-v="${i}">Retirer</button></div>`).join('')}</div><button class="bt" data-a="ajouter" data-l="cands">Ajouter un candidat</button><p class="note">Ces noms sont projetés. Préférez un numéro si la salle est ouverte au public.</p></section>
      ${blocPlanning(s)}
      <section class="nonimp"><h2>Les temps de l’épreuve</h2><div class="rangs">${s.phases.map((p, i) => `<div class="rang phase ${coul(i)}"><b class="num">${i + 1}</b><div class="champs">${champ('Nom', `phases.${i}.nom`, p.nom)}${champ('Durée (min)', `phases.${i}.min`, p.min, 'number', 'min="1" max="480"')}${champ('Marge technique (min)', `phases.${i}.marge`, p.marge, 'number', 'min="0" max="60"')}${coche('Devant la commission', `phases.${i}.jury`, p.jury)}${coche('Occupe un poste', `phases.${i}.poste`, p.poste)}<label class="demi">Autorisé, une ligne par règle<textarea data-k="phases.${i}.oui" data-t="lignes" rows="3">${lignes(p.oui)}</textarea></label><label class="demi">Interdit, une ligne par règle<textarea data-k="phases.${i}.non" data-t="lignes" rows="3">${lignes(p.non)}</textarea></label></div><button class="bt danger" data-a="retirer" data-l="phases" data-v="${i}">Retirer</button></div>`).join('')}</div><button class="bt" data-a="ajouter" data-l="phases">Ajouter un temps</button><p class="note">Faites valider les règles par votre commission. L’annexe E6 interdit la communication avec un tiers, mais ne dit rien de l’IA : à trancher avant de projeter.</p></section>` :
        `<section><h2>Épreuves</h2><div class="rangs">${s.epreuves.map((e, i) => `<div class="rang">${champ('Nom', `epreuves.${i}.nom`, e.nom)}${champ('Début', `epreuves.${i}.debut`, e.debut, 'heure')}${champ('Durée (min)', `epreuves.${i}.min`, e.min, 'number', 'min="1" max="600"')}${coche('Tiers temps', `epreuves.${i}.tt`, e.tt)}<span class="calcul">Fin ${hm(e.debut + e.min)}${e.tt ? ', tiers temps ' + hm(finMax(e)) : ''}</span>${s.epreuves.length > 1 ? `<button class="bt danger" data-a="retirer" data-l="epreuves" data-v="${i}">Retirer</button>` : ''}</div>`).join('')}</div>${s.epreuves.length < 3 ? '<button class="bt" data-a="ajouter" data-l="epreuves">Ajouter une épreuve</button>' : ''}<div class="champs">${champ('Sortie autorisée après (min)', 'sortie', s.sortie, 'number', 'min="0" max="600"')}</div></section>
        <section><h2>En-tête de copie</h2><p class="note court">Les cases de l’épreuve sont pré-remplies sur l’écran, une lettre par case. Un champ vide n’est pas affiché.</p><div class="champs">${Object.keys(s.copie).sort((a, b) => ORDRE_COPIE.indexOf(a) - ORDRE_COPIE.indexOf(b)).map(k => champ(esc(LIB_COPIE[k] || k), 'copie.' + k, s.copie[k])).join('')}${'Matière' in s.copie ? '' : '<button class="bt" data-a="matiere">Ajouter « Matière »</button>'}</div><div class="apercu-cc">${enTete(s, true)}</div></section>
        <section><h2>Interdictions affichées</h2><div class="champs">${Object.entries(M.INTERDITS).map(([k, l]) => `<label class="coche"><input type="checkbox" data-a="interdit" data-v="${k}" ${s.interdits.includes(k) ? 'checked' : ''}>${l}</label>`).join('')}</div></section>`}
      <section class="nonimp"><h2>Consignes avant le départ</h2><div class="rangs">${s.consignes.map((c, i) => `<div class="rang cons"><b class="num">${i + 1}</b><div class="champs">${champ('Consigne', `consignes.${i}.t`, c.t, 'text', 'class="long"')}<label class="long">Précision<textarea data-k="consignes.${i}.d" data-t="text" rows="2">${esc(c.d)}</textarea></label></div><span class="actions">${i ? `<button class="bt" data-a="monter" data-v="${i}">Monter</button>` : ''}<button class="bt danger" data-a="retirer" data-l="consignes" data-v="${i}">Retirer</button></span></div>`).join('')}</div><button class="bt" data-a="ajouter" data-l="consignes">Ajouter une consigne</button>
        <div class="champs">${champ('Défilement automatique (s), 0 pour manuel', 'auto', s.auto, 'number', 'min="0" max="120"')}${coche('Signal sonore à 5 min et à la fin', 'sons', s.sons)}${coche('Lire les consignes à voix haute', 'voix', s.voix)}</div></section></div>`;
  }

  /* ---------- Conseil en direct ---------- */
  let memoConseil = {}, arme = null;
  // Meilleurs départs pour ceux qui n'ont pas commencé, compte tenu des départs réels des autres.
  function conseiller(s, t) {
    const k = [s.id, s.rev, Math.floor(t), JSON.stringify([s.plans, s.cands, s.org])].join();
    if (memoConseil.k === k) return memoConseil.r;
    const libres = s.cands.map((c, i) => i).filter(i => s.cands[i].lance === false), fixes = s.plans.filter((p, i) => s.cands[i].lance !== false);
    let r = null;
    if (libres.length) {
      const o = { postes: s.postes, pause: s.pause, ...(s.org || { battement: 0 }), fixes, debut: Math.max(Math.floor(t) + 1, fixes.length ? Math.max(...fixes.map(p => p[0].s)) : s.debut), pas: libres.length < 3 ? 1 : 5 };
      const p = P.planifier(s.phases, libres.map(i => s.cands[i]), o) || P.planifier(s.phases, libres.map(i => s.cands[i]), { ...o, postes: 99, pause: null });
      if (p) r = libres.map((i, n) => ({ i, plan: p[n] }));
    }
    memoConseil = { k, r }; return r;
  }
  function htmlConseil(s, v, t) {
    const l = s.cands.map((c, i) => i).filter(i => s.cands[i].lance === false).sort((a, b) => v.plans[a][0].s - v.plans[b][0].s); if (!l.length) return '';
    return `<div class="conseil"><p><b>${v.glisse ? 'Horaires à recaler.' : 'Le planning tient.'}</b> ${v.glisse ? 'Départs conseillés' : 'Prochains départs'} : ${l.map(i => `${esc(s.cands[i].nom)} à ${hm(v.plans[i][0].s)}`).join(', ')}. Fin à ${hm(Math.max(...v.plans.map(p => p.at(-1).e)))}.</p>${v.glisse ? '<button class="bt" data-a="conseil">Appliquer ces départs</button>' : ''}</div>`;
  }

  /* ---------- Pilotage ---------- */
  // Pas besoin de passer par les réglages : le planning conseillé est posé, chaque départ reste libre.
  function planAuto() {
    const l = S.cands.length && S.phases.length ? P.proposer(S.phases, S.cands, options(S)) : [], q = l.find(x => x.conseil) || l[0];
    if (!q) return false;
    S.plans = q.plans; S.choix = cleQ(q); S.org = org(q); S.cands.forEach(c => c.lance = false); S.empreinte = empreinte(S);
    noter(S, `Planning automatique, départs ${q.plans.map(p => hm(p[0].s)).join(', ')}`);
    return true;
  }
  // Qui est devant la commission, et qui arrive ensuite.
  function htmlJury(s, v, t) {
    const j = v.plans.flatMap((pl, c) => pl.map((p, i) => ({ ...p, c, i }))).filter(p => s.phases[p.i].jury && (s.cands[p.c].lance !== false || p.s > t));
    const now = j.find(p => p.s <= t && t < p.e), next = j.filter(p => p.s >= t && p !== now).sort((a, b) => a.s - b.s)[0];
    return `<div class="jury-live ${now ? 'occupe' : ''}"><span class="jury-live__ico">⚖️</span><div><b>${now ? `Commission avec ${esc(s.cands[now.c].nom)}` : 'Commission libre'}</b>
      <span>${now ? `${esc(s.phases[now.i].nom)} jusqu’à ${hm(now.e)}` : ''}${now && next ? ' · ' : ''}${next ? `ensuite ${esc(s.cands[next.c].nom)} à ${hm(next.s)}` : now ? '' : 'aucun entretien prévu'}</span></div></div>`;
  }
  let detailsOuvert = false;
  const MESSAGES = ['Merci de garder le silence.', 'Il reste 15 minutes. Vérifiez la numérotation de vos pages.', 'Une précision sur le sujet va être donnée.'];
  function vuePilote() {
    const s = S;
    app.innerHTML = `<div class="page pilote"><header class="barre"><a href="#accueil">Mes épreuves</a><span class="actions"><a class="bt" href="#reglages-${s.id}">Régler</a><a class="bt plein" href="#ecran-${s.id}">Projeter</a></span></header>
      <h1>${esc(s.titre)}</h1><p class="etat" id="v-etat"></p>
      <section><h2>Affichage en salle</h2><div class="segment">${[['auto', 'Automatique'], ['consignes', 'Consignes'], ['epreuve', 'Épreuve']].map(([v, l]) => `<button data-a="vue" data-v="${v}" class="${s.vue === v ? 'on' : ''}" aria-pressed="${s.vue === v}">${l}</button>`).join('')}</div>
        ${s.consignes.length ? `<p id="v-cons"></p><div class="actions"><button class="bt" data-a="cons" data-v="-1">Consigne précédente</button><button class="bt" data-a="cons" data-v="1">Consigne suivante</button>${s.auto ? '' : '<button class="bt" data-a="defiler">Reprendre le défilement</button>'}</div>` : ''}</section>
      ${s.type === 'ecrit' ? `<section><h2>Minutage</h2>${s.epreuves.map((e, i) => `<div class="cand"><h3>${esc(e.nom)}</h3><p id="v-c${i}"></p><div class="actions"><button class="bt plein" data-a="top" data-v="${i}">▶ Démarrer maintenant</button><button class="bt" data-a="epause" data-v="${i}">${e.pause != null ? '▶ Reprendre' : '⏸ Suspendre'}</button></div><div class="actions ajust"><button class="bt" data-a="plus" data-v="${i}" data-n="-5">−5</button><button class="bt" data-a="plus" data-v="${i}" data-n="-1">−1</button><button class="bt" data-a="plus" data-v="${i}" data-n="1">+1</button><button class="bt" data-a="plus" data-v="${i}" data-n="5">+5 min</button></div></div>`).join('')}</section>` :
        s.plans ? `<section><h2>Minutage</h2><div id="v-jury"></div><div class="defile" id="v-frise"></div>${avertir(s)}<div id="v-conseil"></div>
          <p class="note court">Démarrez n’importe quel candidat à tout moment : si la commission est occupée, son entretien attend qu’elle se libère.</p>
          ${s.cands.map((c, i) => `<div class="cand ${c.lance === false ? 'attend' : ''} ${c.pause != null ? 'pause' : ''}" id="cand${i}"><div class="rang2">${champ('Étudiant', `cands.${i}.nom`, c.nom)}${choixMaj(c, i)}</div><p class="cand__etat" id="v-c${i}"></p>${c.lance === false ? `<div class="actions lancer"><button class="bt plein" data-a="lancer" data-v="${i}">▶ Démarrer ${esc(c.nom)}</button><label class="alheure">ou à<input type="time" id="h${i}" aria-label="Heure réelle de départ de ${esc(c.nom)}"></label>${s.cands.length > 1 ? `<button class="bt danger" data-a="retirer" data-l="cands" data-v="${i}">Absent</button>` : ''}</div>` : `<div class="actions" id="v-a${i}"></div>`}</div>`).join('')}
          <div class="actions"><button class="bt" data-a="ajouter" data-l="cands">＋ Ajouter un candidat</button>${s.annuler ? '<button class="bt" data-a="annuler">↶ Annuler la dernière action</button>' : ''}</div>
          <details class="ecarts" id="v-details" ${detailsOuvert ? 'open' : ''}><summary>Ajuster un créneau précisément</summary>${editeurs(s)}${blocEcarts(s, s.plans)}</details></section>` : `<section><h2>Minutage</h2><p class="vide">Ajoutez au moins un candidat et un temps dans les <a href="#reglages-${s.id}">réglages</a>.</p></section>`}
      <section><h2>Message aux candidats</h2><form data-a="message"><label>Texte affiché en bas de l’écran<input name="m" id="msg" value="${esc(s.message)}" maxlength="160"></label><div class="actions"><button class="bt plein">Afficher</button>${s.message ? '<button type="button" class="bt" data-a="msg" data-v="">Effacer</button>' : ''}</div></form><div class="rapides">${MESSAGES.map(m => `<button data-a="msg" data-v="${esc(m)}">${esc(m)}</button>`).join('')}</div></section>
      <section><h2>Journal</h2><form data-a="noter"><label>Noter un incident<input name="m" id="inc" maxlength="300" placeholder="Panne réseau, sortie aux toilettes, retard…"></label><button class="bt">Noter</button></form>${s.journal.length ? `<ul class="journal">${s.journal.slice().reverse().map(j => `<li><b>${new Date(j.t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}</b> ${esc(j.m)}</li>`).join('')}</ul><button class="bt" data-a="journal">Copier le journal pour le procès-verbal</button>` : ''}</section></div>`;
    battre();
  }
  function battrePilote() {
    const s = S, t = minuteDe(s), v = vif(s, t), met = (id, h) => { const e = document.getElementById(id); if (e && e.innerHTML !== h) e.innerHTML = h; };
    const st = stade(v, t);
    met('v-etat', `${hm(t)}, ${st === 'consignes' ? 'les consignes sont affichées' : st === 'fin' ? 'l’épreuve est terminée' : st === 'vide' ? 'aucun planning retenu' : 'l’épreuve est en cours'}`);
    const k = consigneActive(s); if (k >= 0) met('v-cons', `${k + 1} sur ${s.consignes.length} : ${esc(s.consignes[k].t)}`);
    if (s.type === 'ecrit') v.epreuves.forEach((e, i) => { const f = e.debut + e.min; if (e.suspendue) return met('v-c' + i, `<b>Suspendue</b> depuis ${hm(s.epreuves[i].pause)}. Le temps perdu sera rendu à la reprise, fin à ${hm(f)}${e.tt ? `, tiers temps ${hm(finMax(e))}` : ''}`); met('v-c' + i, t < e.debut ? `Débute à ${hm(e.debut)}, dans ${dureeTxt(e.debut - t)}` : `${t < f ? `Reste <b>${reste(f - t)}</b>` : 'Terminé'}, fin à ${hm(f)}${e.tt ? `. Tiers temps : ${t < finMax(e) ? 'reste <b>' + reste(finMax(e) - t) + '</b>' : 'terminé'}, fin à ${hm(finMax(e))}` : ''}`); });
    else if (s.plans) {
      met('v-frise', frise(v, v.plans, t)); met('v-conseil', htmlConseil(s, v, t)); met('v-jury', htmlJury(s, v, t));
      v.plans.forEach((p, i) => {
        const e = P.etat(s.phases, p, t), suiv = p[e.i + 1], ecran = `<a class="bt" href="#ecran-${s.id}-c${i + 1}">Son écran</a>`;
        if (enPause(i)) { met('v-c' + i, `<b>⏸ En pause</b> depuis ${hm(s.cands[i].pause)}, temps ${e.i + 1} figé : reste <b>${reste(e.fin - t)}</b>`); met('v-a' + i, `<button class="bt plein" data-a="pause" data-v="${i}">▶ Reprendre</button>${ecran}`); return; }
        met('v-c' + i, e.st === 'avant' ? (enRetard(s, i, t) ? `Prévu à ${hm(s.plans[i][0].s)}, <b>à démarrer</b>` : `Prévu à ${hm(e.fin)}, dans ${dureeTxt(e.fin - t)}`) : e.st === 'fini' ? `Terminé à ${hm(e.fin)}` : e.st === 'temps' ? `Temps ${e.i + 1}, ${esc(s.phases[e.i].nom)} : reste <b>${reste(e.fin - t)}</b>, fin à ${hm(e.fin)}` : `${e.st === 'marge' ? 'Marge technique' : 'Attente'}, temps ${e.i + 2} à ${hm(e.fin)}`);
        met('v-a' + i, e.st === 'fini' ? ecran : `${suiv ? `<button class="bt plein" data-a="suivant" data-v="${i}" data-n="${e.i + 1}">${arme === i + '-' + e.i ? `Confirmer : il reste ${reste(e.fin - t).replace(/:.*/, ' min')}` : `Commencer le temps ${e.i + 2}`}</button>` : `<button class="bt plein" data-a="finir" data-v="${i}">Terminer</button>`}${e.st === 'temps' ? `<button class="bt" data-a="pause" data-v="${i}">⏸ Pause</button>` : ''}<span class="ajust"><button class="bt" data-a="retard" data-v="${i}" data-n="-5" aria-label="Retirer 5 minutes">−5</button><button class="bt" data-a="retard" data-v="${i}" data-n="-1" aria-label="Retirer 1 minute">−1</button><button class="bt" data-a="retard" data-v="${i}" data-n="1" aria-label="Ajouter 1 minute">+1</button><button class="bt" data-a="retard" data-v="${i}" data-n="5" aria-label="Ajouter 5 minutes">+5 min</button></span>${ecran}`);
      });
    }
  }

  /* ---------- Boucle et navigation ---------- */
  function battre() {
    if (!S) return;
    if (route.vue === 'ecran') { const sc = document.getElementById('scene'); if (!sc) return; const h = corpsEcran(); if (h !== cle) { sc.innerHTML = h; cle = h; } }
    else if (route.vue === 'pilote') battrePilote();
  }
  function lireRoute() {
    const [vue, id, c] = location.hash.slice(1).split('-');
    route = ['ecran', 'pilote', 'reglages'].includes(vue) && id ? { vue, id, cand: c ? +c.slice(1) - 1 : null } : { vue: 'accueil' };
  }
  function dessiner() {
    const f = document.activeElement, k = f && f.dataset ? f.dataset.k : null, y = scrollY; cle = '';
    if (route.vue === 'ecran') vueEcran(); else if (route.vue === 'pilote') vuePilote(); else vueReglages();
    if (k) { const e = app.querySelector(`[data-k="${CSS.escape(k)}"]`); if (e) e.focus({ preventScroll: true }); } if (route.vue !== 'ecran') scrollTo(0, y);
  }
  async function naviguer() {
    lireRoute(); avant = {}; clearInterval(film); film = null; if (route.vue !== 'ecran') simu = 0;
    document.body.classList.toggle('projection', route.vue === 'ecran');
    try {
      connecte = await Store.moi();
      if (route.vue === 'accueil') { S = null; return connecte ? await vueAccueil() : vueEntrer(); }
      if (route.vue !== 'ecran' && !connecte) return vueEntrer();
      S = await Store.lire(route.id); if (S && S.type === 'temps') { S.limite ??= 720; S.deroge ??= true; }
      if (!S) { app.innerHTML = '<div class="page etroite"><h1>Épreuve introuvable</h1><p>Le lien est incomplet ou l’épreuve a été supprimée.</p><a class="bt plein" href="#accueil">Voir mes épreuves</a></div>'; return; }
      if (route.vue === 'pilote' && S.type === 'temps' && !S.plans && planAuto()) sauver(); else dessiner();
      scrollTo(0, 0);
    } catch (e) { app.innerHTML = `<div class="page etroite"><h1>Connexion impossible</h1><p>${esc(e.message)}</p><button class="bt plein" data-a="recharger">Réessayer</button></div>`; }
  }
  let file = Promise.resolve();
  function dire(m) { let d = document.getElementById('bulle'); if (!d) { d = document.createElement('div'); d.id = 'bulle'; d.setAttribute('role', 'status'); document.body.append(d); } d.textContent = m; d.className = 'vu'; clearTimeout(dire.t); dire.t = setTimeout(() => d.className = '', 2600); }
  // Les enregistrements partent un par un, pour que le numéro de révision suive.
  function sauver() {
    dessiner();
    file = file.then(async () => { const s = S; try { const r = await Store.ecrire(s); s.rev = r.rev; } catch (e) { if (e.session) { S = e.session; dessiner(); } dire(e.message); } });
    return file;
  }
  const garder = () => { S.annuler = structuredClone({ plans: S.plans, cands: S.cands }); };
  async function copier(t, ok) { try { await navigator.clipboard.writeText(t); dire(ok); } catch { dire('Copie refusée par le navigateur.'); } }

  const ACTIONS = {
    creer: async v => { const s = v === 'ecrit' ? M.ecrit() : v === 'libre' ? M.libre() : M.e6(v.toUpperCase()); await Store.ecrire(s); location.hash = 'reglages-' + s.id; },
    copie: async id => { const s = structuredClone(listeCache.find(x => x.id === id)); Object.assign(s, { id: M.uid(), rev: 0, titre: s.titre + ' (copie)', date: M.jour(), journal: [], message: '', annuler: null }); await Store.ecrire(s); vueAccueil(); },
    suppr: async (id, b) => { if (!b.dataset.sur) { b.dataset.sur = 1; b.textContent = 'Confirmer la suppression'; setTimeout(() => { if (b.isConnected) { delete b.dataset.sur; b.textContent = 'Supprimer'; } }, 4000); return; } await Store.supprimer(id); vueAccueil(); },
    recharger: () => location.reload(),
    plein: () => { audio = audio || new (window.AudioContext || window.webkitAudioContext)(); if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen?.().catch(() => dire('Plein écran indisponible ici.')); navigator.wakeLock?.request('screen').catch(() => { }); },
    nuit: () => { nuit = !nuit; memo('te-nuit', nuit ? 1 : 0); dessiner(); },
    zoom: v => { zoom = Math.min(1.5, Math.max(.6, zoom + +v)); memo('te-zoom', zoom); app.querySelector('.ecran').style.setProperty('--z', zoom); },
    film: () => {
      if (film) { clearInterval(film); film = null; return dessiner(); }
      const f = app.querySelector('[data-a=simu]'), fin = +f.max; if (minuteDe(S) >= fin - 1 || minuteDe(S) < +f.min) simu += +f.min - minuteDe(S);
      if (S.plans) S.cands.forEach(c => { if (c.lance === false) c.lance = 'essai'; });
      film = setInterval(() => { simu += .5; avant = {}; const x = app.querySelector('[data-a=simu]'); if (x) x.value = minuteDe(S); battre(); if (!x || minuteDe(S) >= fin) { clearInterval(film); film = null; if (x) dessiner(); } }, 125); dessiner();
    },
    reel: () => { clearInterval(film); film = null; S.cands?.forEach(c => { if (c.lance === 'essai') c.lance = false; }); simu = 0; avant = {}; dessiner(); },
    retenir: v => { const q = propos[v]; S.plans = q.plans; S.choix = cleQ(q); S.org = org(q); S.cands.forEach(c => c.lance = false); S.empreinte = empreinte(S); S.annuler = null; noter(S, `Planning retenu : ${nomQ(q)}, départs ${q.plans.map(p => hm(p[0].s)).join(', ')}`); sauver(); dire('Planning retenu'); },
    ordre: v => { S.cands = v.split(',').map(i => S.cands[i]); S.plans = null; sauver(); dire('Ordre modifié, retenez un planning'); },
    lancer: v => {
      const c = S.cands[v], x = document.getElementById('h' + v), t = minuteDe(S), m = x && x.value ? mn(x.value) : Math.floor(t * 60) / 60;
      if (m > t + 1) { S.plans[v] = P.modifier(S.plans[v], 0, { debut: m }); noter(S, `${c.nom} : départ prévu à ${hm(m)}`); sauver(); return dire(`Départ de ${c.nom} prévu à ${hm(m)}`); }
      // Les autres candidats déjà lancés gardent leurs horaires : si la commission est prise, l'entretien de celui-ci attend.
      garder(); const autres = S.plans.filter((p, i) => i !== +v && S.cands[i].lance === true);
      S.plans[v] = P.derouler(S.phases, c, m, { ...(S.org || {}), attente: 1e4 }, autres) || P.modifier(S.plans[v], 0, { debut: m });
      c.lance = true; S.vue = 'auto';
      const att = S.plans[v].map((p, i) => i && S.phases[i].jury ? p.s - S.plans[v][i - 1].e - Math.min(S.phases[i - 1].marge || 0, S.org?.marge ?? Infinity) : 0), k = att.findIndex(x => x > 0);
      noter(S, `${c.nom} : démarré à ${hm(m)}${k > 0 ? `, ${S.phases[k].nom.toLowerCase()} à ${hm(S.plans[v][k].s)} (commission occupée)` : ''}`); sauver();
      dire(k > 0 ? `${c.nom} démarré. La commission est prise : ${S.phases[k].nom.toLowerCase()} à ${hm(S.plans[v][k].s)}` : `${c.nom} démarré à ${hm(m)}`);
    },
    suivant: (v, b) => {
      const i = +b.dataset.n, k = v + '-' + (i - 1); // évite de couper un temps par un appui involontaire
      if (S.plans[v][i - 1].e - minuteDe(S) > 1 && arme !== k) { arme = k; setTimeout(() => { if (arme === k) arme = null; }, 5000); return battre(); }
      arme = null; garder(); const t = Math.floor(minuteDe(S) * 60) / 60, p = S.plans[v]; if (p[i - 1].e > t) p[i - 1].e = t; S.plans[v] = P.modifier(p, i, { debut: t }); noter(S, `${S.cands[v].nom} : ${S.phases[i].nom} commencé à ${hm(t)}`); sauver(); },
    finir: v => { garder(); const p = S.plans[v]; p.at(-1).e = Math.max(p.at(-1).s + 1 / 60, minuteDe(S)); noter(S, `${S.cands[v].nom} : terminé à ${hm(p.at(-1).e)}`); sauver(); },
    conseil: () => { const r = conseiller(S, minuteDe(S)); if (!r) return; garder(); r.forEach(x => S.plans[x.i] = x.plan); noter(S, 'Départs réajustés : ' + r.map(x => `${S.cands[x.i].nom} à ${hm(x.plan[0].s)}`).join(', ')); sauver(); },
    resoudre: () => { garder(); S.plans = P.resoudre(S.phases, S.plans); noter(S, 'Entretiens en conflit repoussés'); sauver(); },
    imprimer: () => { if (Store.local) dire('Impression disponible dans la version hébergée.'); else print(); },
    csv: () => copier([['Candidat', ...S.phases.flatMap(p => [p.nom + ' début', p.nom + ' fin'])], ...S.plans.map((pl, c) => [S.cands[c].nom, ...pl.flatMap(p => [hm(p.s), hm(p.e)])])].map(l => l.join('\t')).join('\n'), 'Planning copié'),
    ajouter: (v, b) => { const l = b.dataset.l; S[l].push(l === 'cands' ? { nom: 'Candidat ' + (S.cands.length + 1), maj: '' } : l === 'phases' ? { nom: 'Nouveau temps', min: 20, marge: 0, jury: false, poste: false, oui: [], non: [] } : l === 'epreuves' ? { nom: 'Épreuve ' + (S.epreuves.length + 1), debut: 840, min: 120, tt: true } : { img: '', t: 'Nouvelle consigne', d: '' }); if (l === 'phases') S.plans = null;
      if (l === 'cands' && S.plans) { // le nouvel arrivant prend le premier créneau libre, sans toucher aux autres
        const c = S.cands.at(-1), o = { postes: S.postes, pause: S.pause, ...(S.org || {}), fixes: S.plans, debut: Math.max(S.debut, S.date === M.jour() ? Math.floor(minuteDe(S)) + 1 : 0) }, q = P.planifier(S.phases, [c], o);
        c.lance = false; if (q) { S.plans.push(q[0]); S.empreinte = empreinte(S); dire(`${c.nom} placé à ${hm(q[0][0].s)}`); } else S.plans = null;
      } sauver(); },
    retirer: (v, b) => { const l = b.dataset.l; if (l === 'phases' && S.phases.length < 2) return dire('Gardez au moins un temps.'); if (l === 'cands' && S.cands.length < 2) return dire('Gardez au moins un candidat.'); S[l].splice(+v, 1); if (l === 'phases') S.plans = null; if (l === 'cands' && S.plans) { const ok = S.empreinte; S.plans.splice(+v, 1); if (ok) S.empreinte = empreinte(S); } sauver(); },
    monter: v => { const a = S.consignes; [a[v - 1], a[v]] = [a[v], a[v - 1]]; sauver(); },
    vue: v => { S.vue = v; sauver(); },
    cons: v => { const n = S.consignes.length; S.consigne = (consigneActive(S) + +v + n) % n; S.auto = 0; sauver(); },
    defiler: () => { S.auto = 15; sauver(); },
    top: v => { const e = S.epreuves[v]; e.debut = Math.floor(minuteDe(S) * 60) / 60; S.vue = 'auto'; noter(S, `${e.nom} : début à ${hm(e.debut)}, fin à ${hm(e.debut + e.min)}`); sauver(); },
    plus: (v, b) => { const e = S.epreuves[v], n = +b.dataset.n; if (e.min + n < 1) return; if (n < 0 && e.debut + e.min + n <= minuteDe(S)) return dire('Il reste moins que ça.'); e.min += n; noter(S, `${e.nom} : ${n > 0 ? n + ' min ajoutées' : -n + ' min retirées'}, fin à ${hm(e.debut + e.min)}`); sauver(); },
    retard: (v, b) => {
      const n = +b.dataset.n, t = minuteDe(S), e = P.etat(S.phases, S.plans[v], t);
      if (n < 0 && e.st === 'temps' && e.fin + n <= t) return dire('Il reste moins que ça : passez au temps suivant.');
      garder(); S.plans[v] = P.retarder(S.plans[v], t, n); noter(S, `${S.cands[v].nom} : ${n > 0 ? n + ' min ajoutée' + (n > 1 ? 's' : '') : -n + ' min retirée' + (n < -1 ? 's' : '')}`); sauver();
    },
    // Pause d'un candidat (malaise, panne de poste) : son temps est figé, rendu à la reprise.
    pause: v => {
      const c = S.cands[v], t = minuteDe(S);
      if (c.pause == null) { c.pause = t; noter(S, `${c.nom} : pause à ${hm(t)}`); dire(`${c.nom} en pause`); }
      else { garder(); S.plans[v] = P.retarder(S.plans[v], c.pause, Math.max(0, t - c.pause)); noter(S, `${c.nom} : reprise à ${hm(t)}, ${dureeTxt(t - c.pause)} rendues`); delete c.pause; }
      sauver();
    },
    // Suspension d'un écrit (alarme, incident collectif) : la durée perdue est ajoutée à la reprise.
    epause: v => {
      const e = S.epreuves[v], t = minuteDe(S);
      if (e.pause == null) { e.pause = t; noter(S, `${e.nom} : suspendue à ${hm(t)}`); }
      else { const d = Math.max(0, Math.round((t - e.pause) * 60) / 60); e.min += d; noter(S, `${e.nom} : reprise à ${hm(t)}, ${dureeTxt(d)} rendues, fin à ${hm(e.debut + e.min)}`); delete e.pause; }
      sauver();
    },
    entrer: () => Store.entrer(),
    matiere: () => { S.copie = { ...S.copie, 'Matière': '' }; sauver(); },
    annuler: () => { const a = S.annuler; if (Array.isArray(a)) S.plans = a; else { S.plans = a.plans; S.cands = a.cands; S.empreinte = empreinte(S); } S.annuler = null; noter(S, 'Dernière action annulée'); sauver(); },
    msg: v => { S.message = v; if (v) noter(S, 'Message affiché : ' + v); sauver(); },
    journal: () => copier(S.titre + '\n' + S.journal.map(j => new Date(j.t).toLocaleString('fr-FR') + '\t' + j.m).join('\n'), 'Journal copié')
  };
  app.addEventListener('click', e => { const b = e.target.closest('button[data-a]'); if (b && ACTIONS[b.dataset.a]) { e.preventDefault(); Promise.resolve(ACTIONS[b.dataset.a](b.dataset.v, b)).catch(x => dire(x.message)); } });
  app.addEventListener('submit', async e => {
    e.preventDefault(); const f = e.target, a = f.dataset.a;
    if (a === 'message') ACTIONS.msg(f.m.value.trim());
    if (a === 'noter' && f.m.value.trim()) { noter(S, f.m.value.trim()); sauver(); }
  });
  app.addEventListener('input', e => { if (e.target.dataset.a === 'simu') { simu = +e.target.value - (minuteDe(S) - simu); avant = {}; S.cands?.forEach(c => { if (c.lance === false) c.lance = 'essai'; }); battre(); } });
  app.addEventListener('change', e => {
    const x = e.target, a = x.dataset.a;
    if (a === 'cand') { location.hash = `ecran-${S.id}${x.value === '' ? '' : '-c' + (+x.value + 1)}`; return; }
    if (a === 'interdit') { S.interdits = Object.keys(M.INTERDITS).filter(k => k === x.dataset.v ? x.checked : S.interdits.includes(k)); sauver(); return; }
    if (x.dataset.e) {
      const c = +x.dataset.c, i = +x.dataset.i, deb = x.dataset.e === 'debut', v = deb ? mn(x.value) : Math.round(+x.value), pl = S.plans[c];
      if (!x.value || (!deb && v < 1)) return dessiner();
      if (deb && i && v < Math.floor(pl[i - 1].e)) { dire(`Le temps précédent finit à ${hm(pl[i - 1].e)}. Raccourcissez-le d’abord.`); return dessiner(); }
      garder(); S.plans[c] = P.modifier(pl, i, deb ? { debut: v } : { duree: v });
      noter(S, `${S.cands[c].nom}, ${S.phases[i].nom} : ${deb ? 'début à ' + hm(v) : v + ' min'}`); setTimeout(sauver, 0); return;
    }
    if (!x.dataset.k) return;
    const t = x.dataset.t; let v = t === 'bool' ? x.checked : t === 'heure' ? mn(x.value) : t === 'number' ? Math.min(+x.max || 1e4, Math.max(+x.min || 0, Math.round(+x.value) || 0)) : t === 'lignes' ? x.value.split('\n').map(l => l.trim()).filter(Boolean) : x.value;
    if (t === 'date' && !v) return dessiner();
    if (x.dataset.k === 'pause') v = v ? { s: 750, e: 810 } : null;
    const c = x.dataset.k.split('.'); let o = S; for (const q of c.slice(0, -1)) o = o[q]; o[c.at(-1)] = v;
    if (c[0] === 'cands' && c[2] === 'maj' && S.plans) { // recalcule les temps qui ne sont pas finis
      const n = +c[1], now = minuteDe(S), avantK = S.cands[n].lance === false;
      S.phases.forEach((p, i) => { if (avantK || S.plans[n][i].e > now) S.plans[n] = P.modifier(S.plans[n], i, { duree: P.duree(p, S.cands[n]) }); });
      S.empreinte = empreinte(S); noter(S, `${S.cands[n].nom} : tiers temps ${{ '': 'retiré', prep: 'écrit et pratique', oral: 'oral', tout: 'écrit et oral' }[v]}`);
    }
    setTimeout(sauver, 0); // laisse le champ suivant prendre le focus
  });
  document.addEventListener('keydown', e => {
    if (route.vue !== 'ecran' || !S || /INPUT|SELECT/.test(e.target.tagName)) return;
    if (e.key === 'f') ACTIONS.plein(); if (e.key === '+') ACTIONS.zoom(.05); if (e.key === '-') ACTIONS.zoom(-.05); if (e.key === 'n') ACTIONS.nuit();
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && document.fullscreenElement) navigator.wakeLock?.request('screen').catch(() => { }); });
  let repos; addEventListener('pointermove', () => { document.body.classList.remove('repos'); clearTimeout(repos); repos = setTimeout(() => document.body.classList.toggle('repos', !!document.fullscreenElement), 3000); });
  Store.surChangement(s => { if (Store.local) { if (!s && S) Store.lire(S.id).then(x => { if (x) { S = x; dessiner(); } }); return; } if (S && s && s.id === S.id && s.rev > S.rev) { const saisie = /INPUT|TEXTAREA/.test(document.activeElement?.tagName) && route.vue !== 'ecran'; S = s; if (!saisie) dessiner(); } });
  addEventListener('hashchange', naviguer);
  app.addEventListener('toggle', e => { if (e.target.id === 'v-details') detailsOuvert = e.target.open; }, true);
  if (window.HB) HB.topbar('epreuve').catch(() => { });
  setInterval(battre, 250);

  // Démonstration : deux épreuves déjà en cours à l'ouverture.
  (async () => {
    if (Store.local && !(await Store.lire('demotroiscan'))) {
      const n = new Date(), m = n.getHours() * 60 + n.getMinutes(), poser = async (s, noms, lances) => {
        s.cands = noms.map(([nom, maj]) => ({ nom, maj })); const q = P.proposer(s.phases, s.cands, options(s))[0];
        s.plans = q.plans; s.org = org(q); s.choix = cleQ(q); s.cands.forEach((c, i) => c.lance = i < lances); s.empreinte = empreinte(s); await Store.ecrire(s);
      };
      const lieu = { salle: 'B204', centre: 'Lycée de démonstration' };
      await poser(Object.assign(M.e6('SISR'), lieu, { id: 'demotroiscan', titre: 'E6 SISR, proposition pour 3 candidats' }), [['Amina', ''], ['Lucas', ''], ['Chloé', '']], 0);
      await poser(Object.assign(M.e6('SISR'), lieu, { id: 'demotierstem', titre: 'E6 SISR, dont un tiers temps' }), [['Amina', ''], ['Lucas', ''], ['Chloé', 'tout']], 0);
      const d = Math.round((m - 55) / 5) * 5;
      await poser(Object.assign(M.e6('SISR'), lieu, { id: 'demoencourse', titre: 'E6 SISR, en cours', debut: d, limite: Math.min(1439, d + 240) }), [['Amina', ''], ['Lucas', ''], ['Chloé', '']], 2);
    }
    naviguer();
  })();
})();
