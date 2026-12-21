# Shrinkr

A plain URL shortener built with Node.js, Express, and vanilla HTML/CSS/JS for **Ascent Labs (Level 2 · Task 4)**.

Paste a long URL, optionally pick a custom alias, get a short link back, and track how many times it gets opened. Links are saved to `data/links.json` on the server via atomic temp-file writes so they survive restarts.

![Shrinkr screenshot](./docs/screenshot.png)

---

## What it does

- **Express backend** (`server.js`) with clean REST endpoints for creating, listing, filtering, sorting, and deleting links.
- **Unique short codes** (6-character Base62 minus lookalike characters like `0/O/1/I/l`).
- **Custom aliases** (level-up extra): 3–24 characters, reserved names blocked (`api`, `health`, static files), case-insensitive duplicate check returning `409 Conflict`.
- **Real `302` redirects + click counter** with `Cache-Control: no-store` so browsers don't cache the redirect and skip counting repeat clicks.
- **Input validation**: rejects empty strings, spaces, URLs missing `http://` or `https://`, non-http schemes (`javascript:`, `ftp:`), missing/bad hostnames, and self-redirect loops.
- **Simple frontend**: talks directly to the API, supports search and sorting (`Newest`, `Most clicks`, `Oldest`), one-click copy, two-click delete confirmation, and refreshes counts when you come back to the tab.

---

## How to run locally

Requires Node.js 18+.

```bash
npm install
npm start
```

Open `http://localhost:3000`.

For auto-reload while editing:

```bash
npm run dev
```

To run the test suite (uses Node's built-in `node:test` runner):

```bash
npm test
```

### Environment variables (optional)

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3000` | Server port |
| `BASE_URL` | request host | Public base URL used in returned `shortUrl` values |
| `DATA_FILE` | `./data/links.json` | Path to the JSON data file |
| `ALLOWED_ORIGIN` | `*` | CORS origin header for external frontends |

---

## API routes

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/api/health` | Server health check, link count, and uptime |
| `GET` | `/api/links` | List links (`?q=term&sort=newest\|clicks\|oldest`) |
| `GET` | `/api/links/:code` | Fetch metadata for one short code |
| `POST` | `/api/links` | Create a link (`{ "url": "...", "customCode": "optional" }`) |
| `DELETE` | `/api/links/:code` | Delete a short link |
| `GET` | `/:code` | Redirect (`302`) to original URL and increment click count |

### Sample output

```bash
$ curl -s -X POST http://localhost:3000/api/links \
  -H "Content-Type: application/json" \
  -d '{"url":"https://nodejs.org/en/docs","customCode":"node-docs"}'
```

```json
{
  "code": "node-docs",
  "shortUrl": "http://localhost:3000/node-docs",
  "originalUrl": "https://nodejs.org/en/docs",
  "isCustom": true,
  "clicks": 0,
  "createdAt": "2026-12-21T08:40:12.418Z",
  "lastClickedAt": null
}
```

```bash
$ curl -I http://localhost:3000/node-docs
HTTP/1.1 302 Found
Cache-Control: no-store
Location: https://nodejs.org/en/docs
```

---

## Deployment note (GitHub Pages vs. real backend)

GitHub Pages only serves static files, so it cannot run `server.js` or handle server-side `/:code` redirects.

- **GitHub Pages** (`https://surajsharma-07.github.io/AscentLabs_Shrinkr/`) deploys `public/` as a static UI preview. If no live backend URL is configured, it stays in browser-only preview mode (`localStorage`) with a notice banner.
- **Full live deployment (recommended for real redirects across devices):** deploy this repo as a free Node web service on **Render** using the included [`render.yaml`](./render.yaml) (or Railway). Once it's live:
  1. Either open the Render URL directly — Express serves both the UI and `/:code` redirects.
  2. Or paste that Render URL into `public/config.js` (`window.SHRINKR_API_URL = "https://your-app.onrender.com"`) or the **Connect** box on the GitHub Pages banner.

> Note: Render's free tier uses an ephemeral disk, so `data/links.json` resets on redeploys or restarts unless you attach a persistent disk or swap `lib/store.js` for a hosted database (e.g., Postgres/Redis).

---

## Project structure

```text
AscentLabs_Shrinkr/
├── .github/workflows/deploy.yml   # GitHub Pages static frontend deploy
├── docs/screenshot.png            # Desktop preview screenshot
├── data/                          # Runtime links.json (gitignored)
├── lib/
│   ├── store.js                   # JSON persistence with atomic temp-file writes
│   └── validation.js              # URL + custom alias checks & code generator
├── public/
│   ├── index.html                 # Main UI
│   ├── 404.html                   # Unknown short code page
│   ├── config.js                  # Optional external backend URL
│   ├── styles.css                 # Plain responsive stylesheet
│   └── app.js                     # Frontend API client + preview fallback
├── test/
│   └── server.test.js             # Validation, API, redirect & persistence tests
├── render.yaml                    # Render web service config
└── server.js                      # Express entry point
```
