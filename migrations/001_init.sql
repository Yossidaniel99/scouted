create table users (
  id bigint generated always as identity primary key,
  nickname text not null,
  nickname_normalized text not null,
  cash numeric(14, 2) not null default 10000,
  is_house boolean not null default false,
  created_at timestamptz not null default now(),
  constraint users_nickname_len check (char_length(nickname) between 3 and 16),
  constraint users_nickname_chars check (nickname ~ '^[A-Za-z0-9_]+$'),
  constraint users_cash_nonnegative check (cash >= 0),
  constraint users_nickname_unique unique (nickname),
  constraint users_nickname_normalized_unique unique (nickname_normalized)
);

create table sessions (
  id bigint generated always as identity primary key,
  user_id bigint not null references users (id),
  token_hash text not null,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  constraint sessions_token_hash_unique unique (token_hash)
);

create index sessions_user_id_idx on sessions (user_id);

create table holdings (
  user_id bigint not null references users (id),
  player_id text not null,
  shares integer not null,
  avg_cost numeric(14, 4) not null,
  constraint holdings_pk primary key (user_id, player_id),
  constraint holdings_shares_positive check (shares > 0),
  constraint holdings_avg_cost_positive check (avg_cost > 0)
);

create index holdings_player_id_idx on holdings (player_id);

create table trades (
  id bigint generated always as identity primary key,
  user_id bigint not null references users (id),
  player_id text not null,
  side text not null,
  shares integer not null,
  price numeric(14, 4) not null,
  total numeric(14, 2) not null,
  created_at timestamptz not null default now(),
  constraint trades_side_check check (side in ('buy', 'sell')),
  constraint trades_shares_positive check (shares > 0),
  constraint trades_price_positive check (price > 0),
  constraint trades_total_positive check (total > 0)
);

create index trades_user_id_created_at_idx on trades (user_id, created_at desc);

create table rate_limits (
  bucket text primary key,
  hits integer not null,
  window_start timestamptz not null
);

insert into users (nickname, nickname_normalized, cash, is_house) values
  ('NorthBank', 'northbank', 4000.00, true),
  ('LaMasia', 'lamasia', 2875.00, true),
  ('Wonderkid', 'wonderkid', 3550.00, true),
  ('OldGuard', 'oldguard', 1450.00, true),
  ('ScoutBR', 'scoutbr', 4120.00, true),
  ('PitchSide', 'pitchside', 2680.00, true);

insert into holdings (user_id, player_id, shares, avg_cost)
select u.id, v.player_id, v.shares, v.avg_cost
from users u
join (
  values
    ('northbank', 'yamal', 25, 168.4000),
    ('northbank', 'nwaneri', 20, 42.1000),
    ('northbank', 'dowman', 40, 13.8000),
    ('lamasia', 'cubarsi', 30, 74.2000),
    ('lamasia', 'yamal', 12, 171.0000),
    ('lamasia', 'bernal', 40, 22.5000),
    ('wonderkid', 'endrick', 28, 54.6000),
    ('wonderkid', 'estevao', 22, 63.8000),
    ('wonderkid', 'mastantuono', 30, 41.2000),
    ('oldguard', 'haaland', 18, 188.0000),
    ('oldguard', 'mbappe', 14, 172.5000),
    ('oldguard', 'kane', 20, 84.0000),
    ('scoutbr', 'estevao', 30, 61.4000),
    ('scoutbr', 'endrick', 24, 52.9000),
    ('scoutbr', 'vitorreis', 35, 27.6000),
    ('pitchside', 'palmer', 16, 112.0000),
    ('pitchside', 'saka', 12, 128.5000),
    ('pitchside', 'lewisskelly', 22, 46.8000)
) as v(nickname_normalized, player_id, shares, avg_cost)
  on u.nickname_normalized = v.nickname_normalized;
