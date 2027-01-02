-- Rebuild reconstructed histories so a player who remains a regular after a
-- move cannot fall more than 40 percent below the pre-move model value.
-- Live prices are not rewritten.

alter table price_reconstruction_meta
  add column if not exists regular_move_floor_version integer not null default 0;

update price_reconstruction_state
set status = 'pending', updated_at = now()
where status in ('complete', 'error', 'in_progress')
  and exists (
    select 1 from price_reconstruction_meta
    where singleton = true and regular_move_floor_version < 1
  );

update price_reconstruction_meta
set regular_move_floor_version = 1, updated_at = now()
where singleton = true and regular_move_floor_version < 1;
