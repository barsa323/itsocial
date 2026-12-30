#!/bin/sh
# SeaweedFS-ийг S3 нийцтэй сан болгон асаана.
# Нэвтрэх түлхүүрийг .env-ээс авч, контейнер дотор түр тохиргооны файл болгоно.
set -eu

: "${S3_ACCESS_KEY_ID:?S3_ACCESS_KEY_ID is required}"
: "${S3_SECRET_ACCESS_KEY:?S3_SECRET_ACCESS_KEY is required}"
: "${S3_BUCKET_QUARANTINE:?S3_BUCKET_QUARANTINE is required}"
: "${S3_BUCKET_PUBLIC:?S3_BUCKET_PUBLIC is required}"
: "${S3_ALLOWED_ORIGINS:?S3_ALLOWED_ORIGINS is required}"

config=/tmp/s3.json
umask 077
cat > "$config" <<JSON
{
  "identities": [
    {
      "name": "app",
      "credentials": [
        { "accessKey": "${S3_ACCESS_KEY_ID}", "secretKey": "${S3_SECRET_ACCESS_KEY}" }
      ],
      "actions": ["Admin", "Read", "Write", "List", "Tagging"]
    }
  ]
}
JSON

# Нэргүй (anonymous) хэрэглэгч тодорхойлоогүй тул гарын үсэггүй хүсэлт бүр татгалзагдана.
exec weed mini \
  -dir=/data \
  -ip.bind=0.0.0.0 \
  -s3.port=8333 \
  -s3.config="$config" \
  -s3.allowedOrigins="$S3_ALLOWED_ORIGINS" \
  -bucket="${S3_BUCKET_QUARANTINE},${S3_BUCKET_PUBLIC}" \
  -s3.autoCreateBucket=false \
  -admin.ui=false
