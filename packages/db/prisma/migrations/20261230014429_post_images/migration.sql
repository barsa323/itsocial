-- CreateEnum
CREATE TYPE "image_status" AS ENUM ('uploading', 'scanning', 'ready', 'rejected', 'failed');

-- CreateTable
CREATE TABLE "post_images" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "owner_id" UUID NOT NULL,
    "post_id" UUID,
    "position" SMALLINT NOT NULL DEFAULT 0,
    "status" "image_status" NOT NULL DEFAULT 'uploading',
    "content_type" VARCHAR(32) NOT NULL,
    "size" INTEGER NOT NULL,
    "alt" VARCHAR(200) NOT NULL DEFAULT '',
    "sha256" CHAR(64),
    "scan_result" VARCHAR(200),
    "width" INTEGER,
    "height" INTEGER,
    "bytes" INTEGER,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "attached_at" TIMESTAMPTZ(3),
    "processed_at" TIMESTAMPTZ(3),

    CONSTRAINT "post_images_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "post_images_post_id_position_idx" ON "post_images"("post_id", "position");

-- CreateIndex
CREATE INDEX "post_images_owner_id_created_at_idx" ON "post_images"("owner_id", "created_at");

-- CreateIndex
CREATE INDEX "post_images_status_created_at_idx" ON "post_images"("status", "created_at");

-- AddForeignKey
ALTER TABLE "post_images" ADD CONSTRAINT "post_images_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "post_images" ADD CONSTRAINT "post_images_post_id_fkey" FOREIGN KEY ("post_id") REFERENCES "posts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Rules the database keeps even if the API had a bug (DECISIONS.md, Z1). ASCII only.
ALTER TABLE "post_images"
  ADD CONSTRAINT "post_images_content_type_allowed"
    CHECK ("content_type" IN ('image/jpeg', 'image/png', 'image/webp', 'image/gif')),
  ADD CONSTRAINT "post_images_size_range" CHECK ("size" BETWEEN 1 AND 10485760),
  ADD CONSTRAINT "post_images_position_range" CHECK ("position" BETWEEN 0 AND 3),
  ADD CONSTRAINT "post_images_ready_has_size"
    CHECK ("status" <> 'ready' OR ("width" > 0 AND "height" > 0 AND "bytes" > 0 AND "sha256" IS NOT NULL));

-- One image per place in a post: at most four places (0-3), each used once.
CREATE UNIQUE INDEX "post_images_post_position_key"
  ON "post_images"("post_id", "position") WHERE "post_id" IS NOT NULL;
