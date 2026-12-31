-- Precomputed football-player recommendation rows. GET paths read this table only.

create table if not exists recommendation_rows (
  section text not null,
  rank integer not null,
  player_id text not null references players (id) on delete cascade,
  reason text not null,
  as_of date,
  computed_at timestamptz not null default now(),
  constraint recommendation_rows_pk primary key (section, rank),
  constraint recommendation_rows_section_check check (
    section in ('in_form', 'risers', 'young_model')
  ),
  constraint recommendation_rows_rank_positive check (rank >= 1)
);

create index if not exists recommendation_rows_player_idx
  on recommendation_rows (player_id);

create table if not exists recommendation_fit_pool (
  player_id text primary key references players (id) on delete cascade,
  position_group text not null,
  current_price numeric(14, 4) not null,
  short_name text not null,
  name text not null,
  club text not null,
  age integer,
  rank_in_position integer not null,
  computed_at timestamptz not null default now(),
  constraint recommendation_fit_pool_pos_check check (
    position_group in ('GK', 'DF', 'MF', 'FW')
  )
);

create index if not exists recommendation_fit_pool_pos_idx
  on recommendation_fit_pool (position_group, rank_in_position);

create table if not exists recommendation_meta (
  key text primary key,
  value text not null,
  updated_at timestamptz not null default now()
);
