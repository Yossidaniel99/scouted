-- Join reconciliation v2: reconstructed series are level-rescaled to the live
-- join price instead of being walked backward under the daily cap.
-- Requeue every finished player once so stored series are rebuilt with v2.
-- Only reconstruction tables are touched; live prices, trades and balances are not.

alter table price_reconstruction_meta
  add column if not exists join_version integer not null default 1;

update price_reconstruction_state
set status = 'pending', updated_at = now()
where status in ('complete', 'error', 'in_progress')
  and exists (
    select 1 from price_reconstruction_meta
    where singleton = true and join_version < 2
  );

update price_reconstruction_meta
set join_version = 2, updated_at = now()
where singleton = true and join_version < 2;
