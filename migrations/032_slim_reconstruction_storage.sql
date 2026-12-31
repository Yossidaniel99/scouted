-- Fail quickly rather than queue requests behind a blocked exclusive lock.
set local lock_timeout = '10s';

-- Slim reconstructed history storage.
-- Older daily reconstruction rows are deleted in application batches after this
-- migration so WAL stays bounded. Live prices, trades and standings are untouched.
-- Chart pages read slim reconstruction plus live history; the extra
-- player_chart_points copy is no longer needed.

drop table if exists player_chart_points;

-- Primary key already covers (player_id, price_date).
drop index if exists price_reconstruction_player_date_idx;
-- (price_date, player_id) already covers date-only reconstruction scans.
drop index if exists price_reconstruction_date_idx;
-- (price_date, player_id) already covers date-only live history scans.
drop index if exists price_history_price_date_idx;
