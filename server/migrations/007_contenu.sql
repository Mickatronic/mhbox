-- 007 — Quorio, thèmes et contenu : identité visuelle des thèmes (catégorie, motif de fond)
-- et validation des questionnaires écrits par les joueurs.
ALTER TABLE themes ADD COLUMN category TEXT NOT NULL DEFAULT 'divers';
ALTER TABLE themes ADD COLUMN pattern TEXT NOT NULL DEFAULT 'dots'
  CHECK (pattern IN ('dots', 'grid', 'diagonal', 'waves', 'emoji', 'confetti'));

-- Un questionnaire de joueur attend la validation d'un prof (ou de l'admin) avant d'entrer dans les
-- défis et les duels ; ceux des profs sont validés d'office. Les questionnaires existants restent validés.
ALTER TABLE questionnaires ADD COLUMN status TEXT NOT NULL DEFAULT 'approved'
  CHECK (status IN ('pending', 'approved', 'rejected'));
ALTER TABLE questionnaires ADD COLUMN review_note TEXT NOT NULL DEFAULT '';
ALTER TABLE questionnaires ADD COLUMN reviewed_by INTEGER REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE questionnaires ADD COLUMN reviewed_at TIMESTAMPTZ;
ALTER TABLE questionnaires ADD COLUMN submitted_at TIMESTAMPTZ NOT NULL DEFAULT now();
CREATE INDEX questionnaires_pending_idx ON questionnaires (submitted_at) WHERE status = 'pending';
