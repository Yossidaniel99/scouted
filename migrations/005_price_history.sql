create table if not exists price_history (
  player_id text not null,
  price_date date not null,
  price numeric(14, 4) not null,
  change_pct numeric(10, 4) not null,
  factors jsonb not null,
  origin text not null,
  recorded_at timestamptz not null default now(),
  constraint price_history_pk primary key (player_id, price_date),
  constraint price_history_origin check (origin in ('backfill', 'daily'))
);
