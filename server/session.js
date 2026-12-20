// Sessions de connexion des comptes (express-session), stockées dans PostgreSQL
// pour qu'un redémarrage du conteneur ne déconnecte plus les enseignants.
const crypto = require('crypto');
const session = require('express-session');
const { query, one } = require('./db');

class PgStore extends session.Store {
  constructor() {
    super();
    const purge = () => query('DELETE FROM http_sessions WHERE expires_at < $1', [Date.now()])
      .catch((e) => console.error('⚠️  Purge des sessions :', e.message));
    purge();
    setInterval(purge, 60 * 60 * 1000).unref();
  }
  static expiry(sess) {
    const ms = sess && sess.cookie && sess.cookie.expires ? new Date(sess.cookie.expires).getTime() : 0;
    return ms || Date.now() + 24 * 60 * 60 * 1000;
  }
  get(sid, cb) {
    one('SELECT data, expires_at FROM http_sessions WHERE sid = $1', [sid])
      .then((row) => cb(null, !row || row.expires_at < Date.now() ? null : JSON.parse(row.data)))
      .catch((e) => cb(e));
  }
  set(sid, sess, cb) {
    query(`INSERT INTO http_sessions (sid, data, expires_at) VALUES ($1, $2, $3)
           ON CONFLICT (sid) DO UPDATE SET data = excluded.data, expires_at = excluded.expires_at`,
    [sid, JSON.stringify(sess), PgStore.expiry(sess)])
      .then(() => cb && cb(null), (e) => cb && cb(e));
  }
  destroy(sid, cb) {
    query('DELETE FROM http_sessions WHERE sid = $1', [sid]).then(() => cb && cb(null), (e) => cb && cb(e));
  }
  touch(sid, sess, cb) {
    query('UPDATE http_sessions SET expires_at = $1 WHERE sid = $2', [PgStore.expiry(sess), sid])
      .then(() => cb && cb(null), (e) => cb && cb(e));
  }
}

// À appeler après db.init() (le secret aléatoire est conservé en base).
async function createSessionMiddleware() {
  let secret = process.env.SESSION_SECRET;
  if (!secret) {
    // Secret aléatoire persistant (stocké en base) plutôt qu'une valeur par défaut connue de tous.
    // ON CONFLICT : si deux instances démarrent ensemble, elles gardent le même secret.
    await query("INSERT INTO app_settings (key, value) VALUES ('session_secret', $1) ON CONFLICT (key) DO NOTHING",
      [crypto.randomBytes(32).toString('hex')]);
    secret = (await one("SELECT value FROM app_settings WHERE key = 'session_secret'")).value;
  }

  const sessionMiddleware = session({
    name: 'mhbox.sid',
    store: new PgStore(),
    secret,
    resave: false,
    saveUninitialized: false,
    rolling: true,
    cookie: { maxAge: 1000 * 60 * 60 * 12, sameSite: 'lax', httpOnly: true },
  });

  // Pour Socket.IO : on ne lit la session qu'à la poignée de main (pas à chaque requête de polling).
  function sessionForHandshake(req, res, next) {
    const isHandshake = req._query && req._query.sid === undefined;
    if (isHandshake) return sessionMiddleware(req, res, next);
    next();
  }

  return { sessionMiddleware, sessionForHandshake };
}

module.exports = { createSessionMiddleware };
