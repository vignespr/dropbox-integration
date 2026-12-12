# Dropbox Link Generator

An internal web app, rebuilt from the ListingForge DBX desktop tool (`../ExistingDropBox`). After signing in with
the app's username and password, it does two things:

1. **Dropbox Setup**: paste a Dropbox access token, browse to a folder, and scan it. Each subfolder name becomes a
   **style code**, and the images inside it (jpg, jpeg, png, webp, gif, bmp) are catalogued.
2. **Link Generator**: pick style codes (with thumbnails), create or reuse **public share links** for every image
   (20 requests at a time, with live progress), reorder or remove images (drag and drop, ← →, or keyboard), and
   **export to Excel** (`Style Code | Image Link 1 | Image Link 2 | …` plus a Summary sheet).

The stack is a Node.js + Express backend (`server/`) and a React + Vite frontend (`client/`).

## Requirements

- Node.js 22 (`.nvmrc` pins it: run `nvm use`).
- A Dropbox app from the [App Console](https://www.dropbox.com/developers/apps) with **only** these permissions:
  | Permission | Used for | Dropbox endpoint |
  | --- | --- | --- |
  | `account_info.read` | Showing the connected account | `users/get_current_account` |
  | `files.metadata.read` | Listing folders and images | `files/list_folder`, `files/list_folder/continue` |
  | `files.content.read` | Image previews | `files/get_thumbnail_v2` |
  | `sharing.read` | Reusing existing links | `sharing/list_shared_links` |
  | `sharing.write` | Creating public links | `sharing/create_shared_link_with_settings` |

  The app never edits, moves or deletes files, so leave every other permission (such as `files.content.write`)
  unticked. After changing permissions, generate a **new** token, because old tokens keep their old scopes.

## Run it locally

```bash
nvm use
npm install

# Create .env from the example and set APP_USERNAME and APP_PASSWORD (the server loads .env automatically).
cp .env.example .env

# Development: API on :3001, UI on http://localhost:3000 (Vite proxies /api to the API).
# SESSION_SECRET is optional here: a random one is used, so restarting the server signs you out.
npm run dev

# Self-hosted production: build the UI, then one server serves UI + API on :3001.
# Needs SESSION_SECRET, APP_USERNAME and APP_PASSWORD in .env or the environment.
npm run build
npm start

# Tests (server; uses an in-process fake Dropbox, no network)
npm test
```

## Deploy to Vercel (one project)

The repo deploys as a **single Vercel project**: the React build is served from Vercel's CDN and the Express API
runs as one serverless function (`api/index.js`), on the same domain. `vercel.json` holds the settings.

1. In Vercel, **Add New → Project** and import the repository. If Vercel offers to create one project per
   workspace (`client`, `server`), choose a single project with **Root Directory = the repository root** (`./`).
   Leave framework, build and output settings at their defaults; `vercel.json` sets them
   (`npm run build`, output `client/dist`).
2. Under **Settings → Environment Variables**, add these for Production (and Preview, if you use preview deploys):
   - `APP_USERNAME` and `APP_PASSWORD`: the app's login. Use a long password, because it's the only thing guarding the
     app on a public URL. Without them nobody can sign in, and the login page says the server isn't configured.
   - `SESSION_SECRET`: at least 32 random characters, e.g. from `openssl rand -base64 48`. Without it the API answers
     with a clear 503.
   Environment variable changes take effect on the next deploy, so redeploy after changing them.
3. Deploy. The Node.js version comes from `"engines": { "node": "22.x" }`.
4. Optional extra layer: **Settings → Deployment Protection** (Vercel Authentication) puts Vercel's own sign-in in
   front of the app. It's on by default for preview deploys.

If an earlier import created separate `client` / `server` projects, delete those or disconnect them from the repository
so each push doesn't build three projects.

**Limits to know:** link fetching streams from one function call, capped at 300 seconds (`maxDuration` in
`vercel.json`, the Hobby plan maximum). That is roughly a few thousand images per run. If a run is cut off, the links
already fetched are kept and **Fetch N Remaining** continues from there. Request bodies are capped at 4.5 MB by Vercel.

## How it works

- **Login.** Every API route except `/api/health` and `/api/auth/*` needs a signed-in user. The username and password
  are compared against `APP_USERNAME` / `APP_PASSWORD` in constant time. A successful sign-in sets an encrypted,
  httpOnly, SameSite=Strict `app_auth` cookie lasting 12 hours (`LOGIN_TTL_HOURS`). Wrong credentials get one generic
  message, and after 10 failures from one IP address sign-ins from it are refused for 15 minutes. That count is kept
  per server instance, so on Vercel it slows guessing down rather than strictly capping it; a long password is what
  actually protects the app. **Sign out** also forgets the Dropbox token and the catalogue.

- **No server-side state.** The server is stateless, so any serverless instance can handle any request:
  - The **Dropbox token** is checked once, then sealed into an AES-256-GCM encrypted, httpOnly, SameSite=Strict
    cookie keyed by `SESSION_SECRET`. The browser can't read or alter it, and it never appears in a URL or a response.
    **Disconnect** clears it, and it expires after 12 hours.
  - The **scanned catalogue** (styles, image order, fetched links) lives in the browser tab (`sessionStorage`). It
    survives a page reload and is gone when the tab closes. Fetch-links and export requests send the paths or links
    they need.
- **Expiring tokens.** Tokens from the App Console's *Generate* button expire after about 4 hours. When that happens
  the app returns to Step 1. Reconnecting the same Dropbox account keeps your catalogue and links; a different
  account starts fresh.
- **Dropbox limits.** Every call retries on rate limits (429, honouring `Retry-After`) and on 5xx or network errors,
  with backoff. Folder listings follow pagination, so large folders are listed in full.
- **Thumbnails** go through `/api/thumbnail` (image files only), using the token from the cookie.

### API

All routes except the first three need a signed-in user.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/health` | Liveness check |
| GET | `/api/auth/session` | Whether this browser is signed in |
| POST | `/api/auth/login`, `/api/auth/logout` | Sign in (`{ username, password }`) / sign out |
| GET | `/api/session` | Whether a token is connected, and for which account |
| POST / DELETE | `/api/token` | Connect with a token (sets the cookie) / disconnect |
| POST | `/api/browse` | List the subfolders of a path |
| POST | `/api/scan` | Scan a folder (server-sent events: `start`, `progress`, `done` / `error`) |
| POST | `/api/links` | `{ paths }`: create or reuse a share link per file (server-sent events) |
| GET | `/api/thumbnail?path=&size=` | Thumbnail proxy |
| POST | `/api/export` | `{ styles: [{ code, links }] }`: download the Excel file in the posted order |

## Changes from the desktop app

- Replaced activation keys, machine lock and Key Vault with a single username/password login from environment
  variables, and removed the unused AI, product-content, variant and Amazon-export code.
- Share links are fetched for the **selected** styles (the old app fetched every style).
- Image files are sorted naturally (`2.png` before `10.png`), and subfolders without images are skipped and reported.
- Files with non-ASCII names (for example `café.jpg`) now get thumbnails. The old app sent them in a raw HTTP header.
- Search ignores case and accents.
- Copying links also works when the app is served over plain HTTP on an internal host.

## Known items

- `npm audit` reports 7 moderate advisories, all in old `uuid` and `glob` versions bundled inside `exceljs`'s zip
  dependencies. Neither code path handles user input here. The only automatic fix downgrades `exceljs`, so they are
  left as they are.
- Nothing is stored on the server. Closing the browser tab drops the catalogue, so rescan next time (by design).
