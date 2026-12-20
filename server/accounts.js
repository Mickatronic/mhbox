// Comptes MHBox : une seule identité pour tout le hub, avec des rôles.
//   admin  : tout, dont la gestion des comptes et des rôles ;
//   prof   : séances de cours, bibliothèque de quiz, soirées jeux, modération de l'arcade ;
//   joueur : arcade Quorio. L'inscription libre crée un compte joueur.
//
// La session (express-session, stockée en base) contient userId, role et username.
// Les comptes prof/admin reçoivent aussi teacherId : c'est la clé historique utilisée par le
// module Séance et par l'authentification hôte des soirées jeux.
const express = require('express');
const { query, one, all, asId, isUniqueViolation, hashPassword, verifyPassword } = require('./db');

const ROLES = ['admin', 'prof', 'joueur'];
const isStaffRole = (role) => role === 'admin' || role === 'prof';
const AVATARS = ['🦊', '🦉', '🐼', '🐙', '🦄', '🐸', '🐯', '🐧', '🦖', '🐝', '🦁', '🐨', '🐵', '🐳', '🦜', '🐺', '🌵', '🍀', '🚀', '⚡', '🔥', '🎯', '🎲', '🧠'];
const USERNAME_RE = /^[\p{L}\p{N}_.-]{3,20}$/u;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const COLOR_RE = /^#[0-9a-fA-F]{6}$/;

const route = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// Champs publics d'un compte (jamais le hash ni l'e-mail des autres).
function publicUser(u) {
  return { id: u.id, username: u.username, role: u.role, avatar: u.avatar, color: u.color, bio: u.bio || '' };
}

function setLoginSession(req, user) {
  return new Promise((resolve, reject) => {
    req.session.regenerate((err) => {
      if (err) return reject(err);
      req.session.userId = user.id;
      req.session.role = user.role;
      req.session.username = user.username;
      if (isStaffRole(user.role)) req.session.teacherId = user.id;
      resolve();
    });
  });
}

// Déconnecte toutes les sessions d'un compte (changement de rôle, suppression).
async function dropSessionsOf(userId) {
  await query("DELETE FROM http_sessions WHERE (data::jsonb ->> 'userId')::int = $1", [userId]);
}

const requireUser = (req, res, next) => {
  if (!req.session || !req.session.userId) return res.status(401).json({ error: 'auth_required' });
  next();
};
const requireStaff = (req, res, next) => {
  if (!req.session || !req.session.userId) return res.status(401).json({ error: 'auth_required' });
  if (!isStaffRole(req.session.role)) return res.status(403).json({ error: 'staff_only' });
  next();
};
const requireAdmin = (req, res, next) => {
  if (!req.session || !req.session.userId) return res.status(401).json({ error: 'auth_required' });
  if (req.session.role !== 'admin') return res.status(403).json({ error: 'admin_only' });
  next();
};

// Limite les essais de mot de passe (le hub est ouvert au public) : 10 échecs / 15 min par adresse.
const failures = new Map();
const FAIL_WINDOW_MS = 15 * 60 * 1000;
function tooManyFailures(ip) {
  const f = failures.get(ip);
  if (!f || f.until < Date.now()) { failures.delete(ip); return false; }
  return f.count >= 10;
}
function recordFailure(ip) {
  const f = failures.get(ip);
  if (!f || f.until < Date.now()) failures.set(ip, { count: 1, until: Date.now() + FAIL_WINDOW_MS });
  else f.count++;
}
setInterval(() => { for (const [ip, f] of failures) if (f.until < Date.now()) failures.delete(ip); }, FAIL_WINDOW_MS).unref();

// Vérifie identifiant (pseudo ou e-mail) + mot de passe. Renvoie le compte ou null.
async function checkCredentials(login, password) {
  const l = String(login || '').trim();
  if (!l) return null;
  const user = await one('SELECT * FROM users WHERE lower(username) = lower($1) OR lower(email) = lower($1) LIMIT 1', [l]);
  if (!user || !verifyPassword(String(password || ''), user.salt, user.hash)) return null;
  return user;
}

// Connexion commune (utilisée par /api/auth/login et par l'ancienne route /api/seance/auth/login).
async function loginHandler(req, res, { staffOnly = false } = {}) {
  const ip = req.ip;
  if (tooManyFailures(ip)) return res.status(429).json({ error: 'too_many_attempts' });
  const { login, username, password } = req.body || {};
  const user = await checkCredentials(login || username, password);
  if (!user) { recordFailure(ip); return res.status(401).json({ error: 'invalid_credentials' }); }
  if (staffOnly && !isStaffRole(user.role)) return res.status(403).json({ error: 'staff_only' });
  await setLoginSession(req, user);
  await query('UPDATE users SET last_seen_at = now() WHERE id = $1', [user.id]);
  res.json({ ...publicUser(user), mustChangePassword: Boolean(user.must_change_password) });
}

