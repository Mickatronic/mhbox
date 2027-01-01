-- Questions déjà posées dans les jeux de soirée : date du dernier passage, pour que le tirage
-- propose d'abord ce qui n'est pas sorti depuis longtemps (même après un redémarrage).
CREATE TABLE question_history (
  game_type TEXT NOT NULL,
  item_key TEXT NOT NULL,
  last_seen TIMESTAMPTZ NOT NULL DEFAULT now(),
  times INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (game_type, item_key)
);
