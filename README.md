# Exchange XI

A free football-player stock market. Play as a guest with a nickname, create a username and password, or sign in with Google, X, or Facebook to keep a portfolio across devices. Username accounts do not require email, so a forgotten password cannot be recovered unless Google is also linked. Everyone starts with 10 play coins (€10M). Shares can be bought and sold in fractions, with a €1,000 minimum order. Holdings form a starting XI: 11 pitch slots by position (GK/DEF/MID/FWD) plus 4 bench places, formations 4-3-3, 4-4-2, or 3-5-2, at most 15 football players, and no football player above 20% of portfolio value at the time of a buy.

The visible tradeable universe is every squad player in the Premier League, La Liga, Serie A, Bundesliga and Ligue 1. Primeira Liga, Championship, Eredivisie and Belgian Pro League are synced in the background, and stay hidden and unpriced until `EXTRA_LEAGUES_ENABLED=true`. After that flag is on, the market covers 9 leagues: the top 5 plus Portugal, Netherlands, Belgium and the English Championship. Share prices are a play-money simulation. Daily movement includes labelled simulated drift. Real adjustments are applied only from sourced match facts and published headlines. Injuries and match ratings appear only when `API_FOOTBALL_KEY` is set.

Pages read a Postgres snapshot of matches, headlines, injuries, and ratings. A background job refreshes that snapshot at about 08:00 and 20:00 Asia/Jerusalem, and again shortly after tracked matches finish. Restarts do not refetch when the snapshot is already current; boot fetches only if there is no snapshot or a scheduled slot was missed. The first request after a cold start does not wait on TheSportsDB, RSS, or API-Football. If no snapshot exists yet, the market still renders with a "Live data loading" note. API-Football usage is tracked and skipped near a daily cap (default 7,000 requests, configurable with `API_FOOTBALL_DAILY_CAP`, with a reserve of 200). Career-history backfill reads that same cap, keeps an extra 1,600-request operations reserve for the regular refreshes, and drains on boot whenever players are still pending. Pre-launch daily price reconstruction uses the same reserve: it lists historical fixtures, fetches missing fixture player stats, then replays the current model day by day into `price_reconstruction` without touching live `price_history` rows or current prices. `/healthz?details=1` reports both backfill jobs. If `CAREER_BACKFILL_SECRET` is set, `POST /api/career-backfill` and `POST /api/price-reconstruction` with `Authorization: Bearer <secret>` can start those drains. If `API_FOOTBALL_KEY` is set but the stored football snapshot has no API-Football data yet, a restart or deploy refreshes immediately instead of waiting for the next slot.

## Daily prices

From 2027-01-01 (Asia/Jerusalem), each live daily price closes 30% of the remaining gap to its model target (MODEL_META.dailyGapFraction), snapping to the target when less than 0.3% remains. Moves are capped at ±6% per day with a floor of 0.50 coins. Same-day reruns recompute from the previous day's price using the rule that day was first published with. Pre-launch reconstruction retains the original direct-to-target step, and stored history is not rewritten. GET /healthz?simulate=1 returns a read-only simulation of the next daily move from current prices and targets.


## Breaks and season rollover

Share-price reconstruction measures form from the player's last appearances and a club's own matches, not from empty calendar days. After a club's last league match of a season, and through international breaks, the last reconstructed value is carried forward. A player who misses his club's matches can still be damped; a week with no scheduled club match does not. When a new season starts, current-season evidence is weighted by club matches / 10 until that sample is large enough. Live prices are not reset when this reconstruction is rebuilt; any target change follows the normal daily gap close.

## Unused-season damping

A football player with a recorded 0 minutes this season has his model value V moved toward a floor F:

V' = F + (V − F) × 0.92^k, only when V > F.

F is the latest in-app career estimate, and never below 0.5. If there is no career estimate, F = max(league floor, 50% of V).

k counts only the club's league matches that the player missed while not injured or ill. Matches missed during an injury or illness listing, or inside an injury sidelined period, do not count. Card suspensions, coach decisions, rest and other non-injury absences still count. The first 6 non-injury missed matches are free: k = max(0, non-injury missed − 6). A player who is currently injured gets no additional damping while injured, and keeps the k accumulated before that injury. Any minutes played this season remove the damping.

The damped value replaces V in the target, T = V' × form × news. Prices then move toward that target with the normal daily rule. This does not realign prices and does not change the model version.

`price_realign_damped_targets_v1` is a third one-time realignment after unused-season damping. It uses the same mechanism as the first two: an active valued price whose target differs by more than 20% is set to that target, and reconstruction and earlier live history are rescaled by the same factor. Players held by non-bot users are skipped and recorded. Derived standings and recommendations are refreshed afterwards. The marker prevents another run.

## Local

```bash
npm install
env -u DATABASE_URL npm run dev
```

Without `DATABASE_URL`, the app uses a local PGlite database. With `DATABASE_URL`, it uses Postgres and creates tables on boot.

## Render

This repo includes `render.yaml` for the web service (Starter) and the Postgres database (Basic 256 MB).

