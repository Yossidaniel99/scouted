# Scouted

A free soccer-player stock market. Pick a nickname, get 10,000 play coins, and buy or sell shares in stars and young prospects. No account password and no sign-in beyond the nickname.

Share prices are a play-money simulation. Daily movement includes labelled simulated drift. Real adjustments are applied only from sourced match facts and published headlines. Injuries and match ratings appear only when `API_FOOTBALL_KEY` is set.

Pages read a Postgres snapshot of matches, headlines, injuries, and ratings. A background job refreshes that snapshot at about 08:00 and 20:00 Asia/Jerusalem, and again shortly after tracked matches finish. Restarts do not refetch when the snapshot is already current; boot fetches only if there is no snapshot or a scheduled slot was missed. The first request after a cold start does not wait on TheSportsDB, RSS, or API-Football. If no snapshot exists yet, the market still renders with a "Live data loading" note. API-Football usage is tracked and skipped near the 100 requests/day free cap.

## Local

```bash
npm install
env -u DATABASE_URL npm run dev
```

Without `DATABASE_URL`, the app uses a local PGlite database. With `DATABASE_URL`, it uses Postgres and creates tables on boot.

## Render

This repo includes `render.yaml` for a free web service and a free Postgres database.

- Runtime: Node
- Build command: `npm ci && npm run build`
- Start command: `npm start`
- Health check path: `/healthz`
- Required env: `DATABASE_URL`
- Optional env: `API_FOOTBALL_KEY`
- Render sets `PORT`. The app listens on `0.0.0.0:$PORT`.

`npm start` applies `migrations/*.sql` before the server starts. `API_FOOTBALL_KEY` can be left empty. Free Render Postgres expires after 30 days, and a free web service spins down after inactivity.

`.github/workflows/keepalive.yml` wakes Scouted around the twice-daily refresh times and a few times during the day to catch completed matches. Render lets the free instance sleep between these wake-ups, preserving the workspace's shared free instance-hours.

Optional fetch overrides for local tests: `THESPORTSDB_BASE_URL`, `API_FOOTBALL_BASE_URL`, `NEWS_BBC_RSS_URL`, `NEWS_GUARDIAN_RSS_URL`, `NEWS_ESPN_RSS_URL`, `FETCH_TIMEOUT_MS`.
