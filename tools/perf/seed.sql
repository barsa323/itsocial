-- Load-test data for the separate itp_perf database ONLY (tools/perf/prepare.mjs).
-- Never run it against a real database: these are made-up accounts and content (A8: test data
-- stays local). Volumes are 10-100 times the stage-1 goal (100 active users, 30 apps), so the
-- measurements show headroom, not a best case.
-- The password hash of every account comes from the session setting perf.password_hash.

SELECT setseed(0.42);

CREATE TEMP TABLE vocab AS
SELECT ARRAY[
  'докер', 'кубернетес', 'postgres', 'react', 'next.js', 'typescript', 'сервер', 'өгөгдлийн',
  'сан', 'хайлт', 'алдаа', 'шийдэл', 'хурд', 'аюулгүй', 'байдал', 'нэвтрэлт', 'api', 'кэш',
  'redis', 'linux', 'windows', 'программ', 'хөгжүүлэгч', 'тест', 'автомат', 'deploy', 'монгол',
  'вэб', 'апп', 'гар', 'утас', 'flutter', 'python', 'go', 'rust', 'java', 'kotlin', 'swift',
  'алгоритм', 'бүтэц', 'загвар', 'сүлжээ', 'серверийн', 'тохиргоо', 'лог', 'мониторинг', 'нөөц',
  'сэргээх', 'шилжүүлэх', 'шинэчлэл', 'докерийг', 'серверт', 'алдааг', 'хайлтыг', 'кодыг'
] AS words;

CREATE FUNCTION pg_temp.phrase(n int) RETURNS text LANGUAGE sql VOLATILE AS $$
  SELECT string_agg(v.words[1 + floor(random() * array_length(v.words, 1))::int], ' ')
  FROM vocab v, generate_series(1, n)
$$;

-- 5,000 accounts with profiles. 60 of them are developers who own the apps.
INSERT INTO users (id, email, username, password_hash, status, email_verified_at, created_at, updated_at)
SELECT uuidv7(), format('perf%s@example.invalid', g), format('perf_user_%s', g),
       current_setting('perf.password_hash'),
       CASE WHEN g % 250 = 0 THEN 'suspended'::user_status ELSE 'active'::user_status END,
       now() - interval '400 days', now() - (random() * interval '400 days'), now()
FROM generate_series(1::bigint, 5000) g;

INSERT INTO profiles (user_id, display_name, bio, skills, github_url, updated_at)
SELECT id, initcap(pg_temp.phrase(2)), pg_temp.phrase(20), ARRAY['typescript', 'postgres', 'docker'],
       NULL, now()
FROM users WHERE username LIKE 'perf_user_%';

CREATE TEMP TABLE perf_users AS
SELECT id, row_number() OVER (ORDER BY username) AS n FROM users WHERE username LIKE 'perf_user_%';
CREATE INDEX ON perf_users (n);

INSERT INTO user_roles (user_id, role)
SELECT id, 'developer'::role FROM perf_users WHERE n <= 60;

-- 300 tags.
INSERT INTO tags (id, name, created_at)
SELECT uuidv7(), format('tag%s', g), now() - interval '400 days' FROM generate_series(1, 300) g;
CREATE TEMP TABLE perf_tags AS SELECT id, row_number() OVER (ORDER BY name) AS n FROM tags;

-- 50,000 posts over the last year: 40% questions. 2% deleted or hidden.
INSERT INTO posts (id, author_id, type, title, body, excerpt, status, created_at, updated_at)
SELECT uuidv7(), u.id,
       (ARRAY['question', 'question', 'blog', 'news', 'snippet'])[(1 + g % 5)::int]::post_type,
       initcap(pg_temp.phrase(6)), b.body, left(b.body, 280),
       CASE WHEN g % 100 = 0 THEN 'deleted'::content_status
            WHEN g % 100 = 1 THEN 'removed'::content_status
            ELSE 'published'::content_status END,
       now() - (random() * interval '365 days'), now()
FROM generate_series(1::bigint, 50000) g
CROSS JOIN LATERAL (SELECT pg_temp.phrase((60 + g % 140)::int) AS body) b
JOIN perf_users u ON u.n = 1 + (g * 7919) % 5000;

