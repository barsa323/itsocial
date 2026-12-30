-- Base migration: extensions needed by later steps.
-- Keep migration files ASCII-only so they apply regardless of client encoding.
-- citext: case-insensitive email and username comparison (step 2).
-- pg_trgm: partial-word search for Mongolian text (step 5).
CREATE EXTENSION IF NOT EXISTS citext;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
