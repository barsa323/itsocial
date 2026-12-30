# IT платформ

IT инженерүүдийн сүлжээ, программын зах зээл. Платформын нэр шийдэгдээгүй тул `APP_NAME` тохиргооноос уншина.

Одоогийн төлөв: **1-р шат, 6-р алхам** (хурдны хэмжилт, аюулгүй байдал, production-д байршуулах, нөөцлөлт). Шийдвэрүүд [DECISIONS.md](DECISIONS.md) файлд бий.

## Бүтэц

```
apps/
  web/        Next.js вэб (localhost:3000)
  api/        NestJS API (localhost:4000/api/v1, баримт: /api/docs)
  worker/     BullMQ worker: файл шалгах, имэйл, өдөр тутмын цэвэрлэгээ
  backup/     Өгөгдлийн сангийн шифрлэсэн нөөц, сэргээх шалгалт
packages/
  config/     Орчны хувьсагчийг уншиж шалгах
  db/         Prisma schema, migration
  i18n/       Дэлгэцийн бичвэр (src/mn.json)
  scanner/    ClamAV холболт (INSTREAM), файлын төрлийг байтаар шалгах
  storage/    S3 API: түр линк, сан хооронд хуулах, хэшээр шалгаж нийтлэх
  types/      Вэб, API, worker-ийн дундын төрлүүд
  ui/         Товч, карт, шошго, өнгө (theme.css)
infra/        SeaweedFS, ClamAV-ийн эхлүүлэх скрипт
deploy/       Production: Caddy, docker compose, заавар (deploy/README.md)
tools/perf/   Хурдны хэмжилт (docs/PERFORMANCE.md)
Dockerfile    api, worker, web, migrate, backup image
```

## Шаардлага

- Node.js 24 (`.nvmrc`)
- pnpm: `corepack enable` (хувилбар нь `package.json` → `packageManager`)
- Docker Desktop
- Чөлөөтэй диск: дор хаяж 10 ГБ орчим (Docker image, ClamAV-ийн вирусийн сан, Playwright хөтөч)

## Эхлүүлэх

```sh
pnpm install
pnpm setup:env        # .env үүсгэнэ, нууц утгууд санамсаргүй
pnpm infra:up         # PostgreSQL, Redis, SeaweedFS, ClamAV, Mailpit (ClamAV анх 3–6 минут)
pnpm db:deploy        # migration
pnpm dev              # вэб, API, worker
```

| Хаяг                                        | Юу                                                        |
| ------------------------------------------- | --------------------------------------------------------- |
| http://localhost:3000                       | Вэб                                                       |
| http://localhost:4000/api/v1/health         | API-ийн нийтийн төлөв (`ok` / `error`)                    |
| http://localhost:4000/api/v1/health/details | Үйлчилгээ тус бүрийн төлөв (локалд, эсвэл 2FA-тай админд) |
| http://localhost:4000/api/docs              | OpenAPI баримт                                            |
| http://localhost:8025                       | Mailpit: илгээсэн имэйлүүд                                |

## Тест

```sh
pnpm lint && pnpm typecheck
pnpm test               # unit тест, дэд бүтэц шаардахгүй
pnpm test:integration   # жинхэнэ PostgreSQL, S3, Redis, ClamAV (pnpm infra:up хэрэгтэй)
pnpm build && pnpm test:e2e   # Playwright (эхлээд: pnpm --filter @itp/web exec playwright install chromium)
pnpm db:drift           # migration, өгөгдлийн сан, schema.prisma нийцэж буй эсэх
scripts/backup-drill.sh # нөөцлөөд, түр санд сэргээж тулгах (Docker хэрэгтэй)
```