CREATE TEMP TABLE perf_questions AS
SELECT id, created_at, row_number() OVER (ORDER BY id) AS n FROM posts WHERE type = 'question';
CREATE INDEX ON perf_questions (n);
CREATE TEMP TABLE perf_posts AS
SELECT id, row_number() OVER (ORDER BY id) AS n FROM posts;
CREATE INDEX ON perf_posts (n);

-- 100,000 answers to questions.
INSERT INTO answers (id, post_id, author_id, body, created_at, updated_at)
SELECT uuidv7(), q.id, u.id, pg_temp.phrase(40), q.created_at + interval '1 hour', now()
FROM generate_series(1::bigint, 100000) g
JOIN perf_questions q ON q.n = 1 + (g * 31) % (SELECT count(*) FROM perf_questions)
JOIN perf_users u ON u.n = 1 + (g * 104729) % 5000;

-- A third of the questions have an accepted answer.
UPDATE answers a SET is_accepted = true
FROM (SELECT DISTINCT ON (post_id) id FROM answers ORDER BY post_id, id) first
WHERE a.id = first.id AND (hashtext(a.post_id::text) % 3) = 0;

-- 150,000 comments on posts and answers.
INSERT INTO comments (id, author_id, target_type, target_id, body, created_at)
SELECT uuidv7(), u.id, 'post', p.id, pg_temp.phrase(12), now() - (random() * interval '300 days')
FROM generate_series(1::bigint, 100000) g
JOIN perf_posts p ON p.n = 1 + (g * 17) % 50000
JOIN perf_users u ON u.n = 1 + (g * 7) % 5000;
INSERT INTO comments (id, author_id, target_type, target_id, body, created_at)
SELECT uuidv7(), u.id, 'answer', a.id, pg_temp.phrase(12), now() - (random() * interval '300 days')
FROM (SELECT id, row_number() OVER (ORDER BY id) AS n FROM answers) a
JOIN perf_users u ON u.n = 1 + (a.n * 13) % 5000
WHERE a.n % 2 = 0;

-- About 300,000 likes on posts (random pairs; repeats are skipped).
INSERT INTO reactions (user_id, target_type, target_id, kind, created_at)
SELECT u.id, 'post', p.id, 'like', now() - (random() * interval '300 days')
FROM (
  SELECT 1 + floor(random() * 50000)::bigint AS pn, 1 + floor(random() * 5000)::bigint AS un
  FROM generate_series(1, 300000)
) r
JOIN perf_posts p ON p.n = r.pn
JOIN perf_users u ON u.n = r.un
ON CONFLICT DO NOTHING;

-- Counters as the API keeps them.
UPDATE posts p SET answer_count = c.n
FROM (SELECT post_id, count(*) n FROM answers WHERE status = 'published' GROUP BY post_id) c
WHERE p.id = c.post_id;
UPDATE posts p SET comment_count = c.n
FROM (SELECT target_id, count(*) n FROM comments WHERE target_type = 'post' GROUP BY target_id) c
WHERE p.id = c.target_id;
UPDATE answers a SET comment_count = c.n
FROM (SELECT target_id, count(*) n FROM comments WHERE target_type = 'answer' GROUP BY target_id) c
WHERE a.id = c.target_id;
UPDATE posts p SET like_count = c.n
FROM (SELECT target_id, count(*) n FROM reactions WHERE target_type = 'post' GROUP BY target_id) c
WHERE p.id = c.target_id;

-- About 2.5 tags per post.
INSERT INTO taggings (tag_id, target_type, target_id, created_at)
SELECT t.id, 'post', p.id, now()
FROM perf_posts p
CROSS JOIN LATERAL generate_series(1, 1 + (p.n % 4)) k
JOIN perf_tags t ON t.n = 1 + ((p.n * 37 + k * 101) % 300)
ON CONFLICT DO NOTHING;

