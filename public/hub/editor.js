/* Éditeur de questions partagé (quiz des profs : 8 types ; questionnaires de l'arcade : 6 types notés).
   HB.questionEditor(container, questions, { types, maxTime }) → { get(), count() }
   Format d'une question = format du moteur partagé + "time" (secondes). */
(function () {
  const { esc, $, $$ } = window.HB;

  const DEFAULTS = {
    qcm: () => ({ type: 'qcm', q: '', choices: ['', '', '', ''], correct: [0], time: 20 }),
    vrai_faux: () => ({ type: 'vrai_faux', q: '', correct: true, time: 15 }),
    texte_libre: () => ({ type: 'texte_libre', q: '', answers: [''], time: 25 }),
    curseur: () => ({ type: 'curseur', q: '', min: 0, max: 100, step: 1, correct: 50, tolerance: 0, unit: '', time: 20 }),
    puzzle: () => ({ type: 'puzzle', q: '', items: ['', '', ''], time: 30 }),
    association: () => ({ type: 'association', q: '', pairs: [{ left: '', right: '' }, { left: '', right: '' }, { left: '', right: '' }], time: 30 }),
    nuage_mots: () => ({ type: 'nuage_mots', q: '', time: 30 }),
    question_ouverte: () => ({ type: 'question_ouverte', q: '', time: 60 }),
  };
  const TIMES = [5, 10, 15, 20, 25, 30, 45, 60, 90, 120];

  function normalizeIn(q) {
    const base = DEFAULTS[q.type] ? DEFAULTS[q.type]() : DEFAULTS.qcm();
    const out = { ...base, ...JSON.parse(JSON.stringify(q)) };
    if (out.type === 'qcm' && !Array.isArray(out.correct)) out.correct = [Number(out.correct) || 0];
    return out;
  }

  window.HB.questionEditor = (root, initial, { types = Object.keys(DEFAULTS), maxTime = 120 } = {}) => {
    const qs = (initial || []).map(normalizeIn);
    const times = TIMES.filter((t) => t <= maxTime);

    function body(q, qi) {
      const at = (f, extra = '') => `data-qi="${qi}" data-f="${f}" ${extra}`;
      if (q.type === 'qcm') {
        return `<div class="hb-stack" style="--gap:8px">
          <span class="hb-hint">Coche la ou les bonnes réponses (2 à 6 choix).</span>
          ${q.choices.map((c, ci) => `<div class="hb-row" style="--gap:8px;flex-wrap:nowrap">
            <span class="hb-avatar hb-avatar--sm" style="--av:${window.HB.TILE_COLORS[ci]};color:#fff">${window.HB.shape(ci)}</span>
            <label class="hb-check" title="Bonne réponse"><input type="checkbox" ${at('correct', `data-ci="${ci}"`)} ${q.correct.includes(ci) ? 'checked' : ''}></label>
            <input class="hb-input" placeholder="Réponse ${ci + 1}" value="${esc(c)}" ${at('choice', `data-ci="${ci}"`)} maxlength="120">
            <button class="hb-btn hb-btn--ghost hb-btn--sm" data-act="del-choice" data-qi="${qi}" data-ci="${ci}" aria-label="Retirer" ${q.choices.length <= 2 ? 'disabled' : ''}>✕</button>
          </div>`).join('')}
          ${q.choices.length < 6 ? `<div><button class="hb-btn hb-btn--quiet hb-btn--sm" data-act="add-choice" data-qi="${qi}">+ Réponse</button></div>` : ''}</div>`;
      }
      if (q.type === 'vrai_faux') {
        return `<div class="hb-row"><span class="hb-label">L'affirmation est :</span>
          <div class="hb-seg">${[true, false].map((v) => `<button type="button" data-act="vf" data-qi="${qi}" data-v="${v}" aria-pressed="${q.correct === v}">${v ? '✔ Vraie' : '✗ Fausse'}</button>`).join('')}</div></div>`;
      }
      if (q.type === 'texte_libre') {
        return `<div class="hb-stack" style="--gap:8px"><span class="hb-hint">Réponses acceptées : majuscules, accents et espaces ne comptent pas.</span>
          ${q.answers.map((a, ai) => `<div class="hb-row" style="--gap:8px;flex-wrap:nowrap"><input class="hb-input" placeholder="Réponse acceptée" value="${esc(a)}" ${at('answer', `data-ai="${ai}"`)} maxlength="80">
            <button class="hb-btn hb-btn--ghost hb-btn--sm" data-act="del-answer" data-qi="${qi}" data-ai="${ai}" ${q.answers.length <= 1 ? 'disabled' : ''}>✕</button></div>`).join('')}
          <div><button class="hb-btn hb-btn--quiet hb-btn--sm" data-act="add-answer" data-qi="${qi}">+ Autre formulation</button></div></div>`;
      }
      if (q.type === 'curseur') {
        const f = (k, label, extra = '') => `<label class="hb-field" style="flex:1;min-width:100px"><span class="hb-label">${label}</span><input class="hb-input" type="${k === 'unit' ? 'text' : 'number'}" value="${esc(q[k])}" ${at(k)} ${extra}></label>`;
        return `<div class="hb-stack" style="--gap:10px"><div class="hb-row">${f('min', 'Minimum')}${f('max', 'Maximum')}${f('step', 'Pas', 'min="0" step="any"')}${f('unit', 'Unité', 'maxlength="12" placeholder="km, %, €…"')}</div>
          <div class="hb-row">${f('correct', 'Bonne valeur')}${f('tolerance', 'Tolérance ±', 'min="0" step="any"')}</div>
          <span class="hb-hint">Dans la tolérance : tous les points. Un peu au-delà : une partie des points.</span></div>`;
      }
      if (q.type === 'puzzle') {
        return `<div class="hb-stack" style="--gap:8px"><span class="hb-hint">Écris les éléments dans le bon ordre : ils seront mélangés pour les joueurs (2 à 8).</span>
          ${q.items.map((it, ii) => `<div class="hb-row" style="--gap:8px;flex-wrap:nowrap"><span class="hb-order__rank">${ii + 1}</span>
            <input class="hb-input" placeholder="Élément ${ii + 1}" value="${esc(it)}" ${at('item', `data-ii="${ii}"`)} maxlength="100">
            <button class="hb-btn hb-btn--ghost hb-btn--sm" data-act="item-up" data-qi="${qi}" data-ii="${ii}" ${ii === 0 ? 'disabled' : ''} aria-label="Monter">▲</button>
            <button class="hb-btn hb-btn--ghost hb-btn--sm" data-act="item-down" data-qi="${qi}" data-ii="${ii}" ${ii === q.items.length - 1 ? 'disabled' : ''} aria-label="Descendre">▼</button>
            <button class="hb-btn hb-btn--ghost hb-btn--sm" data-act="del-item" data-qi="${qi}" data-ii="${ii}" ${q.items.length <= 2 ? 'disabled' : ''}>✕</button></div>`).join('')}
          ${q.items.length < 8 ? `<div><button class="hb-btn hb-btn--quiet hb-btn--sm" data-act="add-item" data-qi="${qi}">+ Élément</button></div>` : ''}</div>`;
      }
      if (q.type === 'association') {
        return `<div class="hb-stack" style="--gap:8px"><span class="hb-hint">Paires à associer (2 à 8) : la colonne de droite sera mélangée.</span>
          ${q.pairs.map((p, pi) => `<div class="hb-row" style="--gap:8px;flex-wrap:nowrap">
            <input class="hb-input" placeholder="Élément" value="${esc(p.left)}" ${at('left', `data-pi="${pi}"`)} maxlength="80"><span class="hb-muted">→</span>
            <input class="hb-input" placeholder="Correspondance" value="${esc(p.right)}" ${at('right', `data-pi="${pi}"`)} maxlength="80">
            <button class="hb-btn hb-btn--ghost hb-btn--sm" data-act="del-pair" data-qi="${qi}" data-pi="${pi}" ${q.pairs.length <= 2 ? 'disabled' : ''}>✕</button></div>`).join('')}
          ${q.pairs.length < 8 ? `<div><button class="hb-btn hb-btn--quiet hb-btn--sm" data-act="add-pair" data-qi="${qi}">+ Paire</button></div>` : ''}</div>`;
      }
      return `<p class="hb-hint">${q.type === 'nuage_mots'
        ? 'Chacun tape un mot ou une expression courte : les réponses s\'affichent en nuage sur l\'écran de projection. Non noté.'
        : 'Chacun rédige une réponse longue, affichée sur l\'écran de projection pour la discussion. Non noté.'}</p>`;
    }

    function render() {
      root.innerHTML = `<div class="hb-stack" data-list>
        ${qs.length ? '' : '<div class="hb-empty"><div class="hb-empty__icon">✍️</div>Pas encore de question : choisis un type ci-dessous.</div>'}
        ${qs.map((q, qi) => `<article class="hb-card hb-card--flat" style="--pad:18px">
          <div class="hb-row hb-row--between" style="margin-bottom:12px">
            <div class="hb-row" style="--gap:8px"><span class="hb-chip hb-chip--ink">${qi + 1}</span><span class="hb-chip hb-chip--brand">${window.HB.TYPE_ICONS[q.type]} ${window.HB.TYPE_LABELS[q.type]}</span>
              <label class="hb-row hb-small hb-muted" style="--gap:6px">⏱ <select class="hb-select" style="min-height:34px;width:auto;padding:4px 8px" data-qi="${qi}" data-f="time">
                ${times.map((t) => `<option value="${t}" ${Number(q.time) === t ? 'selected' : ''}>${t} s</option>`).join('')}</select></label></div>
            <div class="hb-row" style="--gap:2px">
              <button class="hb-btn hb-btn--ghost hb-btn--sm" data-act="up" data-qi="${qi}" ${qi === 0 ? 'disabled' : ''} title="Monter">▲</button>
              <button class="hb-btn hb-btn--ghost hb-btn--sm" data-act="down" data-qi="${qi}" ${qi === qs.length - 1 ? 'disabled' : ''} title="Descendre">▼</button>
              <button class="hb-btn hb-btn--ghost hb-btn--sm" data-act="dup" data-qi="${qi}" title="Dupliquer">⧉</button>
              <button class="hb-btn hb-btn--ghost hb-btn--sm" data-act="del" data-qi="${qi}" title="Supprimer">🗑</button>
            </div></div>
          <textarea class="hb-textarea" rows="2" style="min-height:60px;font-weight:700;font-size:1.05rem" placeholder="Intitulé de la question" data-qi="${qi}" data-f="q" maxlength="300">${esc(q.q)}</textarea>
          <div style="margin-top:12px">${body(q, qi)}</div></article>`).join('')}
        <div class="hb-card hb-card--sunken" style="--pad:14px"><div class="hb-row" style="--gap:8px"><span class="hb-label">Ajouter :</span>
          ${types.map((t) => `<button class="hb-btn hb-btn--quiet hb-btn--sm" data-act="add" data-type="${t}">${window.HB.TYPE_ICONS[t]} ${window.HB.TYPE_LABELS[t]}</button>`).join('')}</div></div></div>`;
    }

    root.addEventListener('input', (e) => {
      const el = e.target;
      if (!el.dataset || el.dataset.qi === undefined || !el.dataset.f) return;
      const q = qs[Number(el.dataset.qi)];
      const f = el.dataset.f;
      if (f === 'q') q.q = el.value;
      else if (f === 'time') q.time = Number(el.value);
      else if (f === 'choice') q.choices[Number(el.dataset.ci)] = el.value;
      else if (f === 'correct') {
        const ci = Number(el.dataset.ci);
        q.correct = el.checked ? [...new Set([...q.correct, ci])].sort((a, b) => a - b) : q.correct.filter((i) => i !== ci);
      } else if (f === 'answer') q.answers[Number(el.dataset.ai)] = el.value;
      else if (f === 'item') q.items[Number(el.dataset.ii)] = el.value;
      else if (f === 'left') q.pairs[Number(el.dataset.pi)].left = el.value;
      else if (f === 'right') q.pairs[Number(el.dataset.pi)].right = el.value;
      else if (['min', 'max', 'step', 'correct', 'tolerance'].includes(f)) q[f] = el.value === '' ? '' : Number(el.value);
      else if (f === 'unit') q.unit = el.value;
    });
    root.addEventListener('change', (e) => {
      if (e.target.dataset && e.target.dataset.f === 'time') qs[Number(e.target.dataset.qi)].time = Number(e.target.value);
    });

    root.addEventListener('click', (e) => {
      const b = e.target.closest('[data-act]');
      if (!b || !root.contains(b)) return;
      e.preventDefault();
      const act = b.dataset.act;
      const qi = Number(b.dataset.qi);
      const q = qs[qi];
      const swap = (arr, i, j) => { [arr[i], arr[j]] = [arr[j], arr[i]]; };
      if (act === 'add') {
        qs.push(DEFAULTS[b.dataset.type]());
        render();
        const cards = $$('article', root);
        const last = cards[cards.length - 1];
        last.scrollIntoView({ behavior: 'smooth', block: 'center' });
        $('textarea', last).focus({ preventScroll: true });
        return;
      }
      if (act === 'up') swap(qs, qi, qi - 1);
      else if (act === 'down') swap(qs, qi, qi + 1);
      else if (act === 'dup') qs.splice(qi + 1, 0, JSON.parse(JSON.stringify(q)));
      else if (act === 'del') qs.splice(qi, 1);
      else if (act === 'add-choice') q.choices.push('');
      else if (act === 'del-choice') {
        const ci = Number(b.dataset.ci);
        q.choices.splice(ci, 1);
        q.correct = q.correct.filter((i) => i !== ci).map((i) => (i > ci ? i - 1 : i));
      } else if (act === 'vf') q.correct = b.dataset.v === 'true';
      else if (act === 'add-answer') q.answers.push('');
      else if (act === 'del-answer') q.answers.splice(Number(b.dataset.ai), 1);
      else if (act === 'add-item') q.items.push('');
      else if (act === 'del-item') q.items.splice(Number(b.dataset.ii), 1);
      else if (act === 'item-up') swap(q.items, Number(b.dataset.ii), Number(b.dataset.ii) - 1);
      else if (act === 'item-down') swap(q.items, Number(b.dataset.ii), Number(b.dataset.ii) + 1);
      else if (act === 'add-pair') q.pairs.push({ left: '', right: '' });
      else if (act === 'del-pair') q.pairs.splice(Number(b.dataset.pi), 1);
      else return;
      render();
    });

    render();

    // Questions prêtes à envoyer : choix et réponses vides retirés (le serveur valide le reste).
    function get() {
      return qs.map((q) => {
        const c = JSON.parse(JSON.stringify(q));
        if (c.type === 'qcm') {
          const keep = c.choices.map((t, i) => ({ t: String(t).trim(), ok: c.correct.includes(i) })).filter((x) => x.t);
          c.choices = keep.map((x) => x.t);
          c.correct = keep.map((x, i) => (x.ok ? i : -1)).filter((i) => i >= 0);
        }
        if (c.type === 'texte_libre') c.answers = c.answers.map((a) => String(a).trim()).filter(Boolean);
        if (c.type === 'puzzle') c.items = c.items.map((a) => String(a).trim()).filter(Boolean);
        if (c.type === 'association') c.pairs = c.pairs.filter((p) => String(p.left).trim() || String(p.right).trim());
        return c;
      });
    }
    return { get, count: () => qs.length };
  };
})();
