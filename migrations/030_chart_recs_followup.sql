-- Precomputed 7-day and 30-day share-price changes so recommendation rebuilds
-- do not scan the full reconstructed history. Live prices and trades are untouched.

alter table players add column if not exists change_7d_pct numeric(10, 4);
alter table players add column if not exists change_7d_from date;
alter table players add column if not exists change_7d_to date;
alter table players add column if not exists change_7d_days integer;
alter table players add column if not exists change_30d_pct numeric(10, 4);

update players
set change_7d_pct = week_change_pct
where change_7d_pct is null;

create index if not exists players_change_7d_idx
  on players (change_7d_pct desc nulls last)
  where active = true
    and price_valued = true
    and rebase_pending = false
    and merged_into is null;

create index if not exists price_history_recent_idx
  on price_history (price_date, player_id);

create index if not exists price_reconstruction_recent_idx
  on price_reconstruction (price_date, player_id);
