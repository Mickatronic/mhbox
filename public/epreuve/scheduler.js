/* Calcul des créneaux de passage. Aucune dépendance : utilisé par le navigateur et par les tests.
   Les heures sont en minutes depuis minuit. */
(function (root, f) { typeof module === 'object' && module.exports ? module.exports = f() : root.Planif = f(); })(this, function () {
  const PAS = 5;

  // maj, selon la notification d'aménagement : '' (aucune), 'prep' (écrit et pratique, hors commission), 'oral' (entretiens), 'tout'
  function duree(phase, cand) {
    const m = cand.maj === 'tout' || (cand.maj === 'prep' && !phase.jury) || (cand.maj === 'oral' && phase.jury);
    return Math.ceil(phase.min * (m ? 4 / 3 : 1) - 1e-9);
  }

  /* Déroule les temps d'un candidat. o.marge plafonne la marge technique.
     Avec o.attente et des plannings déjà posés, un entretien peut patienter
     jusqu'à ce que la commission se libère ; null si l'attente dépasse la limite. */
  function derouler(phases, cand, debut, o = {}, poses = []) {
    let t = debut; const plan = [];
    for (const p of phases) {
      const d = duree(p, cand);
      if (p.jury && o.attente && plan.length) {
        const b = o.battement || 0, pris = poses.flatMap(q => q.filter((x, i) => phases[i].jury)).sort((x, y) => x.s - y.s);
        let s = t;
        for (const x of pris) if (croise({ s, e: s + d }, x, b)) s = x.e + b;
        if (s - t > o.attente) return null;
        t = s;
      }
      plan.push({ s: t, e: t + d });
      t += d + Math.min(p.marge || 0, o.marge ?? Infinity);
    }
    return plan;
  }

  // Le poste est immobilisé du premier au dernier temps qui l'utilise.
  function occupationPoste(phases, plan) {
    const k = phases.map((p, i) => p.poste ? i : -1).filter(i => i >= 0);
    return k.length ? { s: plan[k[0]].s, e: plan[k[k.length - 1]].e } : null;
  }

  const croise = (a, b, ecart = 0) => a.s < b.e + ecart && b.s < a.e + ecart;

  function pic(intervalles) {
    let max = 0;
    for (const a of intervalles) max = Math.max(max, intervalles.filter(b => b.s <= a.s && a.s < b.e).length);
    return max;
  }

  function compatible(phases, plan, poses, o) {
    if (o.pause && plan.some(x => croise(x, o.pause))) return false;
    for (const autre of poses)
      for (let i = 0; i < phases.length; i++) if (phases[i].jury)
        for (let j = 0; j < phases.length; j++) if (phases[j].jury && croise(plan[i], autre[j], o.battement || 0)) return false;
    const occ = [...poses, plan].map(p => occupationPoste(phases, p)).filter(Boolean);
    return pic(occ) <= (o.postes || Infinity);
  }

  /* Cherche, par vagues de 3 candidats, les départs qui terminent le plus tôt
     sans jamais placer deux entretiens en même temps devant la commission. */
  function planifier(phases, cands, o) {
    const fixes = o.fixes || [], poses = [], pas = o.pas || PAS, limite = o.debut + 16 * 60;
    for (let v = 0; v < cands.length; v += 3) {
      const vague = cands.slice(v, v + 3);
      let best = null, bestFin = Infinity, bestSomme = Infinity;
      const chercher = (i, min, pris, somme) => {
        if (i === vague.length) {
          const fin = Math.max(...pris.map(p => p[p.length - 1].e));
          if (fin < bestFin || (fin === bestFin && somme < bestSomme)) { best = pris.slice(); bestFin = fin; bestSomme = somme; }
          return;
        }
        for (let d = min; d < limite; d += pas) {
          const deja = [...fixes, ...poses, ...pris], plan = derouler(phases, vague[i], d, o, deja);
          if (!plan) continue;
          if (plan[plan.length - 1].e > bestFin) break;
          if (compatible(phases, plan, deja, o)) chercher(i + 1, d, [...pris, plan], somme + d);
        }
      };
      const prec = poses[poses.length - 1];
      chercher(0, prec ? prec[0].s : o.debut, [], 0);
      if (!best) return null;
      poses.push(...best);
    }
    return poses;
  }

  function conflits(phases, plans, o = {}) {
    const r = [];
    for (let a = 0; a < plans.length; a++) for (let b = a + 1; b < plans.length; b++)
      for (let i = 0; i < phases.length; i++) if (phases[i].jury)
        for (let j = 0; j < phases.length; j++) if (phases[j].jury && croise(plans[a][i], plans[b][j]))
          r.push({ type: 'jury', a, i, b, j, s: Math.max(plans[a][i].s, plans[b][j].s) });
    const n = postesUtiles(phases, plans);
    if (o.postes && n > o.postes) r.push({ type: 'poste', n });
    if (o.pause) plans.forEach((p, a) => p.some(x => croise(x, o.pause)) && r.push({ type: 'pause', a }));
    return r;
  }

  const postesUtiles = (phases, plans) => pic(plans.map(p => occupationPoste(phases, p)).filter(Boolean));

  // Ajoute n minutes au temps en cours et repousse la suite du même candidat.
  function retarder(plan, t, n) {
    return plan.map(x => x.e <= t ? { ...x } : x.s <= t ? { s: x.s, e: x.e + n } : { s: x.s + n, e: x.e + n });
  }

  // Change le début ou la durée d'un temps ; la suite du candidat glisse d'autant.
  function modifier(plan, i, { debut, duree }) {
    const p = plan.map(x => ({ ...x }));
    const ds = debut == null ? 0 : debut - p[i].s, de = ds + (duree == null ? 0 : duree - (p[i].e - p[i].s));
    p[i].s += ds; p[i].e += de;
    for (let k = i + 1; k < p.length; k++) { p[k].s += de; p[k].e += de; }
    return p;
  }

  /* Trois rythmes conformes puis, si aucun ne finit avant l'heure limite, le plus petit écart qui tient :
     d'abord faire patienter avant un entretien, ensuite rogner la marge technique. Jamais la durée d'un temps. */
  function proposer(phases, cands, o) {
    const essai = x => { const plans = planifier(phases, cands, { ...o, ...x }); return plans && { ...x, plans, fin: Math.max(...plans.map(p => p[p.length - 1].e)) }; };
    const l = [0, 5, 10].map(battement => essai({ battement })).filter(Boolean);
    const tient = q => !o.limite || q.fin <= o.limite;
    if (o.deroge && !l.some(tient)) {
      const marge = Math.max(0, ...phases.map(p => p.marge || 0)); let mieux = null;
      boucle: for (const m of [marge, 5, 0].filter((m, i) => !i || m < marge)) for (const attente of [5, 10, 15]) {
        const q = essai({ battement: 0, attente, marge: m });
        if (q && (!mieux || q.fin < mieux.fin)) mieux = q;
        if (q && tient(q)) break boucle;
      }
      if (mieux && (!l.length || mieux.fin < l[0].fin)) l.push({ ...mieux, ecart: true });
    }
    const bons = l.filter(tient);
    const c = bons.length ? bons[0] : l.reduce((a, b) => !a || b.fin < a.fin ? b : a, null);
    return l.map(q => ({ ...q, tient: tient(q), conseil: q === c }));
  }

  // L'ordre de passage change l'heure de fin dès qu'un candidat a un tiers temps : renvoie un meilleur ordre, ou null.
  function meilleurOrdre(phases, cands, o) {
    if (cands.length < 2 || cands.length > 3 || !cands.some(c => c.maj)) return null;
    const fin = l => { const q = proposer(phases, l, o).find(x => x.conseil); return q ? q.fin + (q.ecart ? 60 : 0) : Infinity; };
    const n = cands.map((c, i) => i), ordres = cands.length === 2 ? [[1, 0]] : [[0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
    let m = null, f = fin(cands);
    for (const x of ordres) { const g = fin(x.map(i => cands[i])); if (g <= f - 5) { f = g; m = x; } }
    return m;
  }

  // Repousse les entretiens en conflit : le premier commencé garde sa place, l'autre candidat attend.
  function resoudre(phases, plans, battement = 0) {
    const p = plans.map(l => l.map(x => ({ ...x })));
    for (let tour = 0; tour < 500; tour++) {
      const c = conflits(phases, p).filter(x => x.type === 'jury').sort((x, y) => x.s - y.s)[0];
      if (!c) return p;
      const bApres = p[c.b][c.j].s >= p[c.a][c.i].s;
      const [q, k, z, m] = bApres ? [c.b, c.j, c.a, c.i] : [c.a, c.i, c.b, c.j];
      const delta = p[z][m].e + battement - p[q][k].s;
      for (let i = k; i < phases.length; i++) { p[q][i].s += delta; p[q][i].e += delta; }
    }
    return p;
  }

  // Où en est un candidat à l'instant t ?
  function etat(phases, plan, t) {
    if (t < plan[0].s) return { st: 'avant', i: -1, fin: plan[0].s };
    for (let i = 0; i < plan.length; i++) {
      if (t < plan[i].e) return { st: 'temps', i, debut: plan[i].s, fin: plan[i].e };
      if (i + 1 < plan.length && t < plan[i + 1].s) return { st: phases[i].marge ? 'marge' : 'attente', i, fin: plan[i + 1].s };
    }
    return { st: 'fini', i: plan.length, fin: plan[plan.length - 1].e };
  }

  return { duree, derouler, planifier, proposer, meilleurOrdre, modifier, conflits, postesUtiles, retarder, resoudre, etat };
});
