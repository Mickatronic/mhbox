// Base PostgreSQL unique de MHBox (comptes, séances de cours, quiz et arcade Quorio).
// Les soirées jeux restent en mémoire : seule la partie "pédagogique" a besoin de persistance.
//
// Configuration : DATABASE_URL (ex. postgres://mhbox@postgres:5432/mhbox). Le mot de passe peut
// être dans l'URL (encodé) ou dans PGPASSWORD, que le pilote pg lit automatiquement.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Pool, types } = require('pg');

// BIGINT (epochs en ms, COUNT(*)) : renvoyé en nombre JS plutôt qu'en chaîne.
// Toutes nos valeurs BIGINT restent très en dessous de Number.MAX_SAFE_INTEGER.
types.setTypeParser(types.builtins.INT8, (v) => parseInt(v, 10));
// TIMESTAMPTZ : renvoyé en chaîne ISO 8601, comme les colonnes TEXT de l'ancienne base SQLite
// (l'API et l'export CSV restent identiques).
const parseTimestamptz = types.getTypeParser(types.builtins.TIMESTAMPTZ);
types.setTypeParser(types.builtins.TIMESTAMPTZ, (v) => parseTimestamptz(v).toISOString());

if (!process.env.DATABASE_URL) {
  console.error('❌ DATABASE_URL non défini (ex. postgres://mhbox:motdepasse@localhost:5432/mhbox).');
  process.exit(1);
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: Number(process.env.PG_POOL_MAX) || 10,
});
// Une connexion inactive qui tombe (redémarrage de Postgres) ne doit pas arrêter le process.
pool.on('error', (err) => console.error('⚠️  PostgreSQL (connexion inactive) :', err.message));

const query = (text, params) => pool.query(text, params);
const one = async (text, params) => (await pool.query(text, params)).rows[0] || null;
const all = async (text, params) => (await pool.query(text, params)).rows;

// Exécute fn(client) dans une transaction ; ROLLBACK si fn lève une erreur.
async function tx(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

// Identifiant entier valide (sinon null) : un id malformé venant d'une URL ou d'un socket
// donne "introuvable" au lieu d'une erreur de type PostgreSQL.
function asId(v) {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return Number.isInteger(n) && n > 0 && n <= 2147483647 ? n : null;
}

const isUniqueViolation = (e) => e && e.code === '23505';

// =====================================================================
// MIGRATIONS VERSIONNÉES (server/migrations/NNN_nom.sql), lancées au démarrage
// =====================================================================
const MIGRATIONS_DIR = path.join(__dirname, 'migrations');
const MIGRATION_LOCK_ID = 727274001; // verrou consultatif : une seule instance migre à la fois

function listMigrations() {
  return fs.readdirSync(MIGRATIONS_DIR)
    .filter((f) => /^\d+_.+\.sql$/.test(f))
    .map((f) => ({ version: parseInt(f, 10), name: f, file: path.join(MIGRATIONS_DIR, f) }))
    .sort((a, b) => a.version - b.version);
}

async function migrate(client) {
  await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
  const done = new Set((await client.query('SELECT version FROM schema_migrations')).rows.map((r) => r.version));
  for (const m of listMigrations()) {
    if (done.has(m.version)) continue;
    const sql = fs.readFileSync(m.file, 'utf8');
    await client.query('BEGIN');
    try {
      await client.query(sql);
      await client.query('INSERT INTO schema_migrations (version, name) VALUES ($1, $2)', [m.version, m.name]);
      await client.query('COMMIT');
      console.log(`🗄️  Migration appliquée : ${m.name}`);
    } catch (e) {
      await client.query('ROLLBACK').catch(() => {});
      throw new Error(`Migration ${m.name} en échec : ${e.message}`);
    }
  }
}

// =====================================================================
// MOTS DE PASSE & DONNÉES INITIALES
// =====================================================================
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { salt, hash };
}
function verifyPassword(password, salt, hash) {
  const check = crypto.scryptSync(password, salt, 64).toString('hex');
  return crypto.timingSafeEqual(Buffer.from(check, 'hex'), Buffer.from(hash, 'hex'));
}

