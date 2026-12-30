-- AlterTable: a row is either an uploaded file or a link to a GitHub release file.
ALTER TABLE "app_files" ADD COLUMN     "external_url" VARCHAR(500),
ALTER COLUMN "storage_key" DROP NOT NULL,
ALTER COLUMN "size" DROP NOT NULL;

ALTER TABLE "app_files"
  -- An upload is never "not_scanned"; a link can never look scanned or have a stored copy.
  ADD CONSTRAINT "app_files_upload_or_link" CHECK (
    ("external_url" IS NULL AND "storage_key" IS NOT NULL AND "size" IS NOT NULL
      AND "scan_status" <> 'not_scanned')
    OR
    ("external_url" IS NOT NULL AND "storage_key" IS NULL AND "size" IS NULL
      AND "public_key" IS NULL AND "sha256" IS NULL AND "scan_status" = 'not_scanned')
  ),
  ADD CONSTRAINT "app_files_external_url_github" CHECK (
    "external_url" IS NULL
    OR "external_url" ~ '^https://github\.com/[^/]+/[^/]+/releases/download/.+/[^/]+$'
  );
