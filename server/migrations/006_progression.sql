-- 006 — Quorio : succès des joueurs (la progression par thème se calcule depuis challenge_attempts).
CREATE TABLE user_achievements (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  unlocked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- défi (solo ou duel) dont la fin a débloqué le succès, pour l'annoncer sur l'écran de résultat
  attempt_id INTEGER REFERENCES challenge_attempts(id) ON DELETE SET NULL,
  PRIMARY KEY (user_id, key)
);
-- Classements de niveau par thème : XP cumulée d'un joueur dans un thème.
CREATE INDEX challenge_attempts_theme_user_idx ON challenge_attempts (theme_id, user_id) WHERE status = 'completed';
