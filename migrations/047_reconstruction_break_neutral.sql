-- Rebuild reconstructed histories so off-season and international-break days
-- carry the last club-match value forward. Live prices are not rewritten.

alter table price_reconstruction_meta
  add column if not exists break_neutral_version integer not null default 0;

update price_reconstruction_state
set status = 'pending', updated_at = now()
where status in ('complete', 'error', 'in_progress')
  and exists (
    select 1 from price_reconstruction_meta
    where singleton = true and break_neutral_version < 1
  );

update price_reconstruction_meta
set break_neutral_version = 1, updated_at = now()
where singleton = true and break_neutral_version < 1;
