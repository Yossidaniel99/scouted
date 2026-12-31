# Database size estimate

Estimates use the current schema, about 5,600 priced football players, and a 365-day reconstruction window. Row sizes include Postgres heap overhead. Index sizes assume a typical btree fill.

## Before slimming

| Table | Rows | Avg row | Heap | Indexes | Total |
| --- | ---: | ---: | ---: | ---: | ---: |
| `price_reconstruction` | 5,600 × 365 = 2,044,000 | ~280 B | ~572 MB | PK + 3 secondary ≈ 294 MB | **~866 MB** |
| `price_history` | ~5,600 × 120 live days ≈ 672,000 | ~1.2 KB (valuation `factors` jsonb) | ~806 MB | PK + 2 secondary ≈ 70 MB | **~876 MB** |
| `player_chart_points` | ~5,600 × 82 ≈ 459,000 | ~80 B | ~37 MB | PK + player/date ≈ 40 MB | **~77 MB** |
| `player_match_stats` | depends on stored fixtures | ~120 B | tens of MB | several | **~40–80 MB** |
| other tables | players, fixtures, bots, standings | | | | **~50–80 MB** |

`price_reconstruction` alone can fill a 1 GB disk once WAL and the duplicate indexes are counted. `price_history` is the other large table because each live row stores the full valuation JSON.

## After slimming

Reconstruction keeps the last 35 days daily and one point per older ISO week:

- Daily: 5,600 × 35 = 196,000
- Weekly: 5,600 × ~48 = 268,800
- Total ≈ 465,000 rows (~23% of the daily year)

| Table | Rows | Heap | Indexes | Total |
| --- | ---: | ---: | ---: | ---: |
| `price_reconstruction` | ~465,000 | ~130 MB | PK + recent ≈ 40 MB | **~170 MB** |
| `price_history` | unchanged | ~806 MB | PK + recent ≈ 50 MB | **~856 MB** |
| `player_chart_points` | dropped | 0 | 0 | **0** |

Expected reconstruction savings: about **700 MB**. Dropping `player_chart_points` saves another **~77 MB**. After `VACUUM` (not `FULL`), autovacuum can reuse the freed pages. The 1 GB disk can still be tight if live `price_history` `factors` stay large; the storage guard pauses bulk writers at 75% of `DB_DISK_LIMIT_BYTES`.
