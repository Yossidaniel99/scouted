-- Real accounts, profile fields, OAuth links, and stored avatars.
-- Safe on existing production data: new columns are nullable or have defaults,
-- existing nicknames are copied into display names, and no rows are deleted.

alter table users add column if not exists display_name text;
alter table users add column if not exists display_name_normalized text;
alter table users add column if not exists email text;
alter table users add column if not exists email_verified_at timestamptz;
alter table users add column if not exists oauth_image_url text;
alter table users add column if not exists avatar_kind text not null default 'generated';
alter table users add column if not exists is_guest boolean not null default true;
alter table users add column if not exists name_changed_at timestamptz;
alter table users add column if not exists deleted_at timestamptz;

update users
set
  display_name = coalesce(display_name, nickname),
  display_name_normalized = coalesce(display_name_normalized, nickname_normalized)
where display_name is null or display_name_normalized is null;

update users
set is_guest = false
where is_house = true;

alter table users alter column display_name set not null;
alter table users alter column display_name_normalized set not null;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'users_display_name_len'
  ) then
    alter table users
      add constraint users_display_name_len
      check (char_length(display_name) between 3 and 24);
  end if;
  if not exists (
    select 1 from pg_constraint where conname = 'users_avatar_kind_check'
  ) then
    alter table users
      add constraint users_avatar_kind_check
      check (avatar_kind in ('generated', 'oauth', 'upload'));
  end if;
end $$;

create unique index if not exists users_display_name_normalized_active_uidx
  on users (display_name_normalized)
  where deleted_at is null;

create unique index if not exists users_email_active_uidx
  on users (lower(email))
  where email is not null and deleted_at is null;

alter table sessions add column if not exists expires_at timestamptz;
alter table sessions add column if not exists session_kind text not null default 'guest';

update sessions
set expires_at = coalesce(expires_at, created_at + interval '365 days')
where expires_at is null;

alter table sessions alter column expires_at set default (now() + interval '365 days');
alter table sessions alter column expires_at set not null;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'sessions_kind_check'
  ) then
    alter table sessions
      add constraint sessions_kind_check
      check (session_kind in ('guest', 'oauth'));
  end if;
end $$;

create table if not exists oauth_accounts (
  id bigint generated always as identity primary key,
  user_id bigint not null references users (id),
  provider text not null,
  provider_account_id text not null,
  email text,
  image_url text,
  created_at timestamptz not null default now(),
  constraint oauth_accounts_provider_check
    check (provider in ('google', 'twitter', 'facebook', 'dev')),
  constraint oauth_accounts_provider_uid unique (provider, provider_account_id)
);

create index if not exists oauth_accounts_user_id_idx on oauth_accounts (user_id);

create table if not exists profile_photos (
  user_id bigint primary key references users (id),
  bytes bytea not null,
  content_type text not null default 'image/webp',
  width integer not null,
  height integer not null,
  updated_at timestamptz not null default now(),
  constraint profile_photos_content_type_check check (content_type = 'image/webp'),
  constraint profile_photos_size_check check (octet_length(bytes) between 32 and 200000)
);

create table if not exists name_change_log (
  id bigint generated always as identity primary key,
  user_id bigint not null references users (id),
  old_name text not null,
  new_name text not null,
  created_at timestamptz not null default now()
);

create index if not exists name_change_log_user_created_idx
  on name_change_log (user_id, created_at desc);

create table if not exists auth_verification_tokens (
  identifier text not null,
  token text not null,
  expires timestamptz not null,
  primary key (identifier, token)
);

create table if not exists data_deletion_requests (
  confirmation_code text primary key,
  provider text,
  provider_account_id text,
  user_id bigint,
  status text not null default 'completed',
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  constraint data_deletion_status_check check (status in ('pending', 'completed', 'not_found'))
);

create or replace function users_default_display_name()
returns trigger as $$
begin
  if new.display_name is null or btrim(new.display_name) = '' then
    new.display_name := new.nickname;
  end if;
  if new.display_name_normalized is null or btrim(new.display_name_normalized) = '' then
    new.display_name_normalized := lower(new.display_name);
  end if;
  return new;
end;
$$ language plpgsql;

drop trigger if exists users_default_display_name_trg on users;
create trigger users_default_display_name_trg
before insert or update on users
for each row execute procedure users_default_display_name();
