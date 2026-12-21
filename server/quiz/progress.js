// Quorio · progression des joueurs : niveau global, niveau par thème (façon QuizUp), série de jours
// et succès. Partagé par l'arcade (défis solo, profils) et le duel.
const { one, all, query } = require('../db');

// ---------------------------------------------------------------------
// Niveaux. L'XP est la somme des points gagnés en défi et en duel.
//  - global : niveau n atteint à 250 × (n-1)² XP ;
//  - par thème : niveau n atteint à 150 × (n-1)² XP gagnés dans ce thème, avec ses propres titres.
// ---------------------------------------------------------------------
const TITLES = [[1, 'Curieux'], [3, 'Apprenti'], [5, 'Érudit'], [8, 'Expert'], [12, 'Maître'], [18, 'Légende']];
const THEME_TITLES = [[1, 'Novice'], [2, 'Initié'], [4, 'Habitué'], [6, 'Connaisseur'], [9, 'As'], [13, 'Légende du thème']];

function makeLevel(step, titles) {
  return (xp) => {
    const x = Math.max(0, Number(xp) || 0);
    const level = Math.floor(Math.sqrt(x / step)) + 1;
    const floor = step * (level - 1) ** 2;
    const next = step * level ** 2;
    const title = titles.filter(([l]) => level >= l).pop()[1];
    const nextTitle = titles.find(([l]) => l > level);
    return { xp: x, level, title, floor, next, progress: Math.round((100 * (x - floor)) / (next - floor)),
      next_title: nextTitle ? { level: nextTitle[0], title: nextTitle[1] } : null };
  };
}
const levelInfo = makeLevel(250, TITLES);
const themeLevelInfo = makeLevel(150, THEME_TITLES);

async function themeXp(userId, themeId) {
  return (await one(`SELECT COALESCE(SUM(score), 0) AS xp FROM challenge_attempts
                     WHERE user_id = $1 AND theme_id = $2 AND status = 'completed'`, [userId, themeId])).xp;
}

// Série : nombre de jours consécutifs (jusqu'à aujourd'hui ou hier) avec au moins un défi terminé.
async function streakOf(userId) {
  const rows = await all(`SELECT DISTINCT (completed_at AT TIME ZONE 'Europe/Paris')::date::text AS d FROM challenge_attempts
                          WHERE user_id = $1 AND status = 'completed' AND completed_at > now() - interval '90 days' ORDER BY d DESC`, [userId]);
  const days = new Set(rows.map((r) => r.d));
  const fmtDay = (d) => d.toLocaleDateString('sv-SE', { timeZone: 'Europe/Paris' });
  const day = new Date();
  if (!days.has(fmtDay(day))) day.setDate(day.getDate() - 1);
  let n = 0;
  while (days.has(fmtDay(day))) { n++; day.setDate(day.getDate() - 1); }
  return n;
}

// ---------------------------------------------------------------------
// Succès : calculés à partir des données existantes (défis, duels, questionnaires), donc rétroactifs.
// Un succès débloqué est gardé dans user_achievements avec la date et, s'il y a lieu, le défi
// (solo ou duel) qui l'a débloqué.
// ---------------------------------------------------------------------
const ACHIEVEMENTS = [
  { key: 'first_challenge', icon: '🎯', name: 'Premier pas', desc: 'Terminer un premier défi ou duel.', metric: 'attempts', target: 1 },
  { key: 'regular', icon: '🎮', name: 'Pilier de l\'arcade', desc: 'Terminer 25 défis ou duels.', metric: 'attempts', target: 25 },
  { key: 'perfect', icon: '✨', name: 'Sans faute', desc: 'Réussir un défi d\'au moins 5 questions sans aucune erreur.', metric: 'perfect', target: 1 },
  { key: 'lightning', icon: '⚡', name: 'Éclair', desc: 'Un sans-faute d\'au moins 5 questions en moins de 3 s par question en moyenne.', metric: 'lightning', target: 1 },
  { key: 'first_duel', icon: '⚔️', name: 'En garde !', desc: 'Jouer un premier duel.', metric: 'duels', target: 1 },
  { key: 'duel_win', icon: '🏆', name: 'Première victoire', desc: 'Gagner un duel.', metric: 'duel_wins', target: 1 },
  { key: 'duelist', icon: '👑', name: 'Duelliste', desc: 'Gagner 10 duels.', metric: 'duel_wins', target: 10 },
  { key: 'live_win', icon: '🟢', name: 'En direct !', desc: 'Battre un joueur en direct.', metric: 'live_wins', target: 1 },
  { key: 'ghostbuster', icon: '👻', name: 'Chasseur de fantômes', desc: 'Battre 5 fantômes.', metric: 'ghost_wins', target: 5 },
  { key: 'globetrotter', icon: '🗺️', name: 'Touche-à-tout', desc: 'Jouer dans 5 thèmes différents.', metric: 'themes', target: 5 },
  { key: 'explorer', icon: '🧭', name: 'Explorateur', desc: 'Voir toutes les questions d\'un thème qui en compte au moins 10.', metric: 'explored', target: 1 },
  { key: 'streak_7', icon: '🔥', name: 'Semaine de feu', desc: 'Jouer 7 jours d\'affilée.', metric: 'streak', target: 7 },
  { key: 'author', icon: '✍️', name: 'Auteur', desc: 'Faire valider un questionnaire dans l\'arcade.', metric: 'questionnaires', target: 1 },
  { key: 'official', icon: '✔️', name: 'Reconnu', desc: 'Avoir un questionnaire officialisé par un prof.', metric: 'official', target: 1 },
  { key: 'scholar', icon: '🎓', name: 'Érudit', desc: 'Atteindre le niveau 5.', metric: 'level', target: 5 },
  { key: 'theme_ace', icon: '🌟', name: 'As d\'un thème', desc: 'Atteindre le niveau 9 dans un thème.', metric: 'theme_level', target: 9 },
];
const BY_KEY = new Map(ACHIEVEMENTS.map((a) => [a.key, a]));
const publicAch = (a) => ({ key: a.key, icon: a.icon, name: a.name, desc: a.desc });

