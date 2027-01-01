-- Weekly 1-on-1 friend duels. Play-money portfolio return only. Bots cannot join.

create table if not exists duels (
  id bigint generated always as identity primary key,
  join_code text not null,
  creator_user_id bigint not null references users (id) on delete cascade,
  opponent_user_id bigint references users (id) on delete set null,
  week_key text not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  creator_start_value numeric(18, 6) not null,
  creator_start_bonus numeric(18, 6) not null default 0,
  opponent_start_value numeric(18, 6),
  opponent_start_bonus numeric(18, 6),
  creator_live_value numeric(18, 6),
  opponent_live_value numeric(18, 6),
  creator_return_pct numeric(12, 4),
  opponent_return_pct numeric(12, 4),
  winner_user_id bigint references users (id) on delete set null,
  status text not null default 'open',
  created_at timestamptz not null default now(),
  closed_at timestamptz,
  constraint duels_code_unique unique (join_code),
  constraint duels_code_len check (char_length(join_code) = 4),
  constraint duels_status_check check (status in ('open', 'live', 'closed')),
  constraint duels_distinct_players check (
    opponent_user_id is null or opponent_user_id <> creator_user_id
  )
);

create index if not exists duels_creator_idx on duels (creator_user_id, created_at desc);
create index if not exists duels_opponent_idx on duels (opponent_user_id, created_at desc);
create index if not exists duels_status_ends_idx on duels (status, ends_at);
