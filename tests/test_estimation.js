// 📏 À Vue de Nez : contenu (réponses numériques), lecture des nombres saisis, et points de
// chaque variante : le plus proche, sans dépasser, fourchette, plus ou moins, mélange.
const { connectHost, connectPlayer } = require('./helpers');
const { loadQuestions, parseNum } = require('../server/games/estimation');

let failures = 0;
function check(cond, label) {
  if (cond) console.log(`  ✅ ${label}`);
  else { failures++; console.log(`  ❌ ${label}`); }
}
function nextEvent(socket, event, pred = () => true, timeout = 6000) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => { socket.off(event, h); reject(new Error(`timeout ${event}`)); }, timeout);
    function h(d) { if (pred(d)) { clearTimeout(t); socket.off(event, h); resolve(d); } }
    socket.on(event, h);
  });
}

const bank = loadQuestions([]);
const answerOf = (q) => bank.find((x) => x.q === q).answer;

function unitTests() {
  console.log('▶ Contenu et saisie');
  check(bank.length >= 150, `questions chargées (${bank.length})`);
  check(bank.every((q) => Number.isFinite(q.answer)), 'chaque question a une réponse numérique');
  check(parseNum('1 665') === 1665 && parseNum('9,58') === 9.58 && parseNum('-273.15') === -273.15, 'nombres saisis : espaces, virgule, négatif');
  check(parseNum('12a') === null && parseNum('') === null, 'saisie invalide refusée');
}

async function game(variant, play, rounds = 1) {
  const host = await connectHost();
  const { code } = await new Promise((r) => host.emit('host:create', r));
  const names = ['Alice', 'Bob', 'Chloé'];
  const socks = names.map(() => connectPlayer());
  await Promise.all(socks.map((p) => new Promise((r) => p.on('connect', r))));
  const ids = [];
  for (let i = 0; i < socks.length; i++) ids.push((await new Promise((r) => socks[i].emit('player:join', { code, name: names[i] }, r))).playerId);
  const act = (id, payload) => socks[ids.indexOf(id)].emit('player:action', { code, action: 'answer', payload });
  const firstP = nextEvent(host, 'game:activate', (d) => d.type === 'estimation' && d.round === 1);
  host.emit('host:startParty', { code, playlist: ['estimation'], config: { estimation: { variant, rounds, answerSeconds: 30, revealSeconds: 5 } } });
  const first = await firstP;
  const out = await play({ host, code, ids, act, first });
  [host, ...socks].forEach((s) => s.close());
  return out;
}
const pts = (r) => Object.fromEntries(r.entries.map((e) => [e.name, e.points]));

async function main() {
  unitTests();

  console.log('▶ 🎯 Le plus proche');
  await game('proche', async ({ host, ids, act, first }) => {
    const A = answerOf(first.question);
    check(first.phase === 'answer' && !('answer' in first), 'la réponse n\'est pas envoyée avec la question');
    const revealP = nextEvent(host, 'game:activate', (d) => d.phase === 'reveal');
    act(ids[0], { value: A });                 // pile
    act(ids[1], { value: A + Math.max(1, Math.abs(A) * 0.1) });
    act(ids[2], { value: A + Math.max(10, Math.abs(A) * 2) });
    const r = await revealP;
    const p = pts(r);
    check(p.Alice === 500 && p.Bob === 200 && p['Chloé'] === 100, `pile = 300 + 200, puis 200 et 100 (${JSON.stringify(p)})`);
    check(r.answer === A && r.min <= A && r.max >= A, 'révélation : la réponse et les bornes de la ligne graduée');
    const endP = nextEvent(host, 'game:reveal', (d) => d.phase === 'end', 9000);
    const end = await endP;
    check(end.ranking[0].name === 'Alice' && end.ranking[0].exact === 1, 'fin de partie : Alice 1re, une réponse pile');
  });

  console.log('▶ 🚫 Sans dépasser');
  await game('sansdepasser', async ({ host, ids, act, first }) => {
    const A = answerOf(first.question);
    const revealP = nextEvent(host, 'game:activate', (d) => d.phase === 'reveal');
    act(ids[0], { value: A + 1 });             // dépasse
    act(ids[1], { value: A - 1 });
    act(ids[2], { value: A - 50 });
    const p = pts(await revealP);
    check(p.Alice === 0 && p.Bob === 300 && p['Chloé'] === 200, `qui dépasse ne marque rien (${JSON.stringify(p)})`);
  });

  console.log('▶ ↔️ Fourchette');
  await game('fourchette', async ({ host, ids, act, first }) => {
    const A = answerOf(first.question);
    const revealP = nextEvent(host, 'game:activate', (d) => d.phase === 'reveal');
    act(ids[0], { low: A + 1, high: A - 1 });  // bornes inversées : remises dans l'ordre
    act(ids[1], { low: A - 100, high: A + 100 });
    act(ids[2], { low: A + 1, high: A + 2 });  // ne contient pas la réponse
    const r = await revealP;
    const p = pts(r);
    check(p.Alice === 300 && p.Bob === 200 && p['Chloé'] === 0, `la fourchette la plus étroite qui contient la réponse gagne (${JSON.stringify(p)})`);
    check(r.entries.find((e) => e.name === 'Alice').low === A - 1, 'bornes inversées remises dans l\'ordre');
  });

  console.log('▶ ⬆️⬇️ Plus ou moins');
  await game('plusmoins', async ({ host, ids, act, first }) => {
    const A = answerOf(first.question);
    check(first.phase === 'estimate' && ids.includes(first.estimatorId), 'un estimateur est désigné');
    const others = ids.filter((id) => id !== first.estimatorId);
    act(others[0], { value: 1 });              // seul l'estimateur peut estimer
    const betP = nextEvent(host, 'game:activate', (d) => d.phase === 'bet');
    const guess = A + Math.max(10, Math.abs(A));
    act(first.estimatorId, { value: guess });
    const bet = await betP;
    check(bet.estimate === guess && bet.expected === 2, 'phase de pari : l\'estimation est affichée, 2 parieurs attendus');
    const revealP = nextEvent(host, 'game:activate', (d) => d.phase === 'reveal');
    act(first.estimatorId, { bet: 'plus' });   // l'estimateur ne parie pas
    act(others[0], { bet: 'moins' });          // juste
    act(others[1], { bet: 'plus' });           // faux
    const r = await revealP;
    const byId = Object.fromEntries(r.entries.map((e) => [e.id, e.points]));
    check(byId[others[0]] === 100 && byId[others[1]] === 0 && byId[first.estimatorId] === 100, `pari juste +100 ; l'estimateur +100 par parieur trompé (${JSON.stringify(Object.values(byId))})`);
  });

  console.log('▶ 🔀 Mélange');
  await game('mixte', async ({ host, ids, act, first }) => {
    check(first.variant === 'proche', 'question 1 : le plus proche');
    ids.forEach((id) => act(id, { value: 1 }));
    await nextEvent(host, 'game:activate', (d) => d.phase === 'reveal');
    const nextP = nextEvent(host, 'game:activate', (d) => d.round === 2);
    const q2 = await nextP.catch(() => null) || null;
    check(q2 && q2.variant === 'sansdepasser', 'question 2 : sans dépasser');
  }, 3);

  await new Promise((r) => setTimeout(r, 300));
  if (failures) { console.log(`\n❌ ${failures} vérification(s) en échec`); process.exit(1); }
  console.log('\n✅ À Vue de Nez : tout est OK');
  process.exit(0);
}
main().catch((e) => { console.error('❌', e); process.exit(1); });
