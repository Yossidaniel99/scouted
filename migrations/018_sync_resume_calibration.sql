-- Resume interrupted universe syncs, record calibration timing, and keep
-- extra-league strengths on the prior until a fit is marked complete.

alter table universe_sync_state
  add column if not exists sync_run_started_at timestamptz,
  add column if not exists sync_run_step text,
  add column if not exists last_sync_completed_at timestamptz,
  add column if not exists last_calibration_at timestamptz;

alter table league_strength_fit
  add column if not exists fit_status text not null default 'insufficient';
