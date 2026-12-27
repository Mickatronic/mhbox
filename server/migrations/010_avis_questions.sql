-- Avis des joueurs sur les questions des jeux de soirée (Quiz Duel) : 👍 / 👎 cumulés.
CREATE TABLE question_ratings (
  game_type TEXT NOT NULL,
  pack_file TEXT NOT NULL,
  question TEXT NOT NULL,
  pack_name TEXT NOT NULL DEFAULT '',
  up INTEGER NOT NULL DEFAULT 0 CHECK (up >= 0),
  down INTEGER NOT NULL DEFAULT 0 CHECK (down >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (game_type, pack_file, question)
);
CREATE INDEX question_ratings_down_idx ON question_ratings (game_type, down DESC);
