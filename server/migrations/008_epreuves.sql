-- 008 — Épreuves (ex-Top épreuve) : consignes, chronomètre et planning de passage projetés en salle.
-- Le document d'une épreuve (consignes, temps, candidats, plannings, journal) reste en JSON : il est
-- écrit d'un bloc par le pilotage, avec un numéro de révision contre les modifications concurrentes.
CREATE TABLE epreuves (
  id         TEXT PRIMARY KEY CHECK (id ~ '^[a-z0-9]{12}$'),
  owner_id   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  rev        INTEGER NOT NULL DEFAULT 1,
  data       JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX epreuves_owner_idx ON epreuves (owner_id, updated_at DESC);
