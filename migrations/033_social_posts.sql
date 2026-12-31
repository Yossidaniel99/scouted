-- Posted X/Twitter items for the content engine. One row per recorded tweet.
-- Candidates read this table for the 3-day player cooldown and per-template daily caps.

create table if not exists social_posts (
  id bigint generated always as identity primary key,
  template_id text not null,
  entity_id text not null,
  post_date date not null,
  text text not null,
  tweet_id text,
  posted_at timestamptz not null default now(),
  status text not null default 'posted',
  constraint social_posts_status_check check (status in ('posted', 'failed', 'skipped')),
  constraint social_posts_template_len check (char_length(template_id) between 1 and 64),
  constraint social_posts_entity_len check (char_length(entity_id) between 1 and 128),
  constraint social_posts_text_len check (char_length(text) between 1 and 1000)
);

create unique index if not exists social_posts_tweet_id_uidx
  on social_posts (tweet_id)
  where tweet_id is not null;

create index if not exists social_posts_date_template_idx
  on social_posts (post_date, template_id);

create index if not exists social_posts_entity_date_idx
  on social_posts (entity_id, post_date desc);
