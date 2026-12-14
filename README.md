# farm-ledger

English | [日本語](README.ja.md)

A bookkeeping web app for small rice and vegetable farms. It records expenses, sales, bank accounts, plantings, depreciation, a field (plot) map, and paddy irrigation logs, then totals them for Japan's blue-form tax return (青色申告).

It runs entirely in the browser. There is no app server or database: the data stays in the user's browser and, optionally, in the user's own Google Drive, so a family can share one ledger across devices.

> The user interface is in Japanese. The tax summaries follow the Japanese farm-income return format.

## Features

- Switch between **paddy fields**, **vegetable fields**, and the **combined** view
- Record and total expenses, sales, accounts, plantings, and depreciation (straight-line)
- **Field map**: plots on a map, crop bands with colors, mulch/straw covers, drag-to-arrange with edge snapping, and a timeline of past plantings
- Repeated field work (top-dressing, thinning) with any number of dates
- **Irrigation log** for paddies (start/stop time, water depth, daily water loss)
- Expense search and filters (ignores full/half-width and hiragana/katakana differences)
- Undo / redo, JSON backup and restore, CSV export
- **Multi-device sync** through Google Drive or a synced folder, with optional password encryption
- When two devices edit offline, **both sets of changes are merged** automatically (three-way merge)
- e-Tax helper that lists the amounts in the order of the official return form
- Optional daily **automatic backup** to Google Drive (`backup-worker/`)

## Tech stack

- Plain JavaScript, HTML, and CSS — no framework, no build step for the app
- Hosted as static assets on **Cloudflare Workers**
- **Google Drive API** (`drive.file` scope) for sync; **Web Crypto** (AES-256-GCM, PBKDF2) for encryption
- `backup-worker/`: Cloudflare Workers Cron, ntfy notifications
- Tests: Node.js test runner, Playwright

## Repository layout

| Path | Contents |
|---|---|
| `index.html`, `js/`, `css/`, `assets/` | The app |
| `guide.html`, `privacy.html` | User guide and privacy policy (Japanese) |
| `js/version.js`, `更新履歴.md` | Version number and changelog |
| `backup-worker/` | Automatic backup worker, with setup and restore guides |
| `wrangler.jsonc`, `tools/build-site.mjs` | Deployment config, and the script that collects the public files into `deploy/` |
| `デプロイ用フォルダを作る.ps1` | Manual deploy from a Windows PC (`-Deploy` to publish) |
| `test/` | Regression tests |

## Getting started

```powershell
# Serve the app locally (Google sign-in does not work from file://)
npx serve .
```

Open the shown address in Chrome or Edge. Data is saved in the browser automatically.

## Deployment (automatic)

Connect the repository to a Cloudflare Worker with **Workers Builds**; every push to `main` is deployed.

| Setting | Value |
|---|---|
| Production branch | `main` |
| Build command | `node tools/build-site.mjs` |
| Deploy command | `npx wrangler deploy` |
| Root directory | `/` |

Only `index.html`, `privacy.html`, `guide.html`, `assets/`, `css/`, and `js/` are published (decided in `tools/build-site.mjs`). Docs, tests, and `backup-worker/` are not. The backup worker is a separate Worker and is deployed manually.

## Where the data lives

- Ledger data: the browser's `localStorage` (key `agri-ledger-v1`)
- Shared file: `sharedFolder.json` in the root of the user's Google Drive
- This repository contains no ledger data and no secrets.

## How Google Drive sync works

- **Sign-in**: Google Identity Services in the browser. The access token is kept in memory only (expires in about an hour and is refreshed automatically).
- **Scope**: `https://www.googleapis.com/auth/drive.file` only — the app can see only the files it created.
- **Shared file**: one `sharedFolder.json` holding the whole ledger as JSON.
- **Sync**: changes are saved automatically, and the other side is checked every few seconds. Offline edits on two devices are merged; only when the same field was changed to different values on both sides does the app ask which to keep.
- **Encryption**: with a password, the file is encrypted with AES-256-GCM (key derived with PBKDF2). The password is never stored; if it is lost, the data cannot be recovered.
- **Client ID**: each user creates an OAuth client ID in their own Google Cloud project and enters it in the app. It is stored only in the browser.

### Automatic backup (optional)

`backup-worker/` reads the shared file once a day and saves it to a "バックアップ" folder in Google Drive (full backup on Sundays, incremental on other days). It runs on Cloudflare Workers Cron and reports failures through ntfy. See the setup guide (`backup-worker/設定手順書.md`) and the restore guide (`backup-worker/復元手順書.md`) — both in Japanese.

## Development

```powershell
# Ledger totals, saving, sync, and merge regression tests (Node.js, no extra packages)
node --test test/ledger.test.mjs

# Tests for the script that builds the public folder
node --test test/build-site.test.mjs

# Optional: real-browser checks (input, decimals, required fields, calendar, phone width)
npm install --no-save --package-lock=false playwright
node test/browser-check.mjs

# Build the public folder and deploy manually
.\デプロイ用フォルダを作る.ps1 -Deploy
```

## Versioning

Versions use `Ver.MAJOR.MINOR.PATCH`: MAJOR when old backups can no longer be read as they are, MINOR for new features, PATCH for fixes and small adjustments. The current version is shown at the bottom of the app. See the changelog in `更新履歴.md` (Japanese).

## Notes

- Secrets such as `.dev.vars` and `.env` are excluded by `.gitignore`. Never commit them.
- This app is a bookkeeping aid. Make your own accounting and tax decisions; the accuracy of the results is not guaranteed.

## License

[MIT License](LICENSE). This app is a bookkeeping aid; the results are provided as is, without warranty.
