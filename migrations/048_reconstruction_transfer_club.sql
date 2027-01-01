-- Rebuild reconstructed histories so a summer transfer is priced from the
-- destination club's league and last standing. Live prices are not rewritten.

alter table price_reconstruction_meta
  add column if not exists transfer_club_version integer not null default 0;

update price_reconstruction_state
set status = 'pending', updated_at = now()
where status in ('complete', 'error', 'in_progress')
  and exists (
    select 1 from price_reconstruction_meta
    where singleton = true and transfer_club_version < 1
  );

update price_reconstruction_meta
set transfer_club_version = 1, updated_at = now()
where singleton = true and transfer_club_version < 1;
