# Dropbox Link Generator

An internal web app, rebuilt from the ListingForge DBX desktop tool (`../ExistingDropBox`). It does two things:

1. **Dropbox Setup**: paste a Dropbox access token, browse to a folder, and scan it. Each subfolder name becomes a
   **style code**, and the images inside it (jpg, jpeg, png, webp, gif, bmp) are catalogued.
2. **Link Generator**: pick style codes (with thumbnails), create or reuse **public share links** for every image
   (20 requests at a time, with live progress), reorder or remove images (drag and drop, ← →, or keyboard), and
   **export to Excel** (`Style Code | Image Link 1 | Image Link 2 | …` plus a Summary sheet).

The stack is a Node.js + Express backend (`server/`) and a React + Vite frontend (`client/`).

## Requirements

- Node.js 20.3 or newer (`.nvmrc` pins 22: run `nvm use`).
- A Dropbox app from the [App Console](https://www.dropbox.com/developers/apps) with these permissions:
  `account_info.read`, `files.metadata.read`, `files.content.read` (for thumbnails), `sharing.read` and `sharing.write`.
  After changing permissions, generate a **new** token, because old tokens keep their old scopes.

## Run it

```bash
nvm use
npm install

# Development: API on :3001, UI on http://localhost:3000 (Vite proxies /api to the API)
npm run dev

# Production: build the UI once, then one server serves both UI and API on :3001
npm run build
npm start

# Tests (server; uses an in-process fake Dropbox, no network)
npm test
```

## How it works

- **Token handling.** The token is sent once (`POST /api/token`), checked against Dropbox, and kept in server memory
  for that browser session (an httpOnly, SameSite=Strict cookie). It never goes back to the browser or into a URL.
  Restarting the server, clicking **Disconnect**, or 12 idle hours clears it. Nothing is written to disk.
- **Expiring tokens.** Tokens from the App Console's *Generate* button expire after about 4 hours. When that happens,
  the app sends you back to Step 1 to paste a new token, and your scanned catalogue and fetched links are kept.
- **Dropbox limits.** Every call retries on rate limits (429, honouring `Retry-After`) and on 5xx or network errors,
  with backoff. Folder listings follow pagination, so large folders are listed in full.
- **Thumbnails** go through `/api/thumbnail`, which only serves files from your scanned catalogue.

### API

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/session` | Connection state and the current catalogue |
| POST / DELETE | `/api/token` | Connect with a token / disconnect |
| POST | `/api/browse` | List the subfolders of a path |
| POST | `/api/scan` | Scan a folder (server-sent events: `start`, `progress`, `done` / `error`) |
| POST | `/api/styles` | Add style codes manually |
| PUT | `/api/styles/:code/files` | Set a style's image order (and remove images) |
| POST | `/api/links` | Create or reuse share links for images that don't have one (server-sent events) |
| GET | `/api/thumbnail?path=&size=` | Thumbnail proxy |
| POST | `/api/export` | Download the Excel file |

## Changes from the desktop app

- Removed: activation keys, machine lock, Key Vault, and the unused AI, product-content, variant and Amazon-export code.
- Share links are fetched for the **selected** styles (the old app fetched every style).
- Image files are sorted naturally (`2.png` before `10.png`), and subfolders without images are skipped and reported.
- Files with non-ASCII names (for example `café.jpg`) now get thumbnails. The old app sent them in a raw HTTP header.
- Search ignores case and accents.
- Copying links also works when the app is served over plain HTTP on an internal host.

## Known items

- `npm audit` reports 7 moderate advisories, all in old `uuid` and `glob` versions bundled inside `exceljs`'s zip
  dependencies. Neither code path handles user input here. The only automatic fix downgrades `exceljs`, so they are
  left as they are.
- State lives only in memory, so a server restart means reconnecting and rescanning. This is by design (no persistence).
