create table if not exists price_history_repair (
  id integer primary key,
  done_at timestamptz not null default now()
);
