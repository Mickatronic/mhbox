// 🔁 Historique des questions déjà posées (table question_history) : les questions jamais vues
// passent d'abord, la mémoire survit à un « redémarrage », et Quiz Duel ne repose pas les mêmes
// questions d'une partie à l'autre sur un même thème.
process.env.DATABASE_URL = process.env.TEST_DB_URL; // même base que le serveur de test (fournie par run.js)
const { connectHost, connectPlayer } = require('./helpers');
const seen = require('../server/seenHistory');
const db = require('../server/db');
const wait = (ms) => new Promise(r => setTimeout(r, ms));
let failures = 0;
function check(cond, label) { if (cond) console.log(`  ✅ ${label}`); else { failures++; console.log(`  ❌ ${label}`); } }

async function quizDuelRound(theme) {
  const host = await connectHost();
  const { code } = await new Promise(r => host.emit('host:create', r));
  const p = connectPlayer();
  await new Promise(r => p.on('connect', r));
  await new Promise(r => p.emit('player:join', { code, name: 'Alice' }, r));
  const qs = [];
  let last = null;
  host.on('game:activate', d => { if (d.type === 'quizduel') { last = d; if (d.phase === 'question' && d.question && !qs.includes(d.question)) qs.push(d.question); } });
  host.emit('host:startParty', { code, playlist: ['quizduel'], config: { quizduel: { packNames: [theme], themesPerPlayer: 0, autoMode: false, pickerMethod: 'random', questionSeconds: 30, pickSeconds: 30, rounds: 1, questionsPerRound: 3, level: 'mixte' } } });
  for (let t = 0; t < 40 && !(last && last.phase === 'pick'); t++) await wait(100);
  p.emit('player:action', { code, action: 'chooseTheme', payload: { theme: last.options[0] } });
  for (let i = 0; i < 3; i++) {
    for (let t = 0; t < 40 && qs.length <= i; t++) await wait(100);
    p.emit('player:action', { code, action: 'answer', payload: { choice: 0 } });
    await wait(150);
    host.emit('host:action', { code, action: 'next' });
  }
  host.close(); p.close();
  return qs;
}

async function main() {
  console.log('▶ Mémoire partagée');
  const items = ['a', 'b', 'c', 'd'];
  await seen.mark('test', ['a', 'b']);
  const order = seen.freshFirst('test', items, x => x);
  check(['c', 'd'].includes(order[0]) && ['c', 'd'].includes(order[1]), `jamais vues d'abord : ${order.join(' ')}`);
  await seen.mark('test', ['a']);
  const row = await db.one("SELECT times FROM question_history WHERE game_type = 'test' AND item_key = 'a'");
  check(row && row.times === 2, 'passage compté en base (2 fois)');
  seen._forget();
  await seen.warm('test');
  const after = seen.freshFirst('test', items, x => x);
  check(after[3] === 'a' && after[2] === 'b', `après « redémarrage », relu en base : ${after.join(' ')}`);

  console.log('▶ Quiz Duel : deux parties d\'affilée sur le même thème');
  const theme = 'Sport';
  const g1 = await quizDuelRound(theme);
  await wait(300);
  const g2 = await quizDuelRound(theme);
  check(g1.length === 3 && g2.length === 3, `3 questions par partie (${g1.length} / ${g2.length})`);
  check(!g2.some(q => g1.includes(q)), 'aucune question de la 1re partie reposée dans la 2e');
  const n = await db.one("SELECT count(*)::int AS n FROM question_history WHERE game_type = 'quizduel'");
  check(n.n >= 6, `questions notées en base : ${n.n}`);

  console.log(failures ? `❌ ${failures} vérification(s) en échec` : '✅ Historique des questions OK');
  process.exit(failures ? 1 : 0);
}
main().catch(e => { console.error('❌', e); process.exit(1); });
