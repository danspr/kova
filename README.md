# Kova

Kova is an installable Progressive Web App (PWA) for personal finance in **Indonesian Rupiah (IDR)**, backed by Express and a local SQLite database.

## Core Features

- **Subscriptions & Background Reminders**: Track recurring IDR subscriptions, billing cycles (`weekly`, `monthly`, `yearly`), reminder lead days, renewal payment logging, and background reminder checks on both the server and the PWA Service Worker.
- **Wishlist & Budget Allocation**: Plan target product purchases against a monthly IDR budget pool, allocate funds incrementally, and convert ready items into purchases.
- **Borrowed-Account Purchases & Multi-Payment Tracking**: Record products bought by borrowing from a funding account (e.g., savings reserve, credit card, PayLater, personal loan) and track partial/installment repayments until fully paid.
- **Local Admin & User Management**: Public sign-up is disabled; a default local admin manages user accounts (register users, reset passwords, remove users) while each user's ledger data remains isolated.
- **Installable PWA**: Works standalone on desktop and mobile with offline shell support and background reminder scheduling.

## Tech Stack

- **Frontend**: React 19, TypeScript, Vite, Tailwind CSS v4, Lucide Icons, Workbox (`vite-plugin-pwa`)
- **Backend**: Node.js 22+, Express, SQLite (`better-sqlite3` stored in `data/kova.db`)

---

## Configuration (`.env`)

Copy `.env.example` to `.env` before running locally or with Docker:

```bash
cp .env.example .env
```

Available environment variables:

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `3000` | Custom HTTP port for the Kova server and Docker host/container port mapping. |
| `ADMIN_USERNAME` | `admin` | Username for the default local admin account. |
| `ADMIN_PASSWORD` | _(empty)_ | Password for the default local admin account. When set, Kova provisions this admin on startup and disables the first-run setup form. |
| `APP_URL` | — | Optional public URL where Kova is hosted. |
| `GEMINI_API_KEY` | — | Optional Gemini API key if enabling AI integrations. |

> **Security Note**: Never commit `.env` with real passwords or secrets. When `ADMIN_PASSWORD` is left unset in preview, complete the one-time **Setup Default Local Admin** form on first launch.

---

## Running with Docker (Custom Port via `.env`)

### Option 1: Docker Compose (Recommended)

1. Create and edit `.env` with your custom port and default local admin credentials:

   ```env
   PORT=8080
   ADMIN_USERNAME=admin
   ADMIN_PASSWORD=your-strong-password
   ```

2. Build and start the container:

   ```bash
   docker compose up -d --build
   ```

   Docker Compose automatically reads `PORT` from `.env` to bind both the host and container port (`${PORT:-3000}:${PORT:-3000}`), injects all `.env` variables into Kova, and persists your SQLite database in the `kova_data` volume (`/app/data/kova.db`).

3. Open Kova at `http://localhost:8080` (replacing `8080` with your configured `PORT`).

4. Useful Docker Compose commands:

   ```bash
   docker compose logs -f
   docker compose down
   ```

### Option 2: Plain Docker CLI

```bash
docker build -t kova .
set -a && source .env && set +a
docker run -d \
  --name kova \
  --restart unless-stopped \
  --env-file .env \
  -p "${PORT:-3000}:${PORT:-3000}" \
  -v kova_data:/app/data \
  kova
```

---

## Running Locally (Without Docker)

Requires **Node.js 22+** and `npm`.

1. Install dependencies:

   ```bash
   npm install
   ```

2. Configure `.env` from `.env.example`:

   ```bash
   cp .env.example .env
   ```

3. Start in development mode:

   ```bash
   npm run dev
   ```

4. Build and run in production mode:

   ```bash
   npm run build
   NODE_ENV=production npm start
   ```

5. Type-check:

   ```bash
   npm run lint
   ```

---

## User Management & Reminders Notes

- **Local Admin**: Sign in using `ADMIN_USERNAME` and `ADMIN_PASSWORD` (or the credentials created during first-run setup), then open the account card in the sidebar or header to register new users, reset passwords, or remove users.
- **PWA Notifications**: Browser push/local notifications and Periodic Background Sync require `http://localhost` or an **HTTPS** origin when hosted remotely.