- Runtime: Node
- Build command: `npm ci && npm run build`
- Start command: `npm start`
- Health check path: `/healthz`
- Required env: `DATABASE_URL`
- Optional env: `API_FOOTBALL_KEY`, `API_FOOTBALL_DAILY_CAP`, `CAREER_BACKFILL_SECRET`, `BOTS_ENABLED` (default true; set `false` to hide labeled bot traders and skip their scheduled trades), `EXTRA_LEAGUES_ENABLED`, `LEAGUE_CALIBRATION_SECRET`, `WEB_PUSH_PUBLIC_KEY`, `WEB_PUSH_PRIVATE_KEY`, `WEB_PUSH_SUBJECT`, `SOCIAL_API_TOKEN`
- Optional social sign-in: `AUTH_SECRET`, `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET`, `AUTH_TWITTER_ID`, `AUTH_TWITTER_SECRET`, `AUTH_FACEBOOK_ID`, `AUTH_FACEBOOK_SECRET`. See `docs/oauth-setup.md`.
- Public site URL: `SITE_URL` (defaults to `https://exchangexi.com`).
- Render sets `PORT`. The app listens on `0.0.0.0:$PORT`.
- Heap cap: `npm start` and `NODE_OPTIONS=--max-old-space-size=384` keep the Node heap inside the 512 MB Starter plan. `HEAP_ABORT_MB` (default 320) makes background jobs yield instead of crashing the web process.
- Disk cap: `DB_DISK_LIMIT_BYTES` defaults to 1 GB. `/healthz?details=1` reports database bytes and the largest tables. Reconstruction and career bulk writers pause at 75% of that limit. Size estimates are in `docs/storage-estimate.md`. After slimming reconstruction rows, `VACUUM` (not `FULL`) runs; autovacuum also reclaims space.

`npm start` applies `migrations/*.sql` before the server starts. `API_FOOTBALL_KEY` can be left empty.

Weekly and monthly seasons rank scouts by % return and ignore bonus cash. Friend leagues use invite codes, and monthly divisions of about 50 promote and relegate at season end. Leaderboard pages read precomputed standings. Standings rebuild on boot and after trades or valuations, never on a GET.

Daily scout reveals three real football players aged 21 or under once per user per day. A login streak credits small bonus cash through `cash_ledger` (`bonus`), which stays out of season and leaderboard return. The notification bell lists price moves, stored match events, season results, and streak reminders.

Daily Calls (`/calls`) open at 08:00 Asia/Jerusalem and lock at 07:30 the next morning, before the daily price update. A signed-in human picks three football players expected to rise at that next update. A correct rise scores `100 × rarity`, where rarity is `1 / (human callers who picked that player / human callers)`, capped at 10×. Bots cannot submit calls and are excluded from rarity, caller counts, and the Daily Calls leaderboard. Calls are free and do not change cash or holdings. Rounds resolve after the next day's prices are stored. After resolution, `/calls/yesterday` and the market page show the rarest successful human pick, a top-3 list, and a share card at `/api/calls/card`. If nobody called, the page says so.

The trophy cabinet on `/portfolio` and `/profile` tracks 40 achievements from stored trades, holdings, Daily Calls, streaks, friend leagues, and later duel results. Unlock checks are idempotent and do not invent missing history.

Friend duels (`/duels`) use a 4-letter join code. Two human traders compare bonus-adjusted portfolio return across the Monday–Sunday Israel week. The live head-to-head updates from stored portfolio values, and a win unlocks duel trophies. Bots cannot create or join duels.

The site is an installable PWA. Web push stays off until `WEB_PUSH_PUBLIC_KEY`, `WEB_PUSH_PRIVATE_KEY`, and `WEB_PUSH_SUBJECT` are set.

The leaderboard includes about 300 labeled computer bots and the Exchange XI Index benchmark. Bots start with 10 play coins (€10M), trade only after launch through the same trade function as humans, respect the same XI slots and 20% cap, and never move prices. Each bot trades 1–2 times per Asia/Jerusalem day; later rounds on the same day log `attempted=0 filled=0` with `daily-quota` skips. They are marked BOT everywhere and are not counted as human users.

`.github/workflows/keepalive.yml` is a manual health check only. Its schedule was removed once the web service moved to a paid plan that does not sleep, so the in-process refresh loop runs the 08:00 and 20:00 Asia/Jerusalem slots and the post-match refreshes itself.

The X content engine is off until `SOCIAL_API_TOKEN` is set. `GET /api/social/candidates?date=YYYY-MM-DD` (Bearer token) returns ranked, ready-to-post items for that Asia/Jerusalem day. `POST /api/social/posted` records a tweet id so the same football player is not featured again within 3 days and each template stays within its daily cap. Share cards are public PNGs at `/api/social/card/<template>/<id>?date=YYYY-MM-DD`. The owner preview is `/admin/social?token=...` and is noindex.

Optional fetch overrides for local tests: `THESPORTSDB_BASE_URL`, `API_FOOTBALL_BASE_URL`, `NEWS_BBC_RSS_URL`, `NEWS_GUARDIAN_RSS_URL`, `NEWS_ESPN_RSS_URL`, `FETCH_TIMEOUT_MS`.
