import { randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { asNumber, sql, withTransaction } from "./db";
import { STARTING_CASH } from "./format";
import { avatarUrlFor } from "./avatar-url";
import { reservedNameError } from "./display-name";
import { hashToken } from "./session-token";

export { avatarUrlFor };

export { hashToken };

export const SESSION_COOKIE = "scouted_session";
export const AUTH_SESSION_COOKIES = [
  "authjs.session-token",
  "__Secure-authjs.session-token",
] as const;
const SESSION_DAYS = 365;

export type SessionUser = {
  id: number;
  nickname: string;
  displayName: string;
  cash: number;
  portfolioValue: number;
  dayChangePct: number;
  isGuest: boolean;
  avatarUrl: string;
};

const NICKNAME_RE = /^[A-Za-z0-9_]{3,16}$/;

export function normalizeNickname(raw: string): string | null {
  const nickname = raw.trim();
  if (!NICKNAME_RE.test(nickname)) return null;
  return nickname;
}

type SessionRow = {
  id: string | number;
  nickname: string;
  display_name: string | null;
  cash: string | number;
  is_guest: boolean | null;
  photo_updated_at: string | Date | null;
  portfolio_value: string | number | null;
};

async function userFromToken(token: string): Promise<SessionUser | null> {
  if (!token || token.length < 16 || token.length > 256) return null;
  const rows = await sql<SessionRow>(
    `select u.id, u.nickname, u.display_name, u.cash, u.is_guest, u.portfolio_value, p.updated_at as photo_updated_at
     from sessions s
     join users u on u.id = s.user_id
     left join profile_photos p on p.user_id = u.id
     where s.token_hash = $1
       and s.expires_at > now()
       and u.is_house = false
       and u.is_bot = false
       and u.deleted_at is null
     limit 1`,
    [hashToken(token)],
  );
  const row = rows[0];
  if (!row) return null;
  const id = asNumber(row.id);
  const displayName = row.display_name || row.nickname;
  const cash = asNumber(row.cash);
  let portfolioValue = asNumber(row.portfolio_value ?? cash);
  let dayChangePct = 0;
  try {
    const { readHeaderSnapshot } = await import("./header-snapshot");
    const snap = await readHeaderSnapshot(id);
    portfolioValue = snap.portfolioValue;
    dayChangePct = snap.dayChangePct;
  } catch {
    portfolioValue = cash;
  }
  return {
    id,
    nickname: row.nickname,
    displayName,
    cash,
    portfolioValue,
    dayChangePct,
    isGuest: row.is_guest !== false,
    avatarUrl: avatarUrlFor(id, row.photo_updated_at ?? displayName),
  };
}

export async function getSessionUser(): Promise<SessionUser | null> {
  const jar = await cookies();
  for (const name of AUTH_SESSION_COOKIES) {
    const token = jar.get(name)?.value;
    if (!token) continue;
    const user = await userFromToken(token);
    if (user) return user;
  }
  const guest = jar.get(SESSION_COOKIE)?.value;
  if (!guest) return null;
  return userFromToken(guest);
}

export async function createUserSession(nickname: string): Promise<{
  user: SessionUser;
  token: string;
}> {
  const normalized = nickname.toLowerCase();
  if (reservedNameError(nickname)) {
    throw new NicknameTakenError();
  }
  const token = randomBytes(32).toString("hex");
  const tokenHash = hashToken(token);

  const user = await withTransaction(async (tx) => {
    const existing = await tx.query<{ id: string | number }>(
      "select id from users where nickname_normalized = $1 limit 1",
      [normalized],
    );
    if (existing.rows[0]) {
      throw new NicknameTakenError();
    }
    const displayTaken = await tx.query<{ id: string | number }>(
      `select id from users
       where display_name_normalized = $1 and deleted_at is null
       limit 1`,
      [normalized],
    );
    if (displayTaken.rows[0]) {
      throw new NicknameTakenError();
    }
    const inserted = await tx.query<{
      id: string | number;
      nickname: string;
      display_name: string;
      cash: string | number;
    }>(
      `insert into users (
         nickname, nickname_normalized, display_name, display_name_normalized,
         cash, is_house, is_guest, avatar_kind
       )
       values ($1, $2, $1, $2, $3, false, true, 'generated')
       returning id, nickname, display_name, cash`,
      [nickname, normalized, STARTING_CASH],
    );
    const row = inserted.rows[0];
    await tx.query(
      `insert into sessions (user_id, token_hash, expires_at, session_kind)
       values ($1, $2, now() + interval '365 days', 'guest')`,
      [row.id, tokenHash],
    );
    const id = asNumber(row.id);
    return {
      id,
      nickname: row.nickname,
      displayName: row.display_name,
      cash: asNumber(row.cash),
      portfolioValue: asNumber(row.cash),
      dayChangePct: 0,
      isGuest: true,
      avatarUrl: avatarUrlFor(id, row.display_name),
    };
  });

  return { user, token };
}

export async function destroySession(token: string | undefined): Promise<void> {
  if (!token) return;
  await sql("delete from sessions where token_hash = $1", [hashToken(token)]);
}

export async function destroyCurrentSessions(): Promise<void> {
  const jar = await cookies();
  const tokens = [
    jar.get(SESSION_COOKIE)?.value,
    ...AUTH_SESSION_COOKIES.map((name) => jar.get(name)?.value),
  ].filter((value): value is string => Boolean(value));
  for (const token of tokens) {
    await destroySession(token);
  }
}

export function sessionCookieOptions() {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_DAYS * 24 * 60 * 60,
  };
}

export class NicknameTakenError extends Error {
  constructor() {
    super("That nickname is taken");
    this.name = "NicknameTakenError";
  }
}

export async function hitRateLimit(
  bucket: string,
  limit: number,
  windowMs: number,
): Promise<boolean> {
  const rows = await sql<{ hits: number | string }>(
    `insert into rate_limits (bucket, hits, window_start)
     values ($1, 1, now())
     on conflict (bucket) do update
       set hits = case
         when rate_limits.window_start < now() - ($2::int * interval '1 millisecond')
           then 1
         else rate_limits.hits + 1
       end,
       window_start = case
         when rate_limits.window_start < now() - ($2::int * interval '1 millisecond')
           then now()
         else rate_limits.window_start
       end
     returning hits`,
    [bucket, windowMs],
  );
  return asNumber(rows[0]?.hits) > limit;
}
