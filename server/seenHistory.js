// Mémoire des questions déjà posées (table question_history), commune aux jeux de soirée.
// Le tirage classe les éléments du moins récemment vu au plus récent (jamais vus d'abord, dans un
// ordre aléatoire) : on ne retombe sur une question qu'après avoir fait le tour des autres.
// Une copie en mémoire sert au tirage (synchrone) ; la base la restaure après un redémarrage.
// Si la base est indisponible, le jeu continue avec la seule mémoire du serveur.
const { shuffle } = require('./content');

const cache = new Map(); // type de jeu → Map(clé → horodatage du dernier passage)
const loading = new Map(); // type de jeu → Promise du chargement
let seq = 0; // départage les éléments marqués dans la même milliseconde

function mapOf(gameType) {
  if (!cache.has(gameType)) cache.set(gameType, new Map());
  return cache.get(gameType);
}
function db() { if (!process.env.DATABASE_URL) return null; try { return require('./db'); } catch (e) { return null; } }

// Charge (une seule fois) l'historique d'un jeu depuis la base.
function warm(gameType) {
  if (loading.has(gameType)) return loading.get(gameType);
  const d = db();
  const p = !d ? Promise.resolve() : d.all('SELECT item_key, last_seen FROM question_history WHERE game_type = $1', [gameType])
    .then(rows => {
      const m = mapOf(gameType);
      rows.forEach(r => { const t = new Date(r.last_seen).getTime(); if (!(m.get(r.item_key) > t)) m.set(r.item_key, t); });
    })
    .catch(e => { loading.delete(gameType); console.warn(`⚠️  Historique des questions (${gameType}) non chargé :`, e.message); });
  loading.set(gameType, p);
  return p;
}

const lastSeen = (gameType, key) => mapOf(gameType).get(key) ?? -1;

// Mélange puis trie du moins récemment vu au plus récent.
function freshFirst(gameType, list, keyOf) {
  const m = mapOf(gameType);
  return shuffle(list.slice()).sort((a, b) => (m.get(keyOf(a)) ?? -1) - (m.get(keyOf(b)) ?? -1));
}

// Note des éléments comme posés maintenant (mémoire tout de suite, base en arrière-plan).
function mark(gameType, keys) {
  const list = [...new Set(keys.filter(Boolean).map(String))];
  if (!list.length) return Promise.resolve();
  const m = mapOf(gameType), now = Date.now();
  list.forEach(k => m.set(k, now + (seq++ % 1000) / 1000));
  const d = db();
  if (!d) return Promise.resolve();
  return d.query(`INSERT INTO question_history (game_type, item_key) SELECT $1, k FROM unnest($2::text[]) AS k
                  ON CONFLICT (game_type, item_key) DO UPDATE SET last_seen = now(), times = question_history.times + 1`, [gameType, list])
    .catch(e => console.warn(`⚠️  Historique des questions (${gameType}) non enregistré :`, e.message));
}

// Pour les tests : oublie la copie en mémoire (comme après un redémarrage du serveur).
function _forget() { cache.clear(); loading.clear(); }
module.exports = { warm, freshFirst, mark, lastSeen, _forget };
