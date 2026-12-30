-- Labeled bot traders and the Exchange XI Index.
-- Safe on production: additive columns/tables, and a one-time reset of the
-- six fabricated house-scout books so they start today with 10,000 coins.

alter table users add column if not exists is_bot boolean not null default false;
alter table users add column if not exists bot_persona text;
alter table users add column if not exists bot_params jsonb;
alter table users add column if not exists avatar_seed text;
alter table users add column if not exists bot_trades_on date;
alter table users add column if not exists bot_trades_today integer not null default 0;

create index if not exists users_is_bot_idx on users (is_bot);
create index if not exists users_is_bot_created_idx on users (is_bot, created_at);

create table if not exists game_meta (
  key text primary key,
  value text not null,
  updated_at timestamptz not null default now()
);

create table if not exists index_history (
  index_date date primary key,
  level numeric(16, 6) not null,
  daily_return_pct numeric(10, 4) not null,
  constituent_count integer not null,
  method text not null default 'equal_weight_chain',
  recorded_at timestamptz not null default now(),
  constraint index_history_level_positive check (level > 0),
  constraint index_history_count_nonnegative check (constituent_count >= 0)
);

-- Convert the old unlabeled house scouts into labeled bots and wipe their
-- fabricated holdings and cash so they start from the same 10,000 as humans.
update users
set
  is_bot = true,
  cash = 10000,
  bot_persona = case nickname_normalized
    when 'northbank' then 'bluechip'
    when 'lamasia' then 'wonderkid'
    when 'wonderkid' then 'wonderkid'
    when 'oldguard' then 'bluechip'
    when 'scoutbr' then 'league'
    when 'pitchside' then 'form'
    else coalesce(bot_persona, 'value')
  end,
  avatar_seed = coalesce(avatar_seed, nickname_normalized),
  bot_trades_today = 0,
  bot_trades_on = null
where is_house = true;

delete from holdings
where user_id in (select id from users where is_house = true);

delete from trades
where user_id in (select id from users where is_house = true);

insert into game_meta (key, value)
values ('legacy_house_reset', '1')
on conflict (key) do nothing;
