-- Links now lead to a GitHub page (project, releases or one release), not to a file.
ALTER TABLE "app_files" DROP CONSTRAINT "app_files_external_url_github";

UPDATE "app_files"
SET "external_url" = regexp_replace("external_url", '/releases/download/(.+)/[^/]+$', '/releases/tag/\1')
WHERE "external_url" IS NOT NULL;

ALTER TABLE "app_files"
  ADD CONSTRAINT "app_files_external_url_github" CHECK (
    "external_url" IS NULL
    OR "external_url" ~ '^https://github\.com/[^/]+/[^/]+(/releases(/tag/.+)?)?$'
  );
