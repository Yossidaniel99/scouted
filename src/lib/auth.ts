import { createHash, randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { asNumber, sql, withTransaction } from "./db";
import { STARTING_CASH } from "./format";

export const SESSION_COOKIE = "scouted_session";
const SESSION_DAYS = 365;

export type SessionUser = {
  id: number;
  nickname: string;
  cash: number;
};

const NICKNAME_RE = /^[A-Za-z0-9_]{3,16}$/;

export function normalizeNickname(raw: string): string | null {
  const nickname = raw.trim();
  if (!NICKNAME_RE.test(nickname)) return null;
  return nickname;
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export async function getSessionUser(): Promise<SessionUser | null> {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (!token || token.length < 32 || token.length > 128) return null;
  const rows = await sql<{
    id: string | number;
    nickname: string;
    cash: string | number;
  }>(
    `select u.id, u.nickname, u.cash
     from sessions s
     join users u on u.id = s.user_id
     where s.token_hash = $1 and u.is_house = false
     limit 1`,
    [hashToken(token)],
  );
  const row = rows[0];
  if (!row) return null;
  return {
    id: asNumber(row.id),
    nickname: row.nickname,
    cash: asNumber(row.cash),
  };
}

export async function createUserSession(nickname: string): Promise<{
  user: SessionUser;
  token: string;
}> {
  const normalized = nickname.toLowerCase();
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
    const inserted = await tx.query<{
      id: string | number;
      nickname: string;
      cash: string | number;
    }>(
      `insert into users (nickname, nickname_normalized, cash, is_house)
       values ($1, $2, $3, false)
       returning id, nickname, cash`,
      [nickname, normalized, STARTING_CASH],
    );
    const row = inserted.rows[0];
    await tx.query(
      "insert into sessions (user_id, token_hash) values ($1, $2)",
      [row.id, tokenHash],
    );
    return {
      id: asNumber(row.id),
      nickname: row.nickname,
      cash: asNumber(row.cash),
    };
  });

  return { user, token };
}

export async function destroySession(token: string | undefined): Promise<void> {
  if (!token) return;
  await sql("delete from sessions where token_hash = $1", [hashToken(token)]);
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