const DEFAULT_BADGES = [
  { id: 'no-internet', label: 'Sans Internet', kind: 'toggle', color: 'red', icon: '🌐', category: 'numerique', sort_order: 10 },
  { id: 'no-ai', label: 'Sans IA', kind: 'toggle', color: 'red', icon: '🤖', category: 'numerique', sort_order: 20 },
  { id: 'no-comm', label: 'Sans communication', kind: 'toggle', color: 'red', icon: '💬', category: 'numerique', sort_order: 30 },
  { id: 'no-doc', label: 'Sans documentation', kind: 'toggle', color: 'red', icon: '📄', category: 'numerique', sort_order: 40 },
  { id: 'no-all', label: 'Sans tout', kind: 'toggle', color: 'red', icon: '🚫', category: 'numerique', sort_order: 50 },
  { id: 'no-smartphone', label: 'Smartphone interdit', kind: 'toggle', color: 'red', icon: '📵', category: 'numerique', sort_order: 60 },
  { id: 'no-smartwatch', label: 'Montre connectée interdite', kind: 'toggle', color: 'red', icon: '⌚', category: 'numerique', sort_order: 70 },
  { id: 'calculator', label: 'Calculatrice', kind: 'tristate', icon: '🧮', category: 'numerique', sort_order: 80,
    states: [{ value: 'allowed', label: 'Autorisée', color: 'green' }, { value: 'forbidden', label: 'Interdite', color: 'red' }] },
  { id: 'headset', label: 'Casque', kind: 'tristate', icon: '🎧', category: 'numerique', sort_order: 90,
    states: [{ value: 'allowed', label: 'Autorisé', color: 'green' }, { value: 'forbidden', label: 'Interdit', color: 'red' }] },

  { id: 'silence', label: 'Silence', kind: 'toggle', color: 'red', icon: '🤫', category: 'discipline', sort_order: 100 },
  { id: 'no-talking', label: 'Bavardage interdit', kind: 'toggle', color: 'red', icon: '🔇', category: 'discipline', sort_order: 110 },
  { id: 'questions-teacher-only', label: 'Questions à l\u2019enseignant uniquement', kind: 'toggle', color: 'blue', icon: '🙋', category: 'discipline', sort_order: 120 },

  { id: 'no-exit-1h', label: 'Sortie interdite avant 1h', kind: 'toggle', color: 'orange', icon: '🚪', category: 'organisation', sort_order: 130 },
  { id: 'bags-near-tables', label: 'Sacs près des tables', kind: 'toggle', color: 'blue', icon: '🎒', category: 'organisation', sort_order: 140 },
  { id: 'individual', label: 'Travail individuel', kind: 'toggle', color: 'blue', icon: '👤', category: 'organisation', sort_order: 150 },
  { id: 'pair', label: 'Travail en binôme', kind: 'toggle', color: 'blue', icon: '👥', category: 'organisation', sort_order: 160 },
];

async function seed(client) {
  // Premier compte : identifiant "admin", mot de passe = ADMIN_PASSWORD (même variable que /admin).
  // Sans variable définie, on retombe sur la valeur par défaut et on force le changement au 1er login.
  if ((await client.query('SELECT COUNT(*) AS n FROM users')).rows[0].n === 0) {
    const pwd = process.env.ADMIN_PASSWORD || 'changeme123';
    const { salt, hash } = hashPassword(pwd);
    await client.query(`INSERT INTO users (username, salt, hash, must_change_password, role, avatar, created_at)
                        VALUES ($1, $2, $3, $4, 'admin', '🦉', $5)`,
      ['admin', salt, hash, !process.env.ADMIN_PASSWORD, new Date().toISOString()]);
    console.log(`👤 Compte créé automatiquement : admin / ${process.env.ADMIN_PASSWORD ? '(ADMIN_PASSWORD)' : 'changeme123 — à changer à la première connexion'}`);
  }

  // Catalogue de badges par défaut, seulement sur une base vide (un badge supprimé ne revient pas).
  if ((await client.query('SELECT COUNT(*) AS n FROM badges')).rows[0].n === 0) {
    await client.query('BEGIN');
    try {
      for (const b of DEFAULT_BADGES) {
        await client.query(`INSERT INTO badges (id, label, kind, color, icon, category, states_json, sort_order, builtin)
                            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, TRUE)`,
          [b.id, b.label, b.kind, b.color || null, b.icon, b.category, b.states ? JSON.stringify(b.states) : null, b.sort_order]);
      }
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK').catch(() => {});
      throw e;
    }
  }
}

// Au démarrage : attend PostgreSQL (le conteneur peut démarrer juste avant), applique les
// migrations puis les données initiales, sous verrou pour le cas de plusieurs instances.
async function init({ retries = 15, delayMs = 2000 } = {}) {
  let client;
  for (let attempt = 1; ; attempt++) {
    try { client = await pool.connect(); break; } catch (e) {
      if (attempt >= retries) throw new Error(`PostgreSQL injoignable (${e.message})`);
      console.log(`⏳ PostgreSQL pas encore prêt (${e.message}), nouvel essai ${attempt}/${retries - 1}…`);
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
  try {
    await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK_ID]);
    await migrate(client);
    await seed(client);
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK_ID]).catch(() => {});
    client.release();
  }
}

const CATEGORIES = [
  { id: 'numerique', label: 'Numérique & outils' },
  { id: 'discipline', label: 'Discipline en classe' },
  { id: 'organisation', label: 'Organisation de la séance' },
  { id: 'personnalise', label: 'Personnalisé' },
];

// Codes de séance à 6 caractères : jamais confondus avec les codes de soirée (4 lettres), ni avec
// les codes PIN des quiz en classe (6 chiffres) : au moins une lettre.
function genCode(len = 6) {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code;
  do {
    code = '';
    for (let i = 0; i < len; i++) code += alphabet[crypto.randomInt(alphabet.length)];
  } while (!/[A-Z]/.test(code));
  return code;
}

module.exports = {
  pool, query, one, all, tx, init, asId, isUniqueViolation,
  hashPassword, verifyPassword, genCode, CATEGORIES,
};
