/* Deux modes, même interface :
   - avec le serveur (Socket.IO) : tous les écrans sont synchronisés, y compris leur heure ;
   - sans serveur (window.LOCAL) : tout reste dans le navigateur. */
window.Store = (function () {
  const ecoute = new Set(), dire = s => ecoute.forEach(f => f(s));
  if (window.LOCAL) {
    let mem = {};
    try { mem = JSON.parse(localStorage.getItem('top-epreuve') || '{}'); } catch { }
    const ecrire = () => { try { localStorage.setItem('top-epreuve', JSON.stringify(mem)); } catch { } };
    addEventListener('storage', e => { if (e.key === 'top-epreuve' && e.newValue) { mem = JSON.parse(e.newValue); dire(null); } });
    return {
      local: true, maintenant: () => Date.now(), connecte: () => true, surChangement: f => ecoute.add(f),
      moi: async () => true, liste: async () => Object.values(mem), lire: async id => mem[id] ? structuredClone(mem[id]) : null,
      ecrire: async s => { s.rev++; mem[s.id] = structuredClone(s); ecrire(); dire(s); return s; },
      supprimer: async id => { delete mem[id]; ecrire(); }
    };
  }
  const io = window.io('/epreuve'); let decalage = 0, suivi = null;
  const appel = (ev, ...a) => new Promise((ok, ko) => io.timeout(8000).emit(ev, ...a, (err, r) => err ? ko(new Error('Le serveur ne répond pas.')) : r && r.erreur ? ko(Object.assign(new Error(r.erreur), r)) : ok(r)));
  // Heure du serveur : on garde la mesure dont l'aller-retour est le plus court.
  const caler = async () => {
    let court = Infinity;
    for (let i = 0; i < 4; i++) {
      const a = Date.now();
      try { const s = await appel('heure'), b = Date.now(); if (b - a < court) { court = b - a; decalage = s - (a + b) / 2; } } catch { }
    }
  };
  io.on('connect', async () => { caler(); if (suivi) { try { dire(await appel('lire', suivi)); } catch { } } });
  io.on('session', dire); setInterval(caler, 300000);
  return {
    local: false, maintenant: () => Date.now() + decalage, connecte: () => io.connected, surChangement: f => ecoute.add(f),
    // Compte MHBox : seuls les profs et l'admin préparent et pilotent.
    moi: async () => { try { return window.HB.isStaff(await window.HB.me()); } catch { return false; } },
    entrer: () => { location.href = '/connexion?next=' + encodeURIComponent('/epreuve/' + location.hash); },
    liste: () => appel('liste'), lire: id => { suivi = id; return appel('lire', id); },
    ecrire: s => appel('ecrire', s), supprimer: id => appel('supprimer', id)
  };
})();
