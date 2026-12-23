-- Run once on existing ASLENIX Finance databases before deploying this release.
-- Password resets increment this value and immediately invalidate every old JWT.
ALTER TABLE profiles
  ADD COLUMN IF NOT EXISTS session_version INTEGER NOT NULL DEFAULT 1;