Тест бүр өөрийн санг ашиглана: integration нь `itp_test`, `itp_worker_test`, E2E нь `itp_e2e`, Redis-ийн 14-р сан. Таны `pnpm dev`-ийн өгөгдөлд хүрэхгүй. E2E өөрийн серверүүдийг асаадаг тул эхлээд `pnpm dev`-ийг зогсооно. Энэ компьютер дээр санах ой хүрэлцдэггүй тул `pnpm --filter @itp/web exec playwright test --workers=2` гэж ажиллуулна (DECISIONS.md, H14).

Windows дээр `apps/api/test/auth.int.spec.ts`-ийн тест хийх процесс заримдаа `0xC0000409` кодоор унадаг. Linux дээр унадаггүй (DECISIONS.md, M10). Тэгвэл дахин ажиллуулна.

## Production-д байршуулах

Заавар: [deploy/README.md](deploy/README.md). Анх суулгах, шинэчлэх, нөөцлөх, нөөцөөс сэргээх, хяналт, мөн production stack-ийг өөрийн компьютер дээр турших.

## Үнэгүй туршилтын сервер (GitHub Codespaces)

Өөрийн компьютерийг асаахгүйгээр бүх сайтыг GitHub-ийн түр сервер дээр ажиллуулна:

1. GitHub дээр **Code → Codespaces → Create codespace on main**. 4 цөмт машин сонгоно.
2. Доод талын терминалд бэлдэж эхэлнэ. Дуусахад сайтын хаяг, туршилтын 3 бүртгэл (санамсаргүй нууц үгтэй) гарна.
3. Терминалд "өөрөө сонгоно уу" гэж гарвал **PORTS** хэсэгт 8080, 8081 дээр баруун товч → **Port Visibility → Public**. 8025 (имэйл) **Private хэвээр** үлдэнэ: бүх хүний баталгаажуулах холбоос тэнд байгаа.

- Имэйл жинхэнэ хаяг руу очихгүй, 8025 дээр л харагдана. Гадны хүнд туршилтын бүртгэлээс өгнө.
- Ашиглахгүй 30 минут болоход унтарна. Дахин нээхэд өгөгдөл хэвээр. Codespace-ийг устгавал өгөгдөл мөн устана.
- **Жинхэнэ хүний хувийн мэдээлэл оруулахгүй.** Production биш: [deploy/README.md](deploy/README.md).
- Дахин асаах: `bash .devcontainer/start.sh`.

## Хурд

Хэмжилт, командууд: [docs/PERFORMANCE.md](docs/PERFORMANCE.md).

## Анхны админ

Бүртгүүлж, имэйлээ баталгаажуулсны дараа серверт:

```sh
pnpm --filter @itp/api build
pnpm --filter @itp/api admin:grant <имэйл> "<шалтгаан>"
```

Дараа нь тэр хэрэглэгч `/settings/security`-д 2FA асаана. 2FA-гүй бол админы хаягууд ажиллахгүй.

## Google-ээр нэвтрэх

Түлхүүр оруулах хүртэл "Google-ээр үргэлжлүүлэх" товч харагдахгүй, имэйл, нууц үгээр бүртгүүлэх нь хэвээр ажиллана.

1. https://console.cloud.google.com дээр төсөл үүсгэнэ.
2. **Google Auth Platform** (эсвэл OAuth consent screen) хэсэгт платформын нэр, холбоо барих имэйлээ бичиж, **External** сонгоно. Туршилтын (Testing) үед **Test users**-д нэвтрэх Gmail хаягуудаа нэмнэ.
3. **Clients → Create client → Web application** сонгоно. **Authorized redirect URIs**-д яг дараахыг бичнэ:
   - локал: `http://localhost:3000/api/v1/auth/google/callback`
   - production: `https://<домэйн>/api/v1/auth/google/callback`
4. Гарсан хоёр утгыг `.env` файлд бичнэ (production-д `deploy/.env`): `GOOGLE_CLIENT_ID=...`, `GOOGLE_CLIENT_SECRET=...`. Secret-ийг хэнд ч бүү илгээ, git-д бүү оруул.
5. `pnpm dev`-ийг дахин эхлүүлнэ.

Дүрмүүд: DECISIONS.md, G1–G8.