function createAccountsRouter() {
  const router = express.Router();
  router.use(express.json());

  router.post('/register', route(async (req, res) => {
    const { username, email, password } = req.body || {};
    const name = String(username || '').trim();
    const mail = String(email || '').trim();
    if (!USERNAME_RE.test(name)) return res.status(400).json({ error: 'invalid_username' });
    if (mail && !EMAIL_RE.test(mail)) return res.status(400).json({ error: 'invalid_email' });
    if (String(password || '').length < 8) return res.status(400).json({ error: 'password_too_short' });
    const { salt, hash } = hashPassword(String(password));
    const avatar = AVATARS[Math.floor(Math.random() * AVATARS.length)];
    try {
      const user = await one(`INSERT INTO users (username, email, salt, hash, role, avatar, last_seen_at)
                              VALUES ($1, $2, $3, $4, 'joueur', $5, now()) RETURNING *`,
      [name, mail || null, salt, hash, avatar]);
      await setLoginSession(req, user);
      res.status(201).json(publicUser(user));
    } catch (e) {
      if (!isUniqueViolation(e)) throw e;
      res.status(409).json({ error: /email/.test(e.constraint || '') ? 'email_taken' : 'username_taken' });
    }
  }));

  router.post('/login', route((req, res) => loginHandler(req, res)));

  router.post('/logout', (req, res) => {
    if (!req.session) return res.json({ ok: true });
    req.session.destroy(() => res.json({ ok: true }));
  });

  router.get('/me', route(async (req, res) => {
    if (!req.session || !req.session.userId) return res.json({ authenticated: false });
    const u = await one('SELECT * FROM users WHERE id = $1', [req.session.userId]);
    if (!u) return res.json({ authenticated: false });
    res.json({ authenticated: true, ...publicUser(u), email: u.email || '', mustChangePassword: Boolean(u.must_change_password) });
  }));

  router.put('/me', requireUser, route(async (req, res) => {
    const { avatar, color, bio, email } = req.body || {};
    const u = await one('SELECT * FROM users WHERE id = $1', [req.session.userId]);
    if (!u) return res.status(401).json({ error: 'auth_required' });
    const next = {
      avatar: AVATARS.includes(avatar) ? avatar : u.avatar,
      color: COLOR_RE.test(String(color || '')) ? color : u.color,
      bio: bio === undefined ? u.bio : String(bio).slice(0, 160),
      email: email === undefined ? u.email : (String(email).trim() || null),
    };
    if (next.email && !EMAIL_RE.test(next.email)) return res.status(400).json({ error: 'invalid_email' });
    try {
      const row = await one('UPDATE users SET avatar = $1, color = $2, bio = $3, email = $4 WHERE id = $5 RETURNING *',
        [next.avatar, next.color, next.bio, next.email, u.id]);
      res.json({ ...publicUser(row), email: row.email || '' });
    } catch (e) {
      if (!isUniqueViolation(e)) throw e;
      res.status(409).json({ error: 'email_taken' });
    }
  }));

  router.post('/change-password', requireUser, route(async (req, res) => {
    const { oldPassword, newPassword } = req.body || {};
    const u = await one('SELECT * FROM users WHERE id = $1', [req.session.userId]);
    if (!u || !verifyPassword(String(oldPassword || ''), u.salt, u.hash)) return res.status(401).json({ error: 'wrong_password' });
    if (String(newPassword || '').length < 8) return res.status(400).json({ error: 'password_too_short' });
    const { salt, hash } = hashPassword(String(newPassword));
    await query('UPDATE users SET salt = $1, hash = $2, must_change_password = FALSE WHERE id = $3', [salt, hash, u.id]);
    res.json({ ok: true });
  }));

  router.get('/avatars', (req, res) => res.json(AVATARS));

  // ---- Administration des comptes (admin) ----
  router.get('/users', requireAdmin, route(async (req, res) => {
    res.json(await all(`SELECT id, username, email, role, avatar, color, created_at, last_seen_at
                        FROM users ORDER BY CASE role WHEN 'admin' THEN 0 WHEN 'prof' THEN 1 ELSE 2 END, lower(username)`));
  }));

  router.post('/users', requireAdmin, route(async (req, res) => {
    const { username, password, role } = req.body || {};
    const name = String(username || '').trim();
    if (!USERNAME_RE.test(name)) return res.status(400).json({ error: 'invalid_username' });
    if (String(password || '').length < 8) return res.status(400).json({ error: 'password_too_short' });
    const r = ROLES.includes(role) ? role : 'prof';
    const { salt, hash } = hashPassword(String(password));
    try {
      const u = await one(`INSERT INTO users (username, salt, hash, must_change_password, role, avatar)
                           VALUES ($1, $2, $3, TRUE, $4, $5) RETURNING *`, [name, salt, hash, r, AVATARS[0]]);
      res.status(201).json(publicUser(u));
    } catch (e) {
      if (!isUniqueViolation(e)) throw e;
      res.status(409).json({ error: 'username_taken' });
    }
  }));

  router.patch('/users/:id', requireAdmin, route(async (req, res) => {
    const id = asId(req.params.id);
    const { role } = req.body || {};
    if (!ROLES.includes(role)) return res.status(400).json({ error: 'invalid_role' });
    if (id === req.session.userId) return res.status(400).json({ error: 'cannot_change_own_role' });
    const u = await one('UPDATE users SET role = $1 WHERE id = $2 RETURNING *', [role, id]);
    if (!u) return res.status(404).json({ error: 'not_found' });
    await dropSessionsOf(id); // le nouveau rôle s'applique à la prochaine connexion
    res.json(publicUser(u));
  }));

  router.delete('/users/:id', requireAdmin, route(async (req, res) => {
    const id = asId(req.params.id);
    if (id === req.session.userId) return res.status(400).json({ error: 'cannot_delete_self' });
    const r = await query('DELETE FROM users WHERE id = $1', [id]);
    if (!r.rowCount) return res.status(404).json({ error: 'not_found' });
    await dropSessionsOf(id);
    res.json({ ok: true });
  }));

  return router;
}

module.exports = {
  ROLES, AVATARS, isStaffRole, publicUser, setLoginSession, dropSessionsOf, loginHandler,
  requireUser, requireStaff, requireAdmin, createAccountsRouter,
};
