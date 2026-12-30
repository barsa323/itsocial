-- Search ranking (ts_rank) recomputed the search document from title and body for every
-- matching row: about 1 s for a common word over 50,000 posts (docs/PERFORMANCE.md). The
-- document is now stored, computed by PostgreSQL on every write from the same functions, and the
-- GIN indexes cover the stored column. Ranking reads it instead of rebuilding it (~45 ms).
--
-- ADD COLUMN ... STORED rewrites the table under an exclusive lock: seconds while tables are
-- small, so it runs at launch; later changes like this need a maintenance window.
ALTER TABLE "posts"
  ADD COLUMN "search_document" tsvector
  GENERATED ALWAYS AS (post_search_document("title", "body")) STORED;
ALTER TABLE "apps"
  ADD COLUMN "search_document" tsvector
  GENERATED ALWAYS AS (app_search_document("name", "summary", "description")) STORED;

DROP INDEX "posts_search_idx";
DROP INDEX "apps_search_idx";
CREATE INDEX "posts_search_idx" ON "posts" USING gin ("search_document")
  WHERE "status" = 'published';
CREATE INDEX "apps_search_idx" ON "apps" USING gin ("search_document")
  WHERE "status" = 'published';
