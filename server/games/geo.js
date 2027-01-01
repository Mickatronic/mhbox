// 🌍 Où est-ce ? — une ville, un monument, un pays s'affiche : chacun pose son épingle sur la carte
// de son téléphone (zoom, déplacement). Révélation sur la TV : la bonne position, toutes les épingles
// et les distances. Points : 150 × e^(−distance / échelle du paquet) (150 si on est dans le mille,
// ou si on touche le bon pays). Carte : Natural Earth (domaine public), public/shared/geo/.
// Contenu : packs « geo » { view:[lonMin,latMin,lonMax,latMax], scale (km), ask, hintAt,
//   items: [{ name, lat, lon, level, hint? } | { name, country: 'FRA', level }] }.
const fs = require('fs');
const path = require('path');
const { loadPacks, shuffle } = require('../content');
const { scheduleTimer, clearTimer } = require('../timerUtil');
const { endMiniGame } = require('../hub');

const GEO_DIR = path.join(__dirname, '..', '..', 'public', 'shared', 'geo');
const RAD = Math.PI / 180;
const WORLD_VIEW = [-170, -56, 190, 78];

const clampInt = (v, min, max, def) => {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
};
const nameOf = (room, id) => { const p = room.players.get(id); return p ? p.name : '?'; };

function distanceKm(a, b) { // [lon, lat]
  const dLat = (b[1] - a[1]) * RAD, dLon = (b[0] - a[0]) * RAD;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * RAD) * Math.cos(b[1] * RAD) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}

