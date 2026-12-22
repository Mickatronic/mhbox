// Épreuves (ex-Top épreuve) : stockage et diffusion par le namespace /epreuve, droits (prof, admin,
// projection sans compte), contrôle de révision, puis règles de calcul des créneaux
// (public/epreuve/scheduler.js), dont le départ libre d'un candidat pendant que la commission est occupée.
const { io } = require('socket.io-client');
const { URL } = require('./helpers');
const P = require('../public/epreuve/scheduler.js');

const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'changeme123';
let failures = 0;
function check(cond, label) {
  if (cond) console.log(`  ✅ ${label}`);
  else { failures++; console.log(`  ❌ ${label}`); }
}
const uniq = () => Math.random().toString(36).slice(2, 7);
const id12 = () => Array.from({ length: 12 }, () => 'abcdefghjkmnpqrstuvwxyz23456789'[Math.floor(Math.random() * 31)]).join('');
const ack = (s, ev, ...a) => new Promise((r) => s.emit(ev, ...a, r));
function connect(cookie) {
  const s = io(URL + '/epreuve', { transports: ['websocket'], forceNew: true, extraHeaders: cookie ? { Cookie: cookie } : {} });
  return new Promise((r) => s.on('connect', () => r(s)));
}
async function login(login, password) {
  const r = await fetch(URL + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ login, password }) });
  return { status: r.status, cookie: (r.headers.get('set-cookie') || '').split(';')[0] };
}
const once = (s, ev, ms = 4000) => new Promise((ok, ko) => { const t = setTimeout(() => ko(new Error('timeout ' + ev)), ms); s.once(ev, (d) => { clearTimeout(t); ok(d); }); });

async function serveur() {
  console.log('— Comptes et droits');
  const admin = await login('admin', ADMIN_PASSWORD);
  const mk = async (role) => {
    const name = `Prof_${uniq()}`;
    await fetch(URL + '/api/auth/users', { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: admin.cookie }, body: JSON.stringify({ username: name, password: 'motdepasse1', role }) });
    return (await login(name, 'motdepasse1')).cookie;
  };
  const profA = await connect(await mk('prof'));
  const profB = await connect(await mk('prof'));
  const anonyme = await connect(null);
  const adm = await connect(admin.cookie);
  check((await ack(profA, 'moi')) === true && (await ack(anonyme, 'moi')) === false, 'moi : vrai pour un prof, faux sans compte');
  check(typeof (await ack(anonyme, 'heure')) === 'number', 'heure du serveur sans compte (calage des écrans)');

  const e = { id: id12(), rev: 0, type: 'temps', date: '2026-12-21', titre: 'E6 test', journal: [{ t: 1, m: 'secret' }], cands: [{ nom: 'C1', maj: '' }] };
  const refus = await ack(anonyme, 'ecrire', e);
  check(refus && refus.erreur, 'écrire sans compte : refusé');
  check((await ack(profA, 'ecrire', { ...e, type: 'autre' })).erreur, 'type inconnu refusé');
  check((await ack(profA, 'ecrire', { ...e, id: 'X' })).erreur, 'identifiant invalide refusé');
  const w1 = await ack(profA, 'ecrire', e);
  check(w1 && w1.rev === 1, 'création par le prof A, révision 1');

  const lu = await ack(anonyme, 'lire', e.id);
  check(lu && lu.titre === 'E6 test' && lu.journal.length === 0, 'projection sans compte : lisible, journal masqué');
  check((await ack(profA, 'lire', e.id)).journal.length === 1, 'le prof propriétaire voit le journal');
  check((await ack(profB, 'lire', e.id)).journal.length === 0, 'un autre prof ne voit pas le journal');
  check((await ack(profB, 'ecrire', { ...e, rev: 1, titre: 'pirate' })).erreur, 'un autre prof ne peut pas modifier');
  check((await ack(profB, 'liste')).every((x) => x.id !== e.id), 'la liste du prof B ne contient pas l’épreuve de A');
  check((await ack(profA, 'liste')).some((x) => x.id === e.id), 'la liste du prof A la contient');
  const la = (await ack(adm, 'liste')).find((x) => x.id === e.id);
  check(la && la.auteur, 'l’admin voit toutes les épreuves, avec leur auteur');

  console.log('— Révision et diffusion');
  const recu = once(anonyme, 'session');
  const w2 = await ack(profA, 'ecrire', { ...e, rev: 1, message: 'Silence' });
  check(w2.rev === 2, 'modification : révision 2');
  const s = await recu;
  check(s.message === 'Silence' && s.journal.length === 0, 'l’écran ouvert reçoit la mise à jour, sans le journal');
  const conflit = await ack(profA, 'ecrire', { ...e, rev: 1, message: 'vieux' });
  check(conflit.erreur && conflit.session && conflit.session.rev === 2, 'écriture sur une révision périmée : refusée, version actuelle renvoyée');
  check((await ack(profB, 'supprimer', e.id)).erreur, 'un autre prof ne peut pas supprimer');
  check((await ack(profA, 'supprimer', e.id)) === true && (await ack(anonyme, 'lire', e.id)) === null, 'suppression par le propriétaire');
  [profA, profB, anonyme, adm].forEach((x) => x.close());
}

