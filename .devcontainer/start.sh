#!/usr/bin/env bash
# Starts the whole site in a GitHub Codespace and prints its public address and test accounts.
# Safe to run again. DEMO_SITE_HOST and DEMO_FILES_HOST replace the codespace's own names when
# this is tried on another computer.
set -euo pipefail
cd "$(dirname "$0")/.."

if [ -n "${CODESPACE_NAME:-}" ]; then
  domain="${GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN:-app.github.dev}"
  DEMO_SITE_HOST="${CODESPACE_NAME}-8080.${domain}"
  DEMO_FILES_HOST="${CODESPACE_NAME}-8081.${domain}"
fi
: "${DEMO_SITE_HOST:?run this in a GitHub Codespace}" "${DEMO_FILES_HOST:?run this in a GitHub Codespace}"

env_file=deploy/.env.demo
if [ ! -f "$env_file" ]; then
  node deploy/make-env.mjs --demo --domain "$DEMO_SITE_HOST" --files-domain "$DEMO_FILES_HOST"
fi

echo "Сайтыг бэлдэж байна. Анх удаа 10-20 минут болж магадгүй, энэ цонхыг бүү хаагаарай."
docker compose -f deploy/compose.prod.yml -f deploy/compose.demo.yml --env-file "$env_file" \
  up -d --build --wait --wait-timeout 1800

node deploy/demo-accounts.mjs

if [ -n "${CODESPACE_NAME:-}" ]; then
  if ! gh codespace ports visibility 8080:public 8081:public -c "$CODESPACE_NAME"; then
    echo
    echo "!! Доорх PORTS хэсэгт 8080, 8081 дээр баруун товч дарж,"
    echo "   Port Visibility -> Public гэж өөрөө сонгоно уу. 8025-ыг Private хэвээр үлдээнэ."
  fi
fi

echo
echo "Сайт бэлэн: https://${DEMO_SITE_HOST}"
echo "Ирсэн имэйл (зөвхөн танд): PORTS хэсгийн 8025"