-- Follows: people and tags.
INSERT INTO follows (follower_id, target_type, target_id, created_at)
SELECT a.id, 'user', b.id, now()
FROM perf_users a
CROSS JOIN LATERAL generate_series(1, 10) k
JOIN perf_users b ON b.n = 1 + ((a.n * 53 + k * 997) % 5000)
WHERE a.id <> b.id
ON CONFLICT DO NOTHING;
INSERT INTO follows (follower_id, target_type, target_id, created_at)
SELECT a.id, 'tag', t.id, now()
FROM perf_users a
CROSS JOIN LATERAL generate_series(1, 3) k
JOIN perf_tags t ON t.n = 1 + ((a.n * 19 + k * 89) % 300)
ON CONFLICT DO NOTHING;

-- 1,000 published apps, each with two published versions and one or two clean files.
INSERT INTO apps (id, owner_id, slug, name, summary, description, category, status, created_at, updated_at, published_at)
SELECT uuidv7(), u.id, format('perf-app-%s', g), initcap(pg_temp.phrase(2)),
       pg_temp.phrase(8), pg_temp.phrase(120),
       (ARRAY['developer-tools', 'productivity', 'education', 'business', 'multimedia', 'games',
              'security', 'utilities', 'other'])[(1 + g % 9)::int],
       'published', now() - interval '200 days', now(), now() - (random() * interval '200 days')
FROM generate_series(1::bigint, 1000) g
JOIN perf_users u ON u.n = 1 + g % 60;

INSERT INTO app_versions (id, app_id, version, changelog, scan_status, submitted_at, reviewed_at, published_at, created_at)
SELECT uuidv7(), a.id, v.version, pg_temp.phrase(15), 'published',
       a.published_at, a.published_at, a.published_at + v.k * interval '1 day', a.published_at
FROM apps a
CROSS JOIN LATERAL (VALUES (1, '1.0.0'), (2, '1.1.0')) v(k, version)
WHERE a.slug LIKE 'perf-app-%';

WITH planned AS (
  -- uuidv7() in a CTE's select list is evaluated for every row.
  SELECT v.id AS version_id, v.version, v.published_at, p.platform, p.ext, uuidv7() AS file_id
  FROM app_versions v
  JOIN apps a ON a.id = v.app_id AND a.slug LIKE 'perf-app-%'
  CROSS JOIN (VALUES ('windows', 'zip'), ('linux', 'deb')) p(platform, ext)
  WHERE p.platform = 'windows' OR hashtext(v.id::text) % 2 = 0
)
INSERT INTO app_files (id, version_id, storage_key, public_key, file_name, file_type, size, sha256, platform, scan_status, scanned_at, created_at)
SELECT file_id, version_id, format('versions/%s/%s', version_id, file_id), format('files/%s', file_id),
       format('tool-%s.%s', version, ext), ext, 1048576 + (random() * 50000000)::bigint,
       encode(sha256(file_id::text::bytea), 'hex'), platform::file_platform, 'clean',
       published_at, published_at
FROM planned;

-- 100,000 downloads by members.
INSERT INTO downloads (id, file_id, user_id, created_at)
SELECT uuidv7(), f.id, u.id, now() - (random() * interval '200 days')
FROM generate_series(1::bigint, 100000) g
JOIN (SELECT id, row_number() OVER (ORDER BY id) AS n FROM app_files) f
  ON f.n = 1 + (g * 7) % (SELECT count(*) FROM app_files)
JOIN perf_users u ON u.n = 1 + (g * 3) % 5000;

-- 200,000 notifications, half of them read.
INSERT INTO notifications (id, user_id, kind, actor_id, target_type, target_id, data, read_at, created_at)
SELECT uuidv7(), u.id, 'answer_created', a.id, 'post', p.id,
       jsonb_build_object('title', 'Мэдэгдлийн гарчиг'),
       CASE WHEN g % 2 = 0 THEN now() - interval '1 day' END,
       now() - (random() * interval '120 days')
FROM generate_series(1::bigint, 200000) g
JOIN perf_users u ON u.n = 1 + g % 5000
JOIN perf_users a ON a.n = 1 + (g * 7) % 5000
JOIN perf_posts p ON p.n = 1 + (g * 13) % 50000;

ANALYZE;
