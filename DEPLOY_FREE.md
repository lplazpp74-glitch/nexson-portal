# Бесплатный и долговечный запуск Nexson Portal

Портал написан на чистом Node.js (0 внешних зависимостей) и запускается за секунду.

## Локальный запуск прямо сейчас
```powershell
cd C:\Users\кочкоч\Desktop\NexonSRC\portal
node server.mjs
```
Откроется на `http://localhost:3000`.
- Владелец UID 1 по умолчанию: `lplazpp74` / `nexson1234` (можно поменять в `.env`).
- Пароль админки по умолчанию: `nexson-admin` (можно поменять в `.env`).

## Бесплатный постоянный хостинг (без привязки телефона)

### Вариант 1: Render.com (Free Web Service + бесплатный HTTPS)
1. Создай бесплатный репозиторий на GitHub (регистрация только по почте) и залей туда папку `portal/`.
2. Зайди на https://render.com через GitHub → **New → Web Service** → выбери репозиторий (или Blueprint по `render.yaml`).
3. Укажи переменные окружения `ADMIN_PASSWORD`, `SESSION_SECRET`, `OWNER_USERNAME`, `OWNER_PASSWORD`, `PUBLIC_URL`.
4. Получишь постоянный адрес вида `https://nexson-portal.onrender.com`.

### Вариант 2: Koyeb (Free Tier, без телефона)
1. Зайди на https://www.koyeb.com через GitHub → **Create Service → GitHub** → выбери репозиторий с `Dockerfile`.
2. Добавь те же переменные окружения и получишь постоянный URL `https://...koyeb.app`.

### Где хранить большие файлы (300 МБ ZIP и `.exe` лаунчера) бесплатно навсегда?
- **GitHub Releases** — бесплатно навсегда, до **2 ГБ на файл**, безлимитный трафик.
- Загружаешь `nexon-client-release.zip` и `NexonLauncher.exe` в Release → копируешь прямую ссылку → вставляешь в админке `/admin` → «Обновления» → **«Прямая ссылка до 3 ГБ»**.
- Небольшие патчи (9 МБ `nexon-patch-update.zip`) можно загружать прямо в админке напрямую.
