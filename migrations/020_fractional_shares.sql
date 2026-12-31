-- Fractional player shares and finer cash so small euro orders can settle.
-- 1 coin remains the player's full Exchange XI price (€1M play money).

alter table users
  alter column cash type numeric(18, 6) using cash::numeric(18, 6);

alter table users
  alter column cash set default 10;

alter table holdings
  alter column shares type numeric(18, 6) using shares::numeric(18, 6);

alter table holdings
  alter column avg_cost type numeric(18, 6) using avg_cost::numeric(18, 6);

alter table trades
  alter column shares type numeric(18, 6) using shares::numeric(18, 6);

alter table trades
  alter column total type numeric(18, 6) using total::numeric(18, 6);

alter table players
  alter column traded_volume_7d type numeric(18, 6) using traded_volume_7d::numeric(18, 6);
