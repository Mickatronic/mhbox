-- Quiz en classe reliés aux classes du module Séance :
-- une partie peut cibler une classe (les élèves choisissent leur nom dans la liste)
-- et chaque joueur est alors rattaché à un élève, ce qui permet le suivi d'un quiz à l'autre.
ALTER TABLE quiz_games ADD COLUMN class_id INTEGER REFERENCES classes(id) ON DELETE SET NULL;
CREATE INDEX quiz_games_class_idx ON quiz_games (class_id, created_at DESC) WHERE class_id IS NOT NULL;

ALTER TABLE quiz_players ADD COLUMN student_id INTEGER REFERENCES students(id) ON DELETE SET NULL;
-- Un élève n'a qu'une place par partie (deux appareils simultanés tombent sur cette contrainte).
CREATE UNIQUE INDEX quiz_players_student_key ON quiz_players (game_id, student_id) WHERE student_id IS NOT NULL;
CREATE INDEX quiz_players_student_idx ON quiz_players (student_id) WHERE student_id IS NOT NULL;