## Программ нийтлэх урсгал

1. Хөгжүүлэгч `/publish`-д программ, хувилбар үүсгээд файлаа хуулна. Файл API-аар дамжихгүй, хаалттай сан руу шууд очно.
2. "Нийтлэх" дарахад worker файлыг ClamAV-аар шалгаж, SHA-256-г нь хадгална. Файлыг хэзээ ч ажиллуулахгүй, задлахгүй.
3. Цэвэр бол worker яг шалгасан байтыг нийтийн сан руу хуулж, хувилбарыг өөрөө нийтэлнэ. `REVIEW_ALL_VERSIONS=true` бол эхлээд модератор `/admin/review`-д зөвшөөрнө (2FA шаардлагатай).
4. Гишүүд `/apps/<slug>`-ээс 5 минутын линкээр татна.

Worker ажиллахгүй бол файл "Вирус шалгаж байна" төлөвт үлдэж, 60 минутын дараа "Шалгалт амжилтгүй" болно. Дараа нь дахин шалгуулж болно.

### GitHub холбоос

Файл хуулахын оронд GitHub төслийн холбоос тавьж болно. Шууд нийтлэгдэнэ. Хүмүүс товчоор GitHub руу орж, өөрсдөө шалгаад татна. **Манай сайт үүнийг шалгахгүй** бөгөөд хуудсанд ил бичнэ. Дүрэм, эрсдэл: `DECISIONS.md` GH1–GH6.

## Нийтлэлийн зураг

1. Нийтлэл бичих хуудсанд "Зураг нэмэх"-ээр 4 хүртэл зураг сонгоно (JPEG, PNG, WebP, GIF, тус бүр 10 МБ хүртэл). Зураг хаалттай сан руу шууд хуулагдана.
2. Worker ClamAV-аар шалгаж, зургийг дахин кодолж EXIF, GPS мэдээллийг арилгана, хэт томыг 2048 px болгож багасгана. Засварлагч дээр "Бэлэн" гэж гарна.
3. Нийтэлсний дараа зураг нийтлэлийн жагсаалт, нийтлэлийн хуудсанд гарна. Дарахад томоор харагдана.

Worker ажиллахгүй бол зураг "Шалгаж байна" хэвээр, бусдад харагдахгүй. 60 минутын дараа "Шалгаж чадсангүй" болно. Дэлгэрэнгүйг DECISIONS.md-ийн Z1–Z10-аас үзнэ үү.

## Гомдол ба модерац

1. Гишүүн нийтлэл, хариулт, сэтгэгдэл, программ эсвэл хэрэглэгчийн хуудсан дээрх "Гомдол мэдээлэх"-ийг дарна. Гомдол өөрөө юу ч өөрчлөхгүй.
2. Модератор `/admin` (2FA шаардлагатай) → "Гомдол"-оос нууж, сэргээж, программыг нууж, татахыг түр хааж, дахин вирус шалгуулж, хувилбарыг бүр мөсөн буулгаж эсвэл бүртгэл хааж болно. Үйлдэл бүрт шалтгаан бичнэ.
3. Гомдлыг "Үндэслэлтэй" эсвэл "Үндэслэлгүй" гэж хаана. Гомдол гаргагч, эзэн хоёр сайт доторх мэдэгдэл авна.
4. Бүх үйлдэл "Бүртгэл" табд (`audit_logs`) үлдэнэ. Засах, устгах API байхгүй.

## Migration нэмэх

```sh
# packages/db/prisma/schema.prisma-г засаад:
pnpm db:migrate -- --name <тайлбар>
```

Migration файлд зөвхөн ASCII тэмдэгт бичнэ (DECISIONS.md, D2). Үүсгэсэн SQL-ийг уншаад, дараа нь `pnpm db:drift` ажиллуулна. Гараар бичсэн SQL (хайлтын функц, багана, index) буцаагдаагүй эсэхийг шалгана (H11).
