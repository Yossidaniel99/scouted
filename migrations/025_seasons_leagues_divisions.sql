-- Weekly/monthly seasons, bonus ledger, precomputed standings,
-- friend leagues, divisions, and trader badges.

create table if not exists cash_ledger (
  id bigint generated always as identity primary key,
  user_id bigint not null references users (id) on delete cascade,
  kind text not null,
  amount numeric(18, 6) not null,
  note text,
  created_at timestamptz not null default now(),
  constraint cash_ledger_kind_check check (kind in ('start', 'bonus', 'deposit', 'withdraw')),
  constraint cash_ledger_amount_nonzero check (amount <> 0)
);

create index if not exists cash_ledger_user_id_idx on cash_ledger (user_id, created_at desc);

create table if not exists trader_standings (
  user_id bigint primary key references users (id) on delete cascade,
  nickname text not null,
  display_name text not null,
  is_bot boolean not null,
  bot_persona text,
  avatar_seed text,
  photo_updated_at timestamptz,
  created_at timestamptz not null,
  total_value numeric(18, 6) not null,
  bonus_net numeric(18, 6) not null default 0,
  competition_value numeric(18, 6) not null,
  pnl numeric(18, 6) not null,
  pnl_pct numeric(12, 4) not null,
  rank_value integer not null,
  rank_return integer not null,
  human_rank_value integer,
  human_rank_return integer,
  updated_at timestamptz not null default now()
);

create index if not exists trader_standings_rank_value_idx on trader_standings (rank_value);
create index if not exists trader_standings_rank_return_idx on trader_standings (rank_return);
create index if not exists trader_standings_is_bot_idx on trader_standings (is_bot, rank_value);

create table if not exists seasons (
  id bigint generated always as identity primary key,
  kind text not null,
  period_key text not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  status text not null default 'open',
  closed_at timestamptz,
  constraint seasons_kind_check check (kind in ('weekly', 'monthly')),
  constraint seasons_status_check check (status in ('open', 'closed')),
  constraint seasons_period_unique unique (kind, period_key)
);

create table if not exists season_entries (
  season_id bigint not null references seasons (id) on delete cascade,
  user_id bigint not null references users (id) on delete cascade,
  start_value numeric(18, 6) not null,
  start_bonus_net numeric(18, 6) not null default 0,
  live_value numeric(18, 6) not null,
  live_return_pct numeric(12, 4) not null default 0,
  live_rank integer,
  end_value numeric(18, 6),
  end_return_pct numeric(12, 4),
  final_rank integer,
  constraint season_entries_pk primary key (season_id, user_id)
);

create index if not exists season_entries_live_rank_idx on season_entries (season_id, live_rank);
create index if not exists season_entries_final_rank_idx on season_entries (season_id, final_rank);

create table if not exists divisions (
  id bigint generated always as identity primary key,
  season_id bigint not null references seasons (id) on delete cascade,
  tier integer not null,
  group_index integer not null,
  name text not null,
  constraint divisions_tier_positive check (tier >= 1),
  constraint divisions_group_unique unique (season_id, tier, group_index)
);

create table if not exists division_members (
  division_id bigint not null references divisions (id) on delete cascade,
  user_id bigint not null references users (id) on delete cascade,
  live_rank integer,
  live_return_pct numeric(12, 4) not null default 0,
  final_rank integer,
  outcome text,
  constraint division_members_pk primary key (division_id, user_id),
  constraint division_members_outcome_check check (
    outcome is null or outcome in ('promoted', 'relegated', 'stayed')
  )
);

create index if not exists division_members_user_idx on division_members (user_id);

create table if not exists trader_division_tier (
  user_id bigint primary key references users (id) on delete cascade,
  tier integer not null default 1,
  constraint trader_division_tier_positive check (tier >= 1)
);

create table if not exists friend_leagues (
  id bigint generated always as identity primary key,
  name text not null,
  owner_user_id bigint not null references users (id) on delete cascade,
  invite_code text not null,
  created_at timestamptz not null default now(),
  constraint friend_leagues_name_len check (char_length(name) between 3 and 32),
  constraint friend_leagues_code_unique unique (invite_code)
);

create table if not exists friend_league_members (
  league_id bigint not null references friend_leagues (id) on delete cascade,
  user_id bigint not null references users (id) on delete cascade,
  joined_at timestamptz not null default now(),
  constraint friend_league_members_pk primary key (league_id, user_id)
);

create index if not exists friend_league_members_user_idx on friend_league_members (user_id);

create table if not exists trader_badges (
  id bigint generated always as identity primary key,
  user_id bigint not null references users (id) on delete cascade,
  season_id bigint references seasons (id) on delete set null,
  badge_key text not null,
  label text not null,
  awarded_at timestamptz not null default now(),
  constraint trader_badges_unique unique (user_id, badge_key, season_id)
);

create index if not exists trader_badges_user_idx on trader_badges (user_id, awarded_at desc);

create table if not exists season_result_views (
  user_id bigint not null references users (id) on delete cascade,
  season_id bigint not null references seasons (id) on delete cascade,
  seen_at timestamptz not null default now(),
  constraint season_result_views_pk primary key (user_id, season_id)
);

create table if not exists competition_meta (
  key text primary key,
  value text not null,
  updated_at timestamptz not null default now()
);