function calcul() {
  console.log('— Calcul des créneaux');
  const E6 = [{ min: 30 }, { min: 20, jury: 1, poste: 1 }, { min: 60, marge: 10, poste: 1 }, { min: 20, jury: 1, poste: 1 }];
  const n = (k) => Array.from({ length: k }, () => ({ maj: '' }));
  const fin = (p) => Math.max(...p.map((x) => x.at(-1).e));
  const p = P.planifier(E6, n(3), { debut: 480, postes: 3, battement: 0 });
  check(p.map((x) => x[0].s).join() === '480,500,520' && fin(p) - 480 === 180, '3 candidats E6 : départs toutes les 20 min, 3 h au total');
  check(P.conflits(E6, p).length === 0, 'aucun double entretien');
  let ok = true;
  for (let k = 1; k <= 6; k++) for (const postes of [1, 2, 3]) for (const maj of ['', 'prep', 'oral', 'tout']) {
    const c = n(k); c[k - 1].maj = maj;
    const q = P.planifier(E6, c, { debut: 480, postes, battement: 5 });
    if (q && P.conflits(E6, q, { postes }).length) ok = false;
  }
  check(ok, 'jamais de conflit, quels que soient effectifs, postes et tiers temps');
  check(E6.map((x) => P.duree(x, { maj: 'tout' })).join() === '40,27,80,27', 'tiers temps écrit et oral : 40, 27, 80, 27 min');

  // Départ libre : A est lancé à 8 h ; B démarre à 8 h 05 au lieu de 8 h 20. Son premier entretien
  // tomberait pendant celui de A : il attend que la commission se libère, sans conflit.
  const a = P.derouler(E6, { maj: '' }, 480);
  const b = P.derouler(E6, { maj: '' }, 485, { attente: 1e4 }, [a]);
  check(b[0].s === 485 && b[1].s === a[1].e, 'départ anticipé : l’entretien attend la fin de celui en cours');
  check(P.conflits(E6, [a, b]).length === 0, 'départ anticipé : aucun double entretien');
  const c = P.derouler(E6, { maj: '' }, 481, { attente: 1e4, battement: 5 }, [a, b]);
  check(P.conflits(E6, [a, b, c]).length === 0 && c[1].s >= b[1].e + 5, 'troisième départ immédiat : file d’attente devant la commission, écart respecté');

  // Ajustements à la volée
  const r = P.retarder(a, 500, -5);
  check(r[0].e === 505 && r[1].s === 505 && r[3].e === a[3].e - 5, 'retirer 5 min au temps en cours avance la suite');
  const pause = P.retarder(a, 490, 7);
  check(pause[0].e === 517 && pause[3].e === a[3].e + 7, 'pause de 7 min : temps en cours prolongé, suite décalée d’autant');
}

(async () => {
  try { await serveur(); } catch (e) { failures++; console.log('  ❌ exception', e); }
  calcul();
  console.log(failures ? `\n❌ ${failures} échec(s)` : '\n✅ test_epreuve OK');
  process.exit(failures ? 1 : 0);
})();
