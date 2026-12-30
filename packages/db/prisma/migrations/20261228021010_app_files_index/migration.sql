-- The unique (version_id, platform) index already serves lookups by version_id.
-- DropIndex
DROP INDEX "app_files_version_id_idx";
