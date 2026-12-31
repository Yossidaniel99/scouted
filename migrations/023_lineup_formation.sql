-- Starting XI formations. Holdings were already cleared by the play-money reset,
-- so no position migration is required. Default 4-3-3 for humans and bots.

alter table users
  add column if not exists formation text not null default '4-3-3';

alter table users
  drop constraint if exists users_formation_check;

alter table users
  add constraint users_formation_check
  check (formation in ('4-3-3', '4-4-2', '3-5-2'));