// --- Données de carte (chargées une seule fois, à la demande)
let WORLD = null, CITIES = null;
function world() {
  if (WORLD) return WORLD;
  WORLD = new Map();
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(GEO_DIR, 'world-50m.json'), 'utf-8'));
    raw.c.forEach(([id, name, lx, ly, , , bb, rings]) => {
      WORLD.set(id, {
        id, name, lx, ly, bb, rings: rings.map(flat => {
          const pts = []; let x = 0, y = 0;
          for (let i = 0; i < flat.length; i += 2) { x += flat[i]; y += flat[i + 1]; pts.push([x * raw.q, y * raw.q]); }
          return pts;
        }),
      });
    });
  } catch (e) { console.warn('⚠️  Où est-ce ? : carte introuvable —', e.message); }
  return WORLD;
}
function cities() {
  if (CITIES) return CITIES;
  try { CITIES = JSON.parse(fs.readFileSync(path.join(GEO_DIR, 'cities.json'), 'utf-8')).c.map(([n, lon, lat, mz, cap, adm]) => ({ n, lon, lat, mz, adm })); }
  catch (e) { CITIES = []; }
  return CITIES;
}
function insideCountry(c, lon, lat) {
  let inside = false;
  for (const r of c.rings) {
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const [xi, yi] = r[i], [xj, yj] = r[j];
      if ((yi > lat) !== (yj > lat) && lon < (xj - xi) * (lat - yi) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}
function distanceToCountry(c, lon, lat) {
  if (insideCountry(c, lon, lat)) return 0;
  let best = Infinity;
  for (const r of c.rings) for (const p of r) {
    if (Math.abs(p[1] - lat) * 111 > best) continue;
    const d = distanceKm([lon, lat], p);
    if (d < best) best = d;
  }
  return best;
}

const LEVELS = { tous: null, facile: ['facile'], moyen: ['facile', 'moyen'], difficile: ['moyen', 'difficile'] };
function loadItems(packNames, difficulty) {
  const out = [];
  const okLevels = LEVELS[difficulty] || null;
  const W = world();
  for (const p of loadPacks('geo')) {
    if (packNames && packNames.length && !packNames.includes(p.name)) continue;
    const d = p.data;
    const view = Array.isArray(d.view) && d.view.length === 4 ? d.view.map(Number) : WORLD_VIEW;
    for (const it of (d.items || [])) {
      if (!it || !it.name) continue;
      const level = ['facile', 'moyen', 'difficile'].includes(it.level) ? it.level : 'moyen';
      if (okLevels && !okLevels.includes(level)) continue;
      const base = { name: String(it.name), level, hint: it.hint ? String(it.hint) : '', note: it.note ? String(it.note) : '', prompt: d.prompt ? String(d.prompt) : '', pack: p.name, icon: d.icon || '🌍', view,
        scale: Math.max(20, Number(it.scale || d.scale) || 600), ask: d.ask || 'le lieu', hintAt: d.hintAt === 'reveal' ? 'reveal' : 'question' };
      if (it.country) {
        const c = W.get(String(it.country));
        if (!c) continue;
        const own = Number.isFinite(Number(it.lat)) && Number.isFinite(Number(it.lon)) && it.lat !== undefined; // point de révélation imposé
        out.push({ ...base, kind: 'country', country: c.id, lat: own ? Number(it.lat) : c.ly, lon: own ? Number(it.lon) : c.lx });
      } else {
        const lat = Number(it.lat), lon = Number(it.lon);
        if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 85 || Math.abs(lon) > 180) continue;
        out.push({ ...base, kind: 'point', lat, lon });
      }
    }
  }
  return out;
}
// Villes de repère à masquer pour ne pas donner la réponse
function hiddenCities(q) {
  if (q.kind === 'country') return cities().filter(c => c.adm === q.country && c.mz <= 7).map(c => c.n);
  const r = Math.max(40, Math.min(150, q.scale * 0.25));
  const names = cities().filter(c => c.mz <= 8 && distanceKm([q.lon, q.lat], [c.lon, c.lat]) < r).map(c => c.n);
  const low = q.name.toLowerCase();
  cities().forEach(c => { if (low.includes(c.n.toLowerCase()) && c.n.length > 3) names.push(c.n); });
  return [...new Set(names)];
}

// --- Tirage : chaque paquet coché a sa part, et les lieux déjà joués reviennent en dernier ---
const seen = require('../seenHistory'); // « paquet|lieu » déjà joués (en base, tous salons)
const keyOf = (it) => `${it.pack}|${it.name}`;
const freshFirst = (list) => seen.freshFirst('geo', list, keyOf);
function byPack(items) {
  const m = new Map();
  items.forEach(it => { if (!m.has(it.pack)) m.set(it.pack, []); m.get(it.pack).push(it); });
  for (const [k, v] of m) m.set(k, freshFirst(v));
  return m;
}
// Mélange « à tour de rôle » : un lieu de chaque paquet (dans un ordre tiré au hasard à chaque tour),
// pour qu'un gros paquet (ex. les pays) n'écrase pas les petits.
function roundRobin(queues, total) {
  const out = [];
  while (out.length < total) {
    const packs = shuffle([...queues.keys()].filter(k => queues.get(k).length));
    if (!packs.length) break;
    for (const k of packs) { if (out.length < total) out.push(queues.get(k).shift()); }
  }
  return out;
}
function markPlayed(it) { seen.mark('geo', [keyOf(it)]); }

function start(room, io, config = {}) {
  const all = loadItems(config.packNames, config.difficulty || 'tous');
  const queues = byPack(all);
  const total = Math.min(all.length, clampInt(config.rounds, 3, 20, 8));
  // Choix du thème : un joueur (à tour de rôle) choisit le paquet des prochaines questions
  const themePick = config.themePick === true && queues.size > 1;
  const items = themePick ? [] : roundRobin(queues, total);
  const gs = room.gameState = {
    items, queues, themePick,
    perTheme: clampInt(config.perTheme, 1, 5, 2),
    pickMs: 20000, pickCount: 0, theme: null, themeLeft: 0, options: [], chooserId: null,
    total,
    answerMs: clampInt(config.answerSeconds, 10, 90, 30) * 1000,
    revealMs: clampInt(config.revealSeconds, 5, 30, 12) * 1000,
    map: { borders: config.borders !== false, labels: !!config.labels, cities: !!config.cities },
    playerIds: room.connectedPlayerIds(),
    totals: {},
    index: -1, phase: 'idle', current: null, timer: null,
  };
  gs.playerIds.forEach(id => { gs.totals[id] = { points: 0, kmSum: 0, n: 0, close: 0 }; });
  if (!gs.total) return finish(room, io, 'Aucun lieu disponible.');
  next(room, io);
}

// Phase « choix du thème » : le choisisseur voit jusqu'à 3 thèmes (paquets) qui ont encore des lieux
function startPick(room, io) {
  const gs = room.gameState;
  const live = gs.playerIds.filter(id => room.connectedPlayerIds().includes(id));
  const avail = [...gs.queues.keys()].filter(k => gs.queues.get(k).length && k !== gs.theme);
  const pool = avail.length ? avail : [...gs.queues.keys()].filter(k => gs.queues.get(k).length);
  if (!pool.length) return finish(room, io);
  gs.options = shuffle(pool).slice(0, 3);
  if (gs.options.length === 1 || !live.length) return chooseTheme(room, io, gs.options[0]);
  gs.chooserId = live[gs.pickCount % live.length];
  gs.pickCount++;
  gs.phase = 'pick';
  gs.deadline = Date.now() + gs.pickMs;
  const info = (k) => { const it = gs.queues.get(k)[0]; return { name: k, icon: it ? it.icon : '🌍' }; };
  room.activate(io, {
    type: 'geo', phase: 'pick', index: gs.index + 2, total: gs.total, perTheme: gs.perTheme,
    options: gs.options.map(info), chooserId: gs.chooserId, activeId: gs.chooserId, chooserName: nameOf(room, gs.chooserId),
    deadline: gs.deadline, pickMs: gs.pickMs,
  });
  scheduleTimer(gs, gs.pickMs, () => chooseTheme(room, io, gs.options[Math.floor(Math.random() * gs.options.length)], true));
}
function chooseTheme(room, io, name, random = false) {
  const gs = room.gameState;
  if (!gs.queues.get(name) || !gs.queues.get(name).length) return;
  clearTimer(gs);
  gs.theme = name; gs.themeLeft = gs.perTheme; gs.randomPick = random;
  askNext(room, io);
}

function next(room, io) {
  const gs = room.gameState;
  clearTimer(gs);
  if (gs.index + 1 >= gs.total) { gs.index++; return finish(room, io); }
  if (gs.themePick && (gs.themeLeft <= 0 || !gs.queues.get(gs.theme) || !gs.queues.get(gs.theme).length)) return startPick(room, io);
  askNext(room, io);
}

function askNext(room, io) {
  const gs = room.gameState;
  gs.index++;
  if (gs.index >= gs.total) return finish(room, io);
  if (gs.themePick) { gs.items[gs.index] = gs.queues.get(gs.theme).shift(); gs.themeLeft--; }
  gs.phase = 'answer';
  const q = gs.items[gs.index];
  markPlayed(q);
  gs.current = { ...q, answers: {}, startAt: Date.now(), deadline: Date.now() + gs.answerMs };
  room.activate(io, {
    type: 'geo', phase: 'answer', index: gs.index + 1, total: gs.total,
    name: q.name, ask: q.ask, prompt: q.prompt, kind: q.kind, hint: q.hintAt === 'question' ? q.hint : '', icon: q.icon, pack: q.pack, level: q.level,
    chosenBy: gs.themePick && !gs.randomPick && gs.chooserId ? nameOf(room, gs.chooserId) : null,
    view: q.view, map: gs.map, hideCities: gs.map.cities ? hiddenCities(q) : [], hideLabels: q.kind === 'country',
    deadline: gs.current.deadline, answerMs: gs.answerMs, received: 0, expected: room.connectedPlayerIds().length,
  });
  gs.playerIds.forEach(id => room.sendPrivate(io, id, { type: 'geo', index: gs.index + 1, sent: null }));
  scheduleTimer(gs, gs.answerMs, () => resolve(room, io));
}

function answer(room, io, id, payload) {
  const gs = room.gameState, c = gs.current;
  if (gs.phase !== 'answer' || !gs.totals[id] || c.answers[id]) return;
  const lat = Number(payload.lat), lon = Number(payload.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 85 || Math.abs(lon) > 180) return;
  c.answers[id] = { lat: Math.round(lat * 1e4) / 1e4, lon: Math.round(lon * 1e4) / 1e4, ms: Date.now() - c.startAt };
  room.sendPrivate(io, id, { type: 'geo', index: gs.index + 1, sent: { lat: c.answers[id].lat, lon: c.answers[id].lon } });
  const received = Object.keys(c.answers).length, expected = room.connectedPlayerIds().length;
  io.to(room.code).emit('game:update', { type: 'geo', kind: 'progress', received, expected });
  if (received >= expected) resolve(room, io);
}

function pointsFor(km, scale) {
  if (km <= scale * 0.04) return 150;
  return Math.round(150 * Math.exp(-km / scale));
}

function resolve(room, io) {
  const gs = room.gameState, c = gs.current;
  if (gs.phase !== 'answer') return;
  clearTimer(gs);
  gs.phase = 'reveal';
  const country = c.kind === 'country' ? world().get(c.country) : null;
  const results = gs.playerIds.map(id => {
    const a = c.answers[id];
    if (!a) return { id, name: nameOf(room, id), answered: false, km: null, points: 0 };
    const km = Math.round(country ? distanceToCountry(country, a.lon, a.lat) : distanceKm([a.lon, a.lat], [c.lon, c.lat]));
    const points = pointsFor(km, c.scale);
    const t = gs.totals[id];
    t.points += points; t.kmSum += km; t.n++;
    if (points >= 100) t.close++;
    if (points) room.addScore(id, points);
    return { id, name: nameOf(room, id), answered: true, lat: a.lat, lon: a.lon, km, points, inside: !!country && km === 0 };
  });
  const best = results.filter(r => r.answered).sort((a, b) => a.km - b.km || b.points - a.points)[0];
  room.activate(io, {
    type: 'geo', phase: 'reveal', index: gs.index + 1, total: gs.total,
    name: c.name, ask: c.ask, prompt: c.prompt, kind: c.kind, hint: c.hint, note: c.note, icon: c.icon, pack: c.pack, level: c.level,
    target: { lat: c.lat, lon: c.lon, country: c.country || null }, view: c.view, map: gs.map,
    results, best: best ? { name: best.name, km: best.km } : null, isLast: gs.index + 1 >= gs.total, nextAt: Date.now() + gs.revealMs,
  });
  scheduleTimer(gs, gs.revealMs, () => next(room, io));
}

function finish(room, io, error) {
  const gs = room.gameState;
  clearTimer(gs);
  gs.phase = 'end';
  const ranking = Object.entries(gs.totals).map(([id, t]) => ({ id, name: nameOf(room, id), points: t.points, close: t.close, avgKm: t.n ? Math.round(t.kmSum / t.n) : null }))
    .sort((a, b) => b.points - a.points);
  room.reveal(io, { type: 'geo', phase: 'end', error: error || null, total: Math.min(gs.total, gs.index + 1), ranking, scores: room.leaderboard() });
}

function onPlayerAction(room, io, playerId, action, payload = {}) {
  const gs = room.gameState;
  if (!gs || gs.phase === 'end') return;
  if (action === 'answer') answer(room, io, playerId, payload);
  if (action === 'pickTheme' && gs.phase === 'pick' && playerId === gs.chooserId && gs.options.includes(payload.name)) chooseTheme(room, io, payload.name);
}
function onHostAction(room, io, socket, action) {
  const gs = room.gameState;
  if (!gs) return;
  if (action === 'skipPhase') {
    if (gs.phase === 'pick') return chooseTheme(room, io, gs.options[Math.floor(Math.random() * gs.options.length)], true);
    if (gs.phase === 'answer') return resolve(room, io);
    if (gs.phase === 'reveal') return next(room, io);
  }
  if (action === 'finish') { clearTimer(gs); endMiniGame(room, io); }
}

module.exports = { start, onPlayerAction, onHostAction, loadItems, byPack, roundRobin, distanceKm, pointsFor, _world: world, _distanceToCountry: distanceToCountry };
