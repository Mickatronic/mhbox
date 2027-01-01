// 🌍 Où est-ce ? : contenus (coordonnées, pays reconnus sur la carte), distance, points selon la
// distance, pays trouvé = 150, une seule épingle comptée, villes de repère masquées, fin de partie.
const fs = require('fs');
const path = require('path');
const { check, nextEvent, room, done } = require('./lib_game');
const { loadItems, distanceKm, pointsFor } = require('../server/games/geo');

async function main() {
  console.log('▶ Carte et contenus');
  const dir = path.join(__dirname, '..', 'public', 'shared', 'geo');
  check(['world-50m.json', 'world-10m.json', 'cities.json'].every(f => fs.existsSync(path.join(dir, f))), 'fichiers de carte présents');
  const all = loadItems([], 'tous');
  const countries = all.filter(i => i.kind === 'country');
  check(all.length >= 550, `lieux chargés (${all.length})`);
  check(countries.length >= 60, `pays reconnus sur la carte (${countries.length})`);
  check(all.every(i => Math.abs(i.lat) <= 85 && Math.abs(i.lon) <= 180 && i.scale > 0), 'coordonnées valides');
  check(loadItems([], 'facile').every(i => i.level === 'facile'), 'filtre de difficulté');
  const pl = distanceKm([2.3522, 48.8566], [-0.1276, 51.5072]);
  check(pl > 330 && pl < 350, `distance Paris-Londres ≈ 340 km (${Math.round(pl)})`);
  check(pointsFor(0, 350) === 150 && pointsFor(10, 350) === 150 && pointsFor(350, 350) === 55 && pointsFor(5000, 350) === 0, 'barème selon la distance');

  console.log('▶ Partie à 2 joueurs (capitales d\'Europe, villes affichées)');
  const r = await room(['Alice', 'Bob']);
  r.start('geo', { rounds: 3, answerSeconds: 20, revealSeconds: 10, packNames: ["Capitales d'Europe"], cities: true });
  const q = await nextEvent(r.host, 'game:activate', (d) => d.type === 'geo' && d.phase === 'answer' && d.index === 1, 9000);
  check(q.view.length === 4 && q.map.borders === true && q.map.cities === true, 'vue de départ + options de carte');
  check(q.hideCities.length >= 1, `villes masquées pour ne pas donner la réponse (${q.hideCities.slice(0, 3).join(', ')})`);
  check(!('lat' in q) && !('target' in q), 'la position n\'est pas envoyée pendant la question');
  const item = all.find(i => i.name === q.name && i.pack === "Capitales d'Europe");
  r.act(0, 'answer', { lat: item.lat, lon: item.lon });
  r.act(0, 'answer', { lat: 0, lon: 0 }); // ignorée
  r.act(1, 'answer', { lat: item.lat + 3, lon: item.lon });
  const rv = await nextEvent(r.host, 'game:activate', (d) => d.type === 'geo' && d.phase === 'reveal' && d.index === 1);
  const res = Object.fromEntries(rv.results.map(x => [x.name, x]));
  check(res.Alice.km === 0 && res.Alice.points === 150, `Alice dans le mille : ${res.Alice.km} km, +${res.Alice.points}`);
  check(res.Bob.km > 320 && res.Bob.km < 350 && res.Bob.points > 0 && res.Bob.points < 150, `Bob à 3° de latitude : ${res.Bob.km} km, +${res.Bob.points}`);
  check(rv.best.name === 'Alice' && rv.target.lat === item.lat, 'révélation : position + meilleur');
  for (let i = 2; i <= 3; i++) {
    r.hostAct('skipPhase');
    await nextEvent(r.host, 'game:activate', (d) => d.type === 'geo' && d.phase === 'answer' && d.index === i);
    r.hostAct('skipPhase');
    await nextEvent(r.host, 'game:activate', (d) => d.type === 'geo' && d.phase === 'reveal' && d.index === i);
  }
  r.hostAct('skipPhase');
  const end = await nextEvent(r.host, 'game:reveal', (d) => d.type === 'geo' && d.phase === 'end');
  check(end.ranking[0].name === 'Alice' && end.ranking[0].close === 1, 'fin : Alice 1re, 1 épingle tout près');
  await r.close();

  console.log('▶ Pays : toucher à l\'intérieur = 150');
  const r2 = await room(['Chloé']);
  r2.start('geo', { rounds: 3, answerSeconds: 20, packNames: ['Pays du monde'], labels: true });
  const q2 = await nextEvent(r2.host, 'game:activate', (d) => d.type === 'geo' && d.phase === 'answer' && d.index === 1, 9000);
  check(q2.kind === 'country' && q2.hideLabels === true, 'noms des pays masqués quand il faut trouver un pays');
  const c = countries.find(i => i.name === q2.name);
  r2.act(0, 'answer', { lat: c.lat, lon: c.lon });
  const rv2 = await nextEvent(r2.host, 'game:activate', (d) => d.type === 'geo' && d.phase === 'reveal' && d.index === 1);
  check(rv2.results[0].inside && rv2.results[0].points === 150 && rv2.target.country === c.country, `épingle dans ${c.name} : +${rv2.results[0].points}`);
  await r2.close();

  console.log('▶ Événements historiques : formule, année en indice, lieu à la révélation');
  const r3 = await room(['Dan']);
  r3.start('geo', { rounds: 3, answerSeconds: 20, packNames: ['Événements historiques'] });
  const q3 = await nextEvent(r3.host, 'game:activate', (d) => d.type === 'geo' && d.phase === 'answer' && d.index === 1, 9000);
  check(q3.prompt === 'Où a eu lieu' && !!q3.hint && !('note' in q3), `question : « ${q3.prompt} ${q3.name} ? » (${q3.hint})`);
  r3.hostAct('skipPhase');
  const rv3 = await nextEvent(r3.host, 'game:activate', (d) => d.type === 'geo' && d.phase === 'reveal' && d.index === 1);
  check(!!rv3.note, `révélation : ${rv3.note}`);
  await r3.close();
  done('Où est-ce ?');
}
main().catch((e) => { console.error('❌', e); process.exit(1); });
