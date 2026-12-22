// Module « Épreuves » (ex-Top épreuve) : consignes, chronomètre et planning de passage projetés en
// salle d'examen, pilotés depuis un téléphone.
//  - Temps réel : namespace Socket.IO "/epreuve". L'écran de projection lit une épreuve sans compte,
//    avec son lien (identifiant aléatoire de 12 caractères) ; préparer et piloter demandent un compte
//    prof ou admin. Chaque prof voit ses épreuves ; l'admin voit tout.
//  - Tout le calcul (créneaux, conseils, état des candidats) est fait dans le navigateur
//    (public/epreuve/scheduler.js) : le serveur stocke, contrôle la révision et diffuse.
const { one, all, query } = require('../db');

const ID = /^[a-z0-9]{12}$/;
const DATE = /^\d{4}-\d\d-\d\d$/;
const MAX_JSON = 300 * 1024;

function createEpreuveModule(io) {
  const nsp = io.of('/epreuve');

  nsp.use((socket, next) => {
    const s = socket.request.session;
    socket.data.staffId = s && s.teacherId ? s.teacherId : null;
    socket.data.admin = Boolean(s && s.role === 'admin');
    next();
  });

  // Le journal (incidents, ajouts de temps) n'est montré qu'aux profs.
  const pourEcran = (o) => ({ ...o, journal: [] });
  const peutModifier = (socket, row) => socket.data.admin || !row.owner_id || row.owner_id === socket.data.staffId;

  nsp.on('connection', (socket) => {
    const staff = () => Boolean(socket.data.staffId);
    // Chaque appel attend un accusé de réception ; une erreur est signalée au lieu de faire tomber Node.
    const on = (ev, fn, prive = true) => socket.on(ev, async (...a) => {
      const rep = a.pop();
      if (typeof rep !== 'function') return;
      if (prive && !staff()) return rep({ erreur: 'Connectez-vous avec un compte prof pour modifier les épreuves.' });
      try { rep(await fn(...a)); } catch (e) { console.error(`❌ epreuve ${ev}`, e); rep({ erreur: 'Enregistrement impossible.' }); }
    });

    on('heure', () => Date.now(), false);
    on('moi', () => staff(), false);

    on('lire', async (id) => {
      if (!ID.test(id)) return null;
      for (const r of socket.rooms) if (r !== socket.id) socket.leave(r);
      socket.join(id);
      const row = await one('SELECT data, rev, owner_id FROM epreuves WHERE id = $1', [id]);
      if (!row) return null;
      const o = { ...row.data, rev: row.rev };
      return staff() && peutModifier(socket, row) ? o : pourEcran(o);
    }, false);

    on('liste', async () => {
      const rows = socket.data.admin
        ? await all('SELECT e.data, e.rev, u.username AS auteur FROM epreuves e LEFT JOIN users u ON u.id = e.owner_id ORDER BY e.updated_at DESC')
        : await all('SELECT data, rev FROM epreuves WHERE owner_id = $1 ORDER BY updated_at DESC', [socket.data.staffId]);
      return rows.map((r) => ({ ...r.data, rev: r.rev, journal: [], auteur: r.auteur }));
    });

    on('ecrire', async (o) => {
      if (!o || typeof o !== 'object' || !ID.test(o.id) || !['ecrit', 'temps'].includes(o.type) || !DATE.test(o.date)) return { erreur: 'Épreuve invalide.' };
      const json = JSON.stringify({ ...o, rev: undefined, auteur: undefined });
      if (json.length > MAX_JSON) return { erreur: 'Épreuve trop volumineuse.' };
      const v = await one('SELECT data, rev, owner_id FROM epreuves WHERE id = $1', [o.id]);
      if (v && !peutModifier(socket, v)) return { erreur: 'Cette épreuve appartient à un autre prof.' };
      if (v && v.rev !== o.rev) return { erreur: 'Modifiée depuis un autre appareil. Refaites votre dernier changement.', session: { ...v.data, rev: v.rev } };
      let rev;
      if (v) {
        // La révision attendue est vérifiée dans la requête : deux écritures simultanées ne passent pas toutes les deux.
        const r = await query('UPDATE epreuves SET data = $2, rev = rev + 1, updated_at = now() WHERE id = $1 AND rev = $3 RETURNING rev', [o.id, json, o.rev]);
        if (!r.rowCount) return { erreur: 'Modifiée depuis un autre appareil. Refaites votre dernier changement.' };
        rev = r.rows[0].rev;
      } else {
        const r = await query('INSERT INTO epreuves (id, owner_id, data) VALUES ($1, $2, $3) ON CONFLICT (id) DO NOTHING RETURNING rev', [o.id, socket.data.staffId, json]);
        if (!r.rowCount) return { erreur: 'Identifiant déjà pris, recréez l’épreuve.' };
        rev = r.rows[0].rev;
      }
      const complet = { ...JSON.parse(json), rev };
      // Diffusion aux autres écrans ouverts sur cette épreuve : journal réservé à ceux qui peuvent la modifier.
      for (const c of nsp.sockets.values()) {
        if (c.id === socket.id || !c.rooms.has(o.id)) continue;
        const modif = c.data.staffId && (c.data.admin || !v || !v.owner_id || v.owner_id === c.data.staffId || c.data.staffId === socket.data.staffId);
        c.emit('session', modif ? complet : pourEcran(complet));
      }
      return { rev };
    });

    on('supprimer', async (id) => {
      if (!ID.test(id)) return false;
      const v = await one('SELECT owner_id FROM epreuves WHERE id = $1', [id]);
      if (!v) return true;
      if (!peutModifier(socket, v)) return { erreur: 'Cette épreuve appartient à un autre prof.' };
      await query('DELETE FROM epreuves WHERE id = $1', [id]);
      return true;
    });
  });
}

module.exports = { createEpreuveModule };
