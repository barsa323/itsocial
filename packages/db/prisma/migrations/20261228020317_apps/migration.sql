-- CreateEnum
CREATE TYPE "app_status" AS ENUM ('draft', 'published', 'removed');

-- CreateEnum
CREATE TYPE "version_status" AS ENUM ('draft', 'scanning', 'scan_failed', 'rejected', 'in_review', 'published', 'taken_down');

-- CreateEnum
CREATE TYPE "file_scan_status" AS ENUM ('awaiting_upload', 'scanning', 'clean', 'infected', 'invalid', 'scan_failed');

-- CreateEnum
CREATE TYPE "file_platform" AS ENUM ('windows', 'macos', 'linux', 'android', 'any');

-- CreateTable
CREATE TABLE "apps" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "owner_id" UUID NOT NULL,
    "slug" CITEXT NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "summary" VARCHAR(200) NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "category" VARCHAR(32) NOT NULL,
    "status" "app_status" NOT NULL DEFAULT 'draft',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "published_at" TIMESTAMPTZ(3),

    CONSTRAINT "apps_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app_versions" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "app_id" UUID NOT NULL,
    "version" VARCHAR(32) NOT NULL,
    "changelog" TEXT NOT NULL DEFAULT '',
    "scan_status" "version_status" NOT NULL DEFAULT 'draft',
    "reject_code" VARCHAR(32),
    "reject_reason" VARCHAR(1000),
    "submitted_at" TIMESTAMPTZ(3),
    "reviewed_by_id" UUID,
    "reviewed_at" TIMESTAMPTZ(3),
    "published_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "app_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app_files" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "version_id" UUID NOT NULL,
    "storage_key" VARCHAR(300) NOT NULL,
    "public_key" VARCHAR(300),
    "file_name" VARCHAR(200) NOT NULL,
    "file_type" VARCHAR(16) NOT NULL,
    "size" BIGINT NOT NULL,
    "sha256" CHAR(64),
    "platform" "file_platform" NOT NULL,
    "scan_status" "file_scan_status" NOT NULL DEFAULT 'awaiting_upload',
    "scan_result" VARCHAR(200),
    "scanned_at" TIMESTAMPTZ(3),
    "downloads_suspended" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "app_files_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "downloads" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "file_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "downloads_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "apps_slug_key" ON "apps"("slug");

-- CreateIndex
CREATE INDEX "apps_category_status_idx" ON "apps"("category", "status");

-- CreateIndex
CREATE INDEX "apps_status_published_at_idx" ON "apps"("status", "published_at");

-- CreateIndex
CREATE INDEX "apps_owner_id_idx" ON "apps"("owner_id");

-- CreateIndex
CREATE INDEX "app_versions_scan_status_submitted_at_idx" ON "app_versions"("scan_status", "submitted_at");

-- CreateIndex
CREATE UNIQUE INDEX "app_versions_app_id_version_key" ON "app_versions"("app_id", "version");

-- CreateIndex
CREATE UNIQUE INDEX "app_files_storage_key_key" ON "app_files"("storage_key");

-- CreateIndex
CREATE UNIQUE INDEX "app_files_public_key_key" ON "app_files"("public_key");

-- CreateIndex
CREATE INDEX "app_files_version_id_idx" ON "app_files"("version_id");

-- CreateIndex
CREATE INDEX "downloads_file_id_created_at_idx" ON "downloads"("file_id", "created_at");

-- CreateIndex
CREATE INDEX "downloads_user_id_created_at_idx" ON "downloads"("user_id", "created_at");

-- AddForeignKey
ALTER TABLE "apps" ADD CONSTRAINT "apps_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app_versions" ADD CONSTRAINT "app_versions_app_id_fkey" FOREIGN KEY ("app_id") REFERENCES "apps"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app_versions" ADD CONSTRAINT "app_versions_reviewed_by_id_fkey" FOREIGN KEY ("reviewed_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app_files" ADD CONSTRAINT "app_files_version_id_fkey" FOREIGN KEY ("version_id") REFERENCES "app_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "downloads" ADD CONSTRAINT "downloads_file_id_fkey" FOREIGN KEY ("file_id") REFERENCES "app_files"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "downloads" ADD CONSTRAINT "downloads_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Hand-written rules (ASCII only). The API checks the same limits; these keep the data
-- correct even if a bug or a manual query skips the API.
ALTER TABLE "apps"
  ADD CONSTRAINT "apps_slug_format" CHECK ("slug"::text ~ '^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$'),
  ADD CONSTRAINT "apps_name_length" CHECK (char_length(btrim("name")) BETWEEN 2 AND 80),
  ADD CONSTRAINT "apps_summary_length" CHECK (char_length(btrim("summary")) BETWEEN 10 AND 200),
  ADD CONSTRAINT "apps_description_length" CHECK (char_length("description") <= 20000),
  ADD CONSTRAINT "apps_category_format" CHECK ("category" ~ '^[a-z][a-z-]{1,31}$');

ALTER TABLE "app_versions"
  ADD CONSTRAINT "app_versions_version_format"
    CHECK ("version" ~ '^[0-9A-Za-z][0-9A-Za-z.+-]{0,31}$'),
  ADD CONSTRAINT "app_versions_changelog_length" CHECK (char_length("changelog") <= 5000),
  ADD CONSTRAINT "app_versions_reject_code"
    CHECK ("reject_code" IS NULL OR "reject_code" IN ('virus_found', 'invalid_file', 'file_changed', 'moderator')),
  -- A rejected version always says why; other states carry no rejection.
  ADD CONSTRAINT "app_versions_rejected_has_code"
    CHECK (("scan_status" = 'rejected') = ("reject_code" IS NOT NULL)),
  ADD CONSTRAINT "app_versions_published_at"
    CHECK ("scan_status" NOT IN ('published', 'taken_down') OR "published_at" IS NOT NULL);

-- One file per platform in a version.
CREATE UNIQUE INDEX "app_files_version_platform_key" ON "app_files"("version_id", "platform");

ALTER TABLE "app_files"
  ADD CONSTRAINT "app_files_size_positive" CHECK ("size" > 0),
  ADD CONSTRAINT "app_files_sha256_format" CHECK ("sha256" IS NULL OR "sha256" ~ '^[0-9a-f]{64}$'),
  -- "clean" means the scanned bytes are known: their hash must be stored.
  ADD CONSTRAINT "app_files_clean_has_sha256" CHECK ("scan_status" <> 'clean' OR "sha256" IS NOT NULL),
  -- Only a clean file may ever have a copy in the public bucket.
  ADD CONSTRAINT "app_files_public_only_clean" CHECK ("public_key" IS NULL OR "scan_status" = 'clean');
