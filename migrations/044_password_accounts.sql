-- Username + password accounts. Email is not required.
-- Usernames are case-insensitive unique among active players.
-- Password hashes are stored; plaintext passwords are never written.
-- Login lockouts live in Postgres so they survive restarts.

alter table users add column if not exists username text;
alter table users add column if not exists username_normalized text;
alter table users add column if not exists password_hash text;
alter table users add column if not exists password_set_at timestamptz;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'users_username_len'
  ) then
    alter table users
      add constraint users_username_len
      check (
        username is null
        or char_length(username) between 3 and 20
      );
  end if;
  if not exists (
    select 1 from pg_constraint where conname = 'users_username_chars'
  ) then
    alter table users
      add constraint users_username_chars
      check (
        username is null
        or username ~ '^[A-Za-z0-9_]+$'
      );
  end if;
  if not exists (
    select 1 from pg_constraint where conname = 'users_password_pair'
  ) then
    alter table users
      add constraint users_password_pair
      check (
        (username is null and username_normalized is null and password_hash is null)
        or (
          username is not null
          and username_normalized is not null
          and password_hash is not null
        )
      );
  end if;
end $$;

create unique index if not exists users_username_normalized_active_uidx
  on users (username_normalized)
  where username_normalized is not null and deleted_at is null;

alter table sessions drop constraint if exists sessions_kind_check;
alter table sessions
  add constraint sessions_kind_check
  check (session_kind in ('guest', 'oauth', 'password'));

create table if not exists auth_login_guards (
  bucket text primary key,
  failures integer not null default 0,
  window_start timestamptz not null default now(),
  locked_until timestamptz,
  lockouts integer not null default 0,
  updated_at timestamptz not null default now(),
  constraint auth_login_guards_failures_nonnegative check (failures >= 0),
  constraint auth_login_guards_lockouts_nonnegative check (lockouts >= 0)
);

create index if not exists auth_login_guards_locked_until_idx
  on auth_login_guards (locked_until)
  where locked_until is not null;