async function metricsOf(userId) {
  const m = await one(`
    SELECT
      (SELECT COUNT(*) FROM challenge_attempts WHERE user_id = $1 AND status = 'completed') AS attempts,
      (SELECT COUNT(*) FROM challenge_attempts WHERE user_id = $1 AND status = 'completed' AND question_count >= 5 AND correct_count = question_count) AS perfect,
      (SELECT COUNT(*) FROM challenge_attempts WHERE user_id = $1 AND status = 'completed' AND question_count >= 5 AND correct_count = question_count
          AND duration_ms < 3000 * question_count) AS lightning,
      (SELECT COUNT(*) FROM duel_players WHERE user_id = $1 AND kind = 'human') AS duels,
      (SELECT COUNT(*) FROM duel_players WHERE user_id = $1 AND kind = 'human' AND outcome = 'win') AS duel_wins,
      (SELECT COUNT(*) FROM duel_players p JOIN duels d ON d.id = p.duel_id
         WHERE p.user_id = $1 AND p.kind = 'human' AND p.outcome = 'win' AND d.opponent_kind = 'live') AS live_wins,
      (SELECT COUNT(*) FROM duel_players p JOIN duels d ON d.id = p.duel_id
         WHERE p.user_id = $1 AND p.kind = 'human' AND p.outcome = 'win' AND d.opponent_kind = 'ghost') AS ghost_wins,
      (SELECT COUNT(DISTINCT theme_id) FROM challenge_attempts WHERE user_id = $1 AND status = 'completed') AS themes,
      (SELECT COUNT(*) FROM (
         SELECT q.theme_id, COUNT(*) AS total, COUNT(s.question_id) AS seen
           FROM questionnaire_questions qq JOIN questionnaires q ON q.id = qq.questionnaire_id
           LEFT JOIN user_seen_questions s ON s.question_id = qq.id AND s.user_id = $1
          WHERE q.status = 'approved' GROUP BY q.theme_id) t WHERE t.total >= 10 AND t.seen = t.total) AS explored,
      (SELECT COUNT(*) FROM questionnaires WHERE created_by = $1 AND status = 'approved') AS questionnaires,
      (SELECT COUNT(*) FROM questionnaires WHERE created_by = $1 AND is_official) AS official,
      (SELECT COALESCE(SUM(score), 0) FROM challenge_attempts WHERE user_id = $1 AND status = 'completed') AS xp,
      (SELECT COALESCE(MAX(x), 0) FROM (SELECT SUM(score) AS x FROM challenge_attempts
         WHERE user_id = $1 AND status = 'completed' GROUP BY theme_id) t) AS best_theme_xp`, [userId]);
  return { ...m, streak: await streakOf(userId), level: levelInfo(m.xp).level, theme_level: themeLevelInfo(m.best_theme_xp).level };
}

/**
 * Débloque les succès atteints et renvoie ceux qui viennent de l'être (pour les annoncer).
 * attemptId : défi (solo ou duel) qui vient de se terminer, gardé comme origine du succès.
 */
async function evaluate(userId, { attemptId = null } = {}) {
  const m = await metricsOf(userId);
  const have = new Set((await all('SELECT key FROM user_achievements WHERE user_id = $1', [userId])).map((r) => r.key));
  const fresh = ACHIEVEMENTS.filter((a) => !have.has(a.key) && Number(m[a.metric]) >= a.target);
  for (const a of fresh) {
    await query('INSERT INTO user_achievements (user_id, key, attempt_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [userId, a.key, attemptId]);
  }
  return fresh.map(publicAch);
}

// Liste complète pour un profil : débloqués (avec date) et à débloquer (avec progression).
async function listFor(userId) {
  await evaluate(userId); // rattrape les succès des parties jouées avant leur création
  const m = await metricsOf(userId);
  const rows = new Map((await all('SELECT key, unlocked_at FROM user_achievements WHERE user_id = $1', [userId])).map((r) => [r.key, r.unlocked_at]));
  return ACHIEVEMENTS.map((a) => ({
    ...publicAch(a), unlocked_at: rows.get(a.key) || null,
    current: Math.min(a.target, Number(m[a.metric]) || 0), target: a.target,
  }));
}

async function unlockedByAttempt(userId, attemptId) {
  const rows = await all('SELECT key FROM user_achievements WHERE user_id = $1 AND attempt_id = $2', [userId, attemptId]);
  return rows.map((r) => BY_KEY.get(r.key)).filter(Boolean).map(publicAch);
}

module.exports = {
  TITLES, THEME_TITLES, ACHIEVEMENTS, levelInfo, themeLevelInfo, themeXp, streakOf, evaluate, listFor, unlockedByAttempt,
};
