-- Stage B: Exchange XI log-linear valuation model columns & sync metadata

alter table players add column if not exists model_value numeric(14, 4);
alter table players add column if not exists target_price numeric(14, 4);
alter table players add column if not exists price_factors jsonb not null default '{}'::jsonb;
alter table players add column if not exists price_updated_at timestamptz;

alter table universe_sync_state add column if not exists last_valuation_date date;
