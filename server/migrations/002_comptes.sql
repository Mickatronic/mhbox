-- 002 — Un seul compte MHBox pour tout le hub, avec des rôles.
--   admin  : tout, y compris la gestion des comptes et des rôles ;
--   prof   : séances de cours, bibliothèque de quiz, soirées jeux, modération de l'arcade ;
--   joueur : arcade Quorio (thèmes, défis, classements, questionnaires communautaires).
-- Les comptes enseignants existants deviennent des comptes « prof » (le compte « admin » reste admin).

ALTER TABLE teachers RENAME TO users;

ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'joueur'
  CHECK (role IN ('admin', 'prof', 'joueur'));
UPDATE users SET role = CASE WHEN username = 'admin' THEN 'admin' ELSE 'prof' END;

ALTER TABLE users ADD COLUMN email TEXT;
ALTER TABLE users ADD COLUMN avatar TEXT NOT NULL DEFAULT '🦊';
ALTER TABLE users ADD COLUMN color TEXT NOT NULL DEFAULT '#3D4BFF';
ALTER TABLE users ADD COLUMN bio TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN last_seen_at TIMESTAMPTZ;

-- Pseudo et e-mail uniques sans tenir compte des majuscules.
CREATE UNIQUE INDEX users_username_lower_key ON users (lower(username));
CREATE UNIQUE INDEX users_email_lower_key ON users (lower(email)) WHERE email IS NOT NULL;
