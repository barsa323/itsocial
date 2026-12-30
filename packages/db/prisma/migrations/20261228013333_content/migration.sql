-- CreateEnum
CREATE TYPE "post_type" AS ENUM ('news', 'blog', 'question', 'snippet');

-- CreateEnum
CREATE TYPE "content_status" AS ENUM ('published', 'deleted');

-- CreateEnum
CREATE TYPE "content_target_type" AS ENUM ('post', 'answer', 'comment');

-- CreateEnum
CREATE TYPE "reaction_kind" AS ENUM ('like');

-- CreateEnum
CREATE TYPE "taggable_type" AS ENUM ('post');

-- AlterEnum
ALTER TYPE "follow_target_type" ADD VALUE 'tag';

-- CreateTable
CREATE TABLE "posts" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "author_id" UUID NOT NULL,
    "type" "post_type" NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "body" TEXT NOT NULL,
    "status" "content_status" NOT NULL DEFAULT 'published',
    "answer_count" INTEGER NOT NULL DEFAULT 0,
    "comment_count" INTEGER NOT NULL DEFAULT 0,
    "like_count" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "edited_at" TIMESTAMPTZ(3),

    CONSTRAINT "posts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "answers" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "post_id" UUID NOT NULL,
    "author_id" UUID NOT NULL,
    "body" TEXT NOT NULL,
    "is_accepted" BOOLEAN NOT NULL DEFAULT false,
    "status" "content_status" NOT NULL DEFAULT 'published',
    "comment_count" INTEGER NOT NULL DEFAULT 0,
    "like_count" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "edited_at" TIMESTAMPTZ(3),

    CONSTRAINT "answers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "comments" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "author_id" UUID NOT NULL,
    "target_type" "content_target_type" NOT NULL,
    "target_id" UUID NOT NULL,
    "body" TEXT NOT NULL,
    "status" "content_status" NOT NULL DEFAULT 'published',
    "like_count" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "comments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reactions" (
    "user_id" UUID NOT NULL,
    "target_type" "content_target_type" NOT NULL,
    "target_id" UUID NOT NULL,
    "kind" "reaction_kind" NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reactions_pkey" PRIMARY KEY ("user_id","target_type","target_id","kind")
);

-- CreateTable
CREATE TABLE "tags" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "name" CITEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tags_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "taggings" (
    "tag_id" UUID NOT NULL,
    "target_type" "taggable_type" NOT NULL,
    "target_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "taggings_pkey" PRIMARY KEY ("tag_id","target_type","target_id")
);

-- CreateIndex
CREATE INDEX "posts_type_created_at_idx" ON "posts"("type", "created_at");

-- CreateIndex
CREATE INDEX "posts_created_at_id_idx" ON "posts"("created_at", "id");

-- CreateIndex
CREATE INDEX "posts_author_id_created_at_idx" ON "posts"("author_id", "created_at");

-- CreateIndex
CREATE INDEX "answers_post_id_created_at_idx" ON "answers"("post_id", "created_at");

-- CreateIndex
CREATE INDEX "answers_author_id_created_at_idx" ON "answers"("author_id", "created_at");

-- CreateIndex
CREATE INDEX "comments_target_type_target_id_created_at_idx" ON "comments"("target_type", "target_id", "created_at");

-- CreateIndex
CREATE INDEX "reactions_target_type_target_id_idx" ON "reactions"("target_type", "target_id");

-- CreateIndex
CREATE UNIQUE INDEX "tags_name_key" ON "tags"("name");

-- CreateIndex
CREATE INDEX "taggings_target_type_target_id_idx" ON "taggings"("target_type", "target_id");

-- AddForeignKey
ALTER TABLE "posts" ADD CONSTRAINT "posts_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "answers" ADD CONSTRAINT "answers_post_id_fkey" FOREIGN KEY ("post_id") REFERENCES "posts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "answers" ADD CONSTRAINT "answers_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comments" ADD CONSTRAINT "comments_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reactions" ADD CONSTRAINT "reactions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "taggings" ADD CONSTRAINT "taggings_tag_id_fkey" FOREIGN KEY ("tag_id") REFERENCES "tags"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ---------------------------------------------------------------- hand-written rules (ASCII only, see DECISIONS D2)

-- A question has at most one accepted answer. The service also checks this; the index makes a
-- race between two accept requests impossible.
CREATE UNIQUE INDEX "answers_one_accepted_per_post" ON "answers" ("post_id") WHERE "is_accepted";

ALTER TABLE "posts"
  ADD CONSTRAINT "posts_title_length" CHECK (char_length(btrim("title")) BETWEEN 3 AND 200),
  ADD CONSTRAINT "posts_body_length" CHECK (char_length("body") BETWEEN 1 AND 40000),
  ADD CONSTRAINT "posts_counts_non_negative"
    CHECK ("answer_count" >= 0 AND "comment_count" >= 0 AND "like_count" >= 0);

ALTER TABLE "answers"
  ADD CONSTRAINT "answers_body_length" CHECK (char_length("body") BETWEEN 1 AND 20000),
  ADD CONSTRAINT "answers_counts_non_negative" CHECK ("comment_count" >= 0 AND "like_count" >= 0);

ALTER TABLE "comments"
  ADD CONSTRAINT "comments_body_length" CHECK (char_length("body") BETWEEN 1 AND 2000),
  ADD CONSTRAINT "comments_target_kind" CHECK ("target_type" IN ('post', 'answer')),
  ADD CONSTRAINT "comments_like_count_non_negative" CHECK ("like_count" >= 0);

-- Lower-case latin letters, digits and . + # - (for names like c++, c#, node.js); 1 to 32 characters.
ALTER TABLE "tags"
  ADD CONSTRAINT "tags_name_format" CHECK ("name"::text ~ '^[a-z0-9][a-z0-9.+#-]{0,31}$');
