-- Séance : file des mains levées, tiers-temps par élève, message de l'enseignant.
ALTER TABLE session_students
  ADD COLUMN hand_raised_at BIGINT,
  ADD COLUMN hand_seen_at BIGINT,
  ADD COLUMN extra_pct INTEGER NOT NULL DEFAULT 0 CHECK (extra_pct BETWEEN 0 AND 100);
UPDATE session_students SET hand_raised_at = (EXTRACT(EPOCH FROM last_activity_at) * 1000)::BIGINT WHERE hand_raised;

-- Tiers-temps mémorisé pour l'élève de la classe (repris à chaque nouvelle séance).
ALTER TABLE students ADD COLUMN extra_pct INTEGER NOT NULL DEFAULT 0 CHECK (extra_pct BETWEEN 0 AND 100);

ALTER TABLE sessions
  ADD COLUMN message_text TEXT NOT NULL DEFAULT '',
  ADD COLUMN message_at BIGINT;
