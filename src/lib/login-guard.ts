import { asNumber, sql } from "./db";

export const LOGIN_FAILURE_LIMIT = 10;
export const LOGIN_WINDOW_MS = 15 * 60 * 1000;
export const LOGIN_LOCKOUT_MS = 15 * 60 * 1000;
export const LOGIN_LOCKOUT_CAP_MS = 24 * 60 * 60 * 1000;

export type GuardStatus = {
  locked: boolean;
  retryAfterMs: number;
};

type GuardRow = {
  failures: number | string;
  window_start: string | Date;
  locked_until: string | Date | null;
  lockouts: number | string;
};

function asDate(value: string | Date | null | undefined): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function loginGuardBuckets(usernameNormalized: string, ip: string): string[] {
  return [`user:${usernameNormalized}`, `ip:${ip || "unknown"}`];
}

export async function readLoginGuard(bucket: string): Promise<GuardStatus> {
  const rows = await sql<GuardRow>(
    `select failures, window_start, locked_until, lockouts
     from auth_login_guards
     where bucket = $1
     limit 1`,
    [bucket],
  );
  const row = rows[0];
  if (!row) return { locked: false, retryAfterMs: 0 };
  const lockedUntil = asDate(row.locked_until);
  if (lockedUntil && lockedUntil.getTime() > Date.now()) {
    return {
      locked: true,
      retryAfterMs: lockedUntil.getTime() - Date.now(),
    };
  }
  return { locked: false, retryAfterMs: 0 };
}

export async function assertLoginAllowed(
  usernameNormalized: string,
  ip: string,
): Promise<GuardStatus> {
  let retryAfterMs = 0;
  for (const bucket of loginGuardBuckets(usernameNormalized, ip)) {
    const status = await readLoginGuard(bucket);
    if (status.locked) {
      retryAfterMs = Math.max(retryAfterMs, status.retryAfterMs);
    }
  }
  return { locked: retryAfterMs > 0, retryAfterMs };
}

export async function recordLoginFailure(
  usernameNormalized: string,
  ip: string,
): Promise<void> {
  for (const bucket of loginGuardBuckets(usernameNormalized, ip)) {
    await bumpFailure(bucket);
  }
}

export async function clearLoginFailures(
  usernameNormalized: string,
  ip: string,
): Promise<void> {
  await sql(
    `update auth_login_guards
     set failures = 0,
         window_start = now(),
         locked_until = null,
         lockouts = 0,
         updated_at = now()
     where bucket = $1 or bucket = $2`,
    [`user:${usernameNormalized}`, `ip:${ip || "unknown"}`],
  );
}

async function bumpFailure(bucket: string): Promise<void> {
  const rows = await sql<GuardRow>(
    `insert into auth_login_guards (bucket, failures, window_start, lockouts, updated_at)
     values ($1, 1, now(), 0, now())
     on conflict (bucket) do update
       set failures = case
         when auth_login_guards.locked_until is not null
           and auth_login_guards.locked_until > now()
           then auth_login_guards.failures
         when auth_login_guards.window_start < now() - ($2::int * interval '1 millisecond')
           then 1
         else auth_login_guards.failures + 1
       end,
       window_start = case
         when auth_login_guards.locked_until is not null
           and auth_login_guards.locked_until > now()
           then auth_login_guards.window_start
         when auth_login_guards.window_start < now() - ($2::int * interval '1 millisecond')
           then now()
         else auth_login_guards.window_start
       end,
       updated_at = now()
     returning failures, window_start, locked_until, lockouts`,
    [bucket, LOGIN_WINDOW_MS],
  );
  const row = rows[0];
  if (!row) return;
  const lockedUntil = asDate(row.locked_until);
  if (lockedUntil && lockedUntil.getTime() > Date.now()) return;
  if (asNumber(row.failures) < LOGIN_FAILURE_LIMIT) return;

  const lockouts = asNumber(row.lockouts) + 1;
  const duration = Math.min(
    LOGIN_LOCKOUT_MS * 2 ** (lockouts - 1),
    LOGIN_LOCKOUT_CAP_MS,
  );
  await sql(
    `update auth_login_guards
     set locked_until = now() + ($2::int * interval '1 millisecond'),
         lockouts = $3,
         failures = 0,
         window_start = now(),
         updated_at = now()
     where bucket = $1`,
    [bucket, duration, lockouts],
  );
}
