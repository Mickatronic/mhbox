// Bruitages discrets de l'écran hôte / TV, synthétisés à la volée (aucun fichier audio).
// Sons courts et feutrés : sinus et triangles filtrés, attaque douce, volume bas.
// Le bouton 🔊/🔇 (classe tv-keep : reste visible sur la TV) coupe tout ; choix mémorisé.
(function () {
  const KEY = 'hvSound';
  let actx = null, master = null;
  const enabled = () => localStorage.getItem(KEY) !== 'off';

  function ctx() {
    if (!actx) {
      actx = new (window.AudioContext || window.webkitAudioContext)();
      master = actx.createGain();
      master.gain.value = 0.55;
      const lp = actx.createBiquadFilter(); // adoucit les aigus : rien de criard
      lp.type = 'lowpass'; lp.frequency.value = 4200;
      master.connect(lp).connect(actx.destination);
    }
    if (actx.state === 'suspended') actx.resume();
    return actx;
  }
  // Une note : fréquence, départ (s), durée (s), forme, volume.
  function note(f, at, dur, type = 'sine', vol = 0.12, slideTo) {
    const c = ctx();
    const t0 = c.currentTime + 0.01 + at;
    const o = c.createOscillator(), g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f, t0);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(vol, t0 + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g).connect(master);
    o.start(t0); o.stop(t0 + dur + 0.03);
  }
  const SOUNDS = {
    join:    () => { note(880, 0, 0.12, 'sine', 0.08); note(1320, 0.05, 0.14, 'sine', 0.05); },
    start:   () => { note(523, 0, 0.18, 'triangle', 0.1); note(784, 0.12, 0.3, 'triangle', 0.1); },
    next:    () => { note(1046, 0, 0.07, 'sine', 0.07); },
    tick:    () => { note(1568, 0, 0.035, 'sine', 0.035); },
    count:   () => { note(988, 0, 0.06, 'triangle', 0.06); },
    allin:   () => { note(659, 0, 0.22, 'sine', 0.07); note(988, 0.02, 0.22, 'sine', 0.05); },
    good:    () => { note(784, 0, 0.18, 'sine', 0.1); note(1175, 0.09, 0.32, 'sine', 0.09); },
    bad:     () => { note(220, 0, 0.26, 'triangle', 0.09, 180); },
    reveal:  () => { note(587, 0, 0.16, 'sine', 0.08); note(880, 0.08, 0.28, 'sine', 0.08); },
    bank:    () => { note(1318, 0, 0.12, 'triangle', 0.07); note(1975, 0.07, 0.22, 'triangle', 0.06); },
    out:     () => { note(392, 0, 0.2, 'triangle', 0.09); note(294, 0.16, 0.36, 'triangle', 0.09, 260); },
    gong:    () => { note(330, 0, 0.6, 'sine', 0.1); note(495, 0, 0.5, 'sine', 0.04); },
    finale:  () => { [523, 659, 784, 1046].forEach((f, i) => note(f, i * 0.1, 0.45, 'triangle', 0.08)); },
  };
  let last = {};
  function play(name, minGapMs = 120) {
    if (!enabled() || !SOUNDS[name]) return;
    const now = Date.now();
    if (last[name] && now - last[name] < minGapMs) return; // évite les rafales
    last[name] = now;
    try { SOUNDS[name](); } catch { /* audio indisponible */ }
  }

  // Bouton 🔊/🔇 fixe dans un coin.
  function button() {
    if (document.getElementById('hvSfxBtn')) return;
    const b = document.createElement('button');
    b.id = 'hvSfxBtn'; b.className = 'tv-keep sfx-toggle';
    const paint = () => { b.textContent = enabled() ? '🔊' : '🔇'; b.title = enabled() ? 'Couper les bruitages' : 'Activer les bruitages'; };
    b.onclick = () => { localStorage.setItem(KEY, enabled() ? 'off' : 'on'); paint(); if (enabled()) play('next'); };
    paint();
    document.body.appendChild(b);
  }

  // Écoute les événements de partie et choisit le bon bruitage.
  function attach(socket) {
    let players = null, lastKey = '', lastPhase = '';
    socket.on('room:players', (list) => {
      const n = Array.isArray(list) ? list.filter(p => p.connected !== false).length : 0;
      if (players !== null && n > players) play('join');
      players = n;
    });
    socket.on('game:activate', (d) => {
      if (!d || !d.type) return;
      const phaseKey = `${d.type}|${d.phase}|${d.round || ''}`;
      const qKey = `${phaseKey}|${d.question || d.word || ''}`;
      // La Cagnotte : bonne / mauvaise réponse, mise à l'abri, élimination.
      if (d.type === 'cagnotte') {
        if (d.feedback) return play(d.feedback.ok ? 'good' : 'bad');
        if (d.bankedNow) return play('bank');
        if (d.phase === 'eliminated') return play('out');
        if (d.phase === 'roundEnd') return play('gong');
      }
      if (d.type === 'bluff' && d.phase === 'reveal') { lastKey = qKey; return play('reveal'); }
      if (qKey === lastKey) return;
      const newGame = !lastPhase.startsWith(d.type + '|');
      lastKey = qKey; lastPhase = phaseKey;
      play(newGame || d.phase === 'pick' || d.phase === 'write' && d.round === 1 ? 'start' : 'next');
    });
    socket.on('game:update', (d) => {
      if (!d) return;
      if (typeof d.received === 'number' && typeof d.expected === 'number') {
        if (d.received >= d.expected && d.expected > 0) play('allin', 600);
        else play('tick', 250);
      } else if (d.kind && /answer|progress|vote/i.test(d.kind)) play('tick', 250);
    });
    socket.on('game:reveal', (d) => {
      if (!d) return;
      if (d.phase === 'end') play('finale');
      else play('reveal', 400);
    });
    socket.on('party:end', () => play('finale'));
  }

  // Tic-tac sur les 3 dernières secondes de tout chrono affiché (anneau de minuteur).
  let lastSec = null;
  setInterval(() => {
    const el = document.querySelector('.timer-ring, [data-cg-deadline]');
    if (!el) { lastSec = null; return; }
    const m = /(\d+):(\d{2})|(\d+)\s*s?$/.exec((el.textContent || '').trim());
    if (!m) return;
    const s = m[1] !== undefined ? Number(m[1]) * 60 + Number(m[2]) : Number(m[3]);
    if (s !== lastSec && s >= 1 && s <= 3) play('count', 300);
    lastSec = s;
  }, 200);

  window.HVSfx = { play, attach, button, enabled };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', button); else button();
})();
