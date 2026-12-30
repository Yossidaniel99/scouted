-- Track which valuation model version last set each player's price,
-- so a model change can reset prices once before launch.

alter table players add column if not exists valued_model_version text;
alter table players add column if not exists rollout_from_price numeric(12, 2);
alter table players add column if not exists rollout_started_on date;
