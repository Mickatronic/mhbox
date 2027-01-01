// Lance toute la suite de tests sur une base PostgreSQL jetable :
//  1. crée une base vide "mhbox_test_<horodatage>" sur le serveur TEST_DATABASE_URL ;
//  2. démarre le serveur MHBox dessus (migrations appliquées au démarrage, comme en production) ;
//  3. exécute chaque fichier de test l'un après l'autre ;
//  4. arrête le serveur et supprime la base (sauf KEEP_TEST_DB=1).
//
// Usage : npm test                      (toute la suite)
//         node tests/run.js test_seance  (un ou plusieurs fichiers)
// PostgreSQL de test : docker compose -f docker-compose.test.yml up -d
const { spawn } = require('child_process');
const path = require('path');
const crypto = require('crypto');
const { Client } = require('pg');

const ADMIN_URL = process.env.TEST_DATABASE_URL || 'postgres://postgres:test@localhost:15432/postgres';
const PORT = 3000; // les tests visent http://localhost:3000 (tests/helpers.js)

const ALL_TESTS = [
  'test_seance', 'test_quiplash_v3', 'test_quiplash_timer', 'test_end_party', 'test_undercover',
  'test_others', 'test_timesup', 'test_timesup_single', 'test_timesup_forbidden', 'test_timesup_local',
  'test_blancmanger', 'test_quizduel_v2', 'test_quizduel_teams', 'test_quizduel_types', 'test_quizduel_contenu', 'test_cagnotte', 'test_bluff', 'test_pousselettres', 'test_estimation', 'test_estimation_niveaux', 'test_quatre', 'test_frise', 'test_quiadit', 'test_quiadit_celebre', 'test_sondage', 'test_eclair', 'test_historique', 'test_english', 'test_revision', 'test_rebus', 'test_buzzer', 'test_verites', 'test_thermo', 'test_pari', 'test_anagram', 'test_geo', 'test_motinterdit', 'test_intrus', 'test_plusmoins', 'test_plaidoirie', 'test_intro', 'test_tv', 'test_quorio', 'test_duel', 'test_progress', 'test_contenu', 'test_epreuve', 'test_reconnect', 'test_resync_midgame',
];

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function adminQuery(sql) {
  const c = new Client({ connectionString: ADMIN_URL });
  await c.connect();
  try { return await c.query(sql); } finally { await c.end(); }
}

function runNode(file, env) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [file], { env, stdio: 'inherit' });
    child.on('exit', (code) => resolve(code));
  });
}

async function waitForServer(server) {
  for (let i = 0; i < 100; i++) {
    if (server.exitCode !== null) throw new Error(`le serveur s'est arrêté (code ${server.exitCode})`);
    try { if ((await fetch(`http://localhost:${PORT}/api/games`)).ok) return; } catch { /* pas encore prêt */ }
    await wait(200);
  }
  throw new Error('le serveur ne répond pas après 20 s');
}

async function main() {
  const selected = process.argv.slice(2).map((a) => path.basename(a, '.js'));
  const tests = selected.length ? selected : ALL_TESTS;

  const dbName = `mhbox_test_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const testUrl = new URL(ADMIN_URL);
  testUrl.pathname = `/${dbName}`;

  try {
    await adminQuery(`CREATE DATABASE ${dbName}`);
  } catch (e) {
    console.error(`❌ PostgreSQL de test injoignable (${ADMIN_URL}) : ${e.message}`);
    console.error('   Lance-le avec : docker compose -f docker-compose.test.yml up -d');
    process.exit(1);
  }
  console.log(`🗄️  Base de test : ${dbName}`);

  // Environnement du serveur : valeurs par défaut attendues par les tests (mots de passe changeme123).
  const env = { ...process.env, DATABASE_URL: testUrl.toString(), PORT: String(PORT), NODE_ENV: 'test', HV_INTRO_SECONDS: '0',
    // Duel Quorio accéléré pour les tests (attente d'adversaire, écran VS, correction, robot).
    DUEL_MATCH_WAIT_MS: '1500', DUEL_INTRO_MS: '150', DUEL_REVEAL_MS: '150', DUEL_BOT_MAX_MS: '200' };
  for (const k of ['HOST_PASSWORD', 'ADMIN_PASSWORD', 'SESSION_SECRET', 'PGPASSWORD']) delete env[k];

  const server = spawn(process.execPath, [path.join(__dirname, '..', 'server', 'index.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let serverLog = '';
  server.stdout.on('data', (d) => { serverLog += d; });
  server.stderr.on('data', (d) => { serverLog += d; });

  const results = [];
  try {
    await waitForServer(server);
    for (const t of tests) {
      console.log(`\n━━━━━━━━ ${t} ━━━━━━━━`);
      const code = await runNode(path.join(__dirname, `${t}.js`), { ...process.env, ADMIN_PASSWORD: '', TEST_DB_URL: testUrl.toString() });
      results.push({ t, ok: code === 0 });
    }
  } catch (e) {
    console.error(`❌ ${e.message}`);
    results.push({ t: 'démarrage du serveur', ok: false });
  } finally {
    server.kill();
    await new Promise((r) => (server.exitCode !== null ? r() : server.once('exit', r)));
    if (process.env.KEEP_TEST_DB === '1') console.log(`\n(base conservée : ${dbName})`);
    else await adminQuery(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`).catch((e) => console.error('⚠️  suppression de la base :', e.message));
  }

  const failed = results.filter((r) => !r.ok);
  if (failed.length || /❌/.test(serverLog)) {
    console.log('\n── Journal du serveur ──\n' + serverLog);
  }
  console.log('\n══════════ Bilan ══════════');
  for (const r of results) console.log(`${r.ok ? '✅' : '❌'} ${r.t}`);
  console.log(`${results.length - failed.length}/${results.length} fichiers OK`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
