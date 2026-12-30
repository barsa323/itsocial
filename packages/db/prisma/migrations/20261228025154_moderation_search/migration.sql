-- CreateEnum
CREATE TYPE "report_target_type" AS ENUM ('post', 'answer', 'comment', 'app', 'user');

-- CreateEnum
CREATE TYPE "report_reason" AS ENUM ('spam', 'abuse', 'malware', 'copyright', 'illegal', 'other');

-- CreateEnum
CREATE TYPE "report_status" AS ENUM ('open', 'resolved', 'dismissed');

-- CreateEnum
CREATE TYPE "notification_kind" AS ENUM ('answer_created', 'comment_created', 'answer_accepted', 'user_followed', 'version_published', 'version_rejected', 'version_scan_failed', 'content_removed', 'content_restored', 'app_removed', 'app_restored', 'downloads_suspended', 'downloads_resumed', 'version_taken_down', 'report_resolved');

-- AlterEnum
ALTER TYPE "content_status" ADD VALUE 'removed';

-- AlterTable
ALTER TABLE "app_files" ADD COLUMN     "rescan_result" VARCHAR(200),
ADD COLUMN     "rescanned_at" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "reports" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "reporter_id" UUID NOT NULL,
    "target_type" "report_target_type" NOT NULL,
    "target_id" UUID NOT NULL,
    "reason" "report_reason" NOT NULL,
    "details" VARCHAR(1000) NOT NULL DEFAULT '',
    "status" "report_status" NOT NULL DEFAULT 'open',
    "resolved_by_id" UUID,
    "resolved_at" TIMESTAMPTZ(3),
    "resolution" VARCHAR(1000),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notifications" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "user_id" UUID NOT NULL,
    "kind" "notification_kind" NOT NULL,
    "actor_id" UUID,
    "target_type" VARCHAR(32) NOT NULL,
    "target_id" UUID NOT NULL,
    "data" JSONB NOT NULL DEFAULT '{}',
    "read_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "reports_status_created_at_idx" ON "reports"("status", "created_at");

-- CreateIndex
CREATE INDEX "reports_target_type_target_id_status_idx" ON "reports"("target_type", "target_id", "status");

-- CreateIndex
CREATE INDEX "notifications_user_id_created_at_id_idx" ON "notifications"("user_id", "created_at" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "notifications_user_id_read_at_idx" ON "notifications"("user_id", "read_at");

-- CreateIndex
CREATE INDEX "audit_logs_created_at_id_idx" ON "audit_logs"("created_at", "id");

-- AddForeignKey
ALTER TABLE "reports" ADD CONSTRAINT "reports_reporter_id_fkey" FOREIGN KEY ("reporter_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reports" ADD CONSTRAINT "reports_resolved_by_id_fkey" FOREIGN KEY ("resolved_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Hand-written rules (ASCII only).

-- One open report per person per target: repeating a report does not make it heavier.
CREATE UNIQUE INDEX "reports_one_open_per_reporter" ON "reports"("reporter_id", "target_type", "target_id")
  WHERE "status" = 'open';

ALTER TABLE "reports"
  ADD CONSTRAINT "reports_closed_has_resolver"
    CHECK (("status" = 'open') = ("resolved_by_id" IS NULL AND "resolved_at" IS NULL)),
  ADD CONSTRAINT "reports_closed_has_resolution"
    CHECK ("status" = 'open' OR char_length(btrim(coalesce("resolution", ''))) >= 3);

ALTER TABLE "notifications"
  ADD CONSTRAINT "notifications_data_object" CHECK (jsonb_typeof("data") = 'object');

-- Search (step 5). The "simple" configuration does not stem, which suits Mongolian (no
-- dictionary exists); the API matches word prefixes ("docker:*"), so suffixes still match.
-- The functions are IMMUTABLE so expression indexes can use them; queries call the same
-- functions, so the indexes are used.
CREATE FUNCTION post_search_document(title text, body text) RETURNS tsvector
  LANGUAGE sql IMMUTABLE PARALLEL SAFE
  RETURN setweight(to_tsvector('simple'::regconfig, title), 'A')
      || setweight(to_tsvector('simple'::regconfig, left(body, 20000)), 'B');

CREATE FUNCTION app_search_document(name text, summary text, description text) RETURNS tsvector
  LANGUAGE sql IMMUTABLE PARALLEL SAFE
  RETURN setweight(to_tsvector('simple'::regconfig, name), 'A')
      || setweight(to_tsvector('simple'::regconfig, summary), 'B')
      || setweight(to_tsvector('simple'::regconfig, left(description, 10000)), 'C');

CREATE INDEX "posts_search_idx" ON "posts" USING gin (post_search_document("title", "body"))
  WHERE "status" = 'published';
CREATE INDEX "apps_search_idx" ON "apps"
  USING gin (app_search_document("name", "summary", "description"))
  WHERE "status" = 'published';
-- Partial names of people: trigram indexes.
CREATE INDEX "users_username_trgm_idx" ON "users" USING gin (("username"::text) gin_trgm_ops);
CREATE INDEX "profiles_display_name_trgm_idx" ON "profiles" USING gin ("display_name" gin_trgm_ops);
