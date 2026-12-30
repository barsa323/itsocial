# Production-д байршуулах

Нэг Linux сервер дээр Docker Compose-оор ажиллана. Hosting, имэйлийн үйлчилгээг эзэн хараахан сонгоогүй (DECISIONS H1). Энэ заавар аль ч VPS дээр ажиллана.

## Бүтэц

| Сервис                                     | Үүрэг                                                                          | Гаднаас хандах |
| ------------------------------------------ | ------------------------------------------------------------------------------ | -------------- |
| `caddy`                                    | HTTPS (Let's Encrypt), `/api/v1` → API, бусад → вэб, татах домэйн → файлын сан | 80, 443        |
| `web`                                      | Next.js                                                                        | үгүй           |
| `api`                                      | NestJS                                                                         | үгүй           |
| `worker`                                   | Вирус шалгалт, нийтлэх, имэйл, шөнийн цэвэрлэгээ                               | үгүй           |
| `migrate`                                  | Migration хийгээд зогсоно. API, worker үүний дараа асна                        | үгүй           |
| `backup`                                   | Өгөгдлийн санг өдөр бүр шифрлэж өөр газар хуулна                               | үгүй           |
| `postgres`, `redis`, `seaweedfs`, `clamav` | Өгөгдөл, дараалал, файл, антивирус                                             | үгүй           |

Файлыг тусдаа домэйноос (`files.<домэйн>`) өгнө. Хортой файл үндсэн сайтын cookie-д хүрэхгүй. Cookie зөвхөн үндсэн домэйнд очно (`AUTH_COOKIE_DOMAIN` хоосон).

## Серверийн шаардлага

- 4 vCPU, 8 ГБ RAM, 80 ГБ-аас дээш диск. ClamAV ганцаараа 2–3 ГБ RAM иддэг.
- Ubuntu 24.04 эсвэл Debian 12, Docker Engine, Compose v2.
- DNS: `<домэйн>` ба `files.<домэйн>` хоёулаа серверийн IP рүү заана.
- Галт хана: зөвхөн 22, 80, 443 нээлттэй.

## Анх суулгах

```bash
git clone <repository> itp && cd itp
# Нууц утгууд сервер дээр санамсаргүйгээр үүснэ, хэзээ ч git-д орохгүй
node deploy/make-env.mjs --app-name "<Платформын нэр>" --domain <домэйн> --acme-email <имэйл>
nano deploy/.env     # SMTP_* (сонгосон имэйлийн үйлчилгээ), BACKUP_* (доор)
docker compose -f deploy/compose.prod.yml --env-file deploy/.env up -d --build --wait
```

ClamAV анх асахдаа вирусийн мэдээллийн сангаа 5–6 минут татна. Тэр хооронд шалгалт `scan_failed` болно, хэзээ ч "цэвэр" болохгүй.

Анхны админыг томилох (Z13):

```bash
docker compose -f deploy/compose.prod.yml --env-file deploy/.env exec api \
  node dist/cli/grant-platform-admin.js <имэйл> "<шалтгаан>"
```

## Шинэ хувилбар гаргах

```bash
git pull
docker compose -f deploy/compose.prod.yml --env-file deploy/.env up -d --build --wait
```

`migrate` эхэлж ажиллана. Migration амжилтгүй бол API, worker хуучин хувилбараараа үлдэнэ.

## Нөөцлөлт

`backup` сервис өдөр бүр 02:00-д (Улаанбаатарын цагаар) дараах ажлыг хийнэ:

1. `pg_dump`-ийг нэг snapshot-оор авна. Хүснэгт бүрийн мөрийн тоог тэр snapshot-оос тоолно.
2. [age](https://age-encryption.org) public key-ээр шифрлэнэ. Private key сервер дээр байх албагүй.
3. Өөр үйлчилгээ үзүүлэгчийн S3 сан руу хуулна. Хуулбар бүрийн хажууд SHA-256, мөрийн тоо, migration-ы жагсаалт бүхий manifest хадгална.

Нөөцлөлтийг тохируулах:

```bash
# Өөрийн компьютер дээр (серверт биш): түлхүүрийн хос үүсгэнэ
age-keygen -o itp-backup-key.txt     # "Public key: age1..." гэж хэвлэнэ
```

Энэ `itp-backup-key.txt` файлгүйгээр нөөцийг сэргээх боломжгүй. Хоёр өөр газар хадгална уу.

`deploy/.env` дотор:

- `BACKUP_AGE_RECIPIENT=age1...`
- `BACKUP_S3_ENDPOINT`, `BACKUP_S3_REGION`, `BACKUP_S3_BUCKET`
- `BACKUP_S3_ACCESS_KEY_ID`, `BACKUP_S3_SECRET_ACCESS_KEY`. Энэ түлхүүр зөвхөн тэр bucket-д бичих эрхтэй байна.

Сар бүрийн сэргээх шалгалт:

- **Автомат:** private key-ийг `deploy/backup-key/key.txt` болгон серверт тавьж, `deploy/.env`-д `BACKUP_AGE_IDENTITY_FILE=/run/backup-key/key.txt` гэж бичнэ. Сарын 1-нд нөөцийг түр санд сэргээж, хүснэгт бүрийн мөрийн тоо болон migration-ыг тулгаад, түр санг устгана.
- **Гараар (түлхүүр серверт байнга байхгүй бол):** сар бүр түлхүүрийг дээрх байдлаар түр тавьж `restore-check`-ийг ажиллуулаад, дараа нь `deploy/backup-key/key.txt`-ийг устгана. Түлхүүр байхгүй үед хуваарьт шалгалт `restore-check.skipped` гэж бичээд алгасна.

Гараар ажиллуулах тушаалууд:

```bash
C="docker compose -f deploy/compose.prod.yml --env-file deploy/.env"
$C exec backup node dist/main.js backup          # одоо нөөцлөх
$C exec backup node dist/main.js restore-check   # сүүлийн нөөцийг түр санд сэргээж шалгах
$C logs backup | grep -E 'backup.done|backup.failed|restore-check|"error"'
```

`restore-check` нь татсан файлын SHA-256 болон хэмжээг manifest-тэй тулгана. Файл гэмтсэн эсвэл өөрчлөгдсөн бол сэргээхээс өмнө зогсоно.

### Өгөгдлийн санг нөөцөөс бүрэн сэргээх (осол гарсан үед)

`fetch-dump` нь нөөцийг татаж, SHA-256-г manifest-тэй тулгасны дараа л шифртэй файлыг stdout руу бичнэ. Шифрийг тайлахад private key хэрэгтэй.

```bash
C="docker compose -f deploy/compose.prod.yml --env-file deploy/.env"
$C stop api worker web backup
$C run --rm -T backup node dist/main.js show-manifest              # сүүлийн нөөц (эсвэл: show-manifest <manifest key>)
$C run --rm -T backup node dist/main.js fetch-dump > itp.dump.age   # эсвэл: fetch-dump <manifest key>

# Шифр тайлах: түлхүүр хадгалсан компьютер дээр (itp.dump.age-ийг тийш хуулж, itp.dump-ийг буцааж хуулна)
age --decrypt --identity itp-backup-key.txt itp.dump.age > itp.dump

$C exec -T postgres sh -c 'dropdb -U "$POSTGRES_USER" --force "$POSTGRES_DB" && createdb -U "$POSTGRES_USER" "$POSTGRES_DB"'
$C exec -T postgres sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --no-owner --exit-on-error' < itp.dump
$C up -d --wait
rm itp.dump itp.dump.age    # хэрэглэгчдийн өгөгдөл шифргүй байгаа тул заавал устгана
```

Түлхүүр серверт тавигдсан бол татах, тайлах, сэргээх алхмыг нэг дор, файл үүсгэлгүй хийж болно:

```bash
$C run --rm -T backup node dist/main.js fetch-dump \
  | $C run --rm -T backup age --decrypt --identity /run/backup-key/key.txt \
  | $C exec -T postgres sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --no-owner --exit-on-error'
```

Сэргээсний дараа `https://<домэйн>/api/v1/health`, нэвтрэлт, программын хуудсыг шалгана.

Файлын сан (`seaweedfs-data` volume) энэ нөөцөд ордоггүй. Hosting сонгосны дараа диск эсвэл volume-ийн snapshot-оор нөөцөлнө (DECISIONS H6).

## Хяналт

- `https://<домэйн>/api/v1/health` нь `{"status":"ok"}` буцаана. Гадны uptime хяналтыг энэ хаяг руу тавина.
- `docker compose ... ps`: бүх сервис `healthy` төлөвтэй байна.
- `docker compose ... logs worker | grep failed`, `logs backup | grep failed`

## Локал компьютер дээр production stack-ийг турших

```bash
node deploy/make-env.mjs --local-test
docker compose -f deploy/compose.prod.yml -f deploy/compose.test.yml --env-file deploy/.env.localtest up -d --build --wait
# https://localhost:8443 (Caddy өөрийн сертификат олгоно), файл: https://files.localhost:8443
```

`compose.test.yml` нь өгөгдлийн сан, Redis-ийг 127.0.0.1 дээр нээж, имэйлийг хөгжүүлэлтийн Mailpit руу илгээнэ. **Сервер дээр хэзээ ч бүү ашигла.**

Бүх E2E тестийг энэ stack дээр (Caddy, HTTPS, тусдаа файлын домэйнтой) ажиллуулах. Хөгжүүлэлтийн Mailpit асаалттай байх ёстой:

```bash
E=deploy/.env.localtest; v() { grep "^$1=" $E | cut -d= -f2- | tr -d '"'; }
cd apps/web && WEB_ORIGIN=https://localhost:8443 API_URL=https://localhost:8443 \
  S3_PUBLIC_ENDPOINT=https://files.localhost:8443 MAILPIT_URL=http://localhost:8025 \
  EXPECT_HEALTHY=1 NODE_TLS_REJECT_UNAUTHORIZED=0 APP_NAME="$(v APP_NAME)" \
  DATABASE_URL="postgresql://itp:$(v POSTGRES_PASSWORD)@localhost:15432/itp" \
  REDIS_URL="redis://:$(v REDIS_PASSWORD)@localhost:16379" \
  pnpm exec playwright test --config playwright.deploy.config.ts --workers=1
```

Зочны IP хаяг API-д хүрч буйг шалгах (DECISIONS H5). Caddy-ийн ард тест өөрөө хаяг илгээж чадахгүй тул гараар шалгана. Тэгэхдээ Caddy-ийн контейнер дотроос вэб рүү шууд хандана:

```bash
C="docker compose -f deploy/compose.prod.yml -f deploy/compose.test.yml --env-file deploy/.env.localtest"
$C exec -T caddy sh -c 'n=0; for i in $(seq 1 75); do wget -q -O - --header "X-Forwarded-For: 10.8.0.1" "http://web:3000/search?q=zq$i" | grep -qF "«zq$i»" && n=$((n+1)); done; echo "$n of 75"'
# 60 of 75 гарвал зөв: нэг хаягийн хязгаар минутад 60. Хаягийг давталт бүрт өөрчилбөл 75 of 75.
```
