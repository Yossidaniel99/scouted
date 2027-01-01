import { randomBytes } from "node:crypto";
import {
  uniqueDisplayName,
  uniqueNickname,
  type LinkedUser,
} from "./accounts";
import { asNumber, sql, withTransaction, type Queryable } from "./db";
import { displayNameKey } from "./display-name";
import { STARTING_CASH } from "./format";
import {
  hashPassword,
  validatePassword,
  verifyPassword,
  verifyPasswordOrDummy,
} from "./password";
import { hashToken } from "./session-token";
import { validateUsername } from "./username";

export const GENERIC_LOGIN_ERROR = "wrong username or password";

export type PasswordUser = LinkedUser & {
  username: string;
  isGuest: boolean;
};

export type RegisterResult = {
  user: PasswordUser;
  linkedGuest: boolean;
};

export class PasswordAuthError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = "PasswordAuthError";
    this.status = status;
  }
}

type PasswordRow = {
  id: string | number;
  nickname: string;
  display_name: string;
  email: string | null;
  oauth_image_url: string | null;
  username: string | null;
  username_normalized: string | null;
  password_hash: string | null;
  is_guest: boolean;
  is_house: boolean;
  deleted_at: string | Date | null;
  name_changed_at?: string | Date | null;
};

function toPasswordUser(row: PasswordRow): PasswordUser {
  if (!row.username) {
    throw new PasswordAuthError("Account is missing a username", 500);
  }
  return {
    id: asNumber(row.id),
    nickname: row.nickname,
    displayName: row.display_name,
    email: row.email,
    image: row.oauth_image_url,
    username: row.username,
    isGuest: row.is_guest !== false,
  };
}

async function usernameTaken(
  tx: Queryable,
  normalized: string,
  exceptUserId?: number,
): Promise<boolean> {
  const rows = await tx.query<{ id: string | number }>(
    `select id from users
     where username_normalized = $1 and deleted_at is null
     limit 1`,
    [normalized],
  );
  const owner = rows.rows[0] ? asNumber(rows.rows[0].id) : null;
  return Boolean(owner && owner !== exceptUserId);
}

async function loadPasswordRow(
  tx: Queryable,
  userId: number,
): Promise<PasswordRow | null> {
  const rows = await tx.query<PasswordRow>(
    `select id, nickname, display_name, email, oauth_image_url, username,
            username_normalized, password_hash, is_guest, is_house, deleted_at,
            name_changed_at
     from users
     where id = $1
     limit 1`,
    [userId],
  );
  return rows.rows[0] ?? null;
}

async function findByUsername(normalized: string): Promise<PasswordRow | null> {
  const rows = await sql<PasswordRow>(
    `select id, nickname, display_name, email, oauth_image_url, username,
            username_normalized, password_hash, is_guest, is_house, deleted_at
     from users
     where username_normalized = $1
       and deleted_at is null
       and is_house = false
       and is_bot = false
     limit 1`,
    [normalized],
  );
  return rows[0] ?? null;
}

export async function createPasswordSession(userId: number): Promise<string> {
  const token = randomBytes(32).toString("hex");
  await sql(
    `insert into sessions (user_id, token_hash, expires_at, session_kind)
     values ($1, $2, now() + interval '365 days', 'password')`,
    [userId, hashToken(token)],
  );
  return token;
}

export async function getPasswordAccount(userId: number): Promise<{
  username: string | null;
  hasPassword: boolean;
  hasGoogle: boolean;
  isGuest: boolean;
} | null> {
  const rows = await sql<{
    username: string | null;
    password_hash: string | null;
    is_guest: boolean;
    google: string | number;
  }>(
    `select u.username, u.password_hash, u.is_guest,
            (select count(*) from oauth_accounts a
              where a.user_id = u.id and a.provider = 'google') as google
     from users u
     where u.id = $1 and u.deleted_at is null and u.is_house = false
     limit 1`,
    [userId],
  );
  const row = rows[0];
  if (!row) return null;
  return {
    username: row.username,
    hasPassword: Boolean(row.password_hash),
    hasGoogle: asNumber(row.google) > 0,
    isGuest: row.is_guest !== false,
  };
}

export async function registerPasswordAccount(input: {
  username: unknown;
  password: unknown;
  guestUserId?: number | null;
}): Promise<RegisterResult> {
  const username = validateUsername(input.username);
  if (!username.ok) throw new PasswordAuthError(username.error, 400);
  const password = validatePassword(input.password, username.username);
  if (!password.ok) throw new PasswordAuthError(password.error, 400);
  const passwordHash = await hashPassword(password.password);

  return withTransaction(async (tx) => {
    if (await usernameTaken(tx, username.normalized)) {
      throw new PasswordAuthError("That username is taken", 409);
    }

    const guestId = input.guestUserId ?? null;
    if (guestId) {
      const guest = await loadPasswordRow(tx, guestId);
      if (
        guest &&
        !guest.is_house &&
        !guest.deleted_at &&
        guest.is_guest &&
        !guest.password_hash
      ) {
        await tx.query(
          `update users
           set username = $2,
               username_normalized = $3,
               password_hash = $4,
               password_set_at = now(),
               is_guest = false
           where id = $1`,
          [guestId, username.username, username.normalized, passwordHash],
        );
        const { defaultDisplayNameOnRegister } = await import("./registration-name");
        await defaultDisplayNameOnRegister(tx, {
          userId: guestId,
          preferred: username.username,
          displayName: guest.display_name,
          nickname: guest.nickname,
          nameChangedAt: guest.name_changed_at,
        });
        const linked = await loadPasswordRow(tx, guestId);
        if (!linked) throw new PasswordAuthError("Could not create the account", 500);
        return { user: toPasswordUser(linked), linkedGuest: true };
      }
    }

    const nickname = await uniqueNickname(tx, username.username);
    const displayName = await uniqueDisplayName(tx, username.username);
    const inserted = await tx.query<PasswordRow>(
      `insert into users (
         nickname, nickname_normalized, display_name, display_name_normalized,
         cash, is_house, is_guest, avatar_kind,
         username, username_normalized, password_hash, password_set_at
       ) values ($1, $2, $3, $4, $5, false, false, 'generated', $6, $7, $8, now())
       returning id, nickname, display_name, email, oauth_image_url, username,
                 username_normalized, password_hash, is_guest, is_house, deleted_at`,
      [
        nickname,
        nickname.toLowerCase(),
        displayName,
        displayNameKey(displayName),
        STARTING_CASH,
        username.username,
        username.normalized,
        passwordHash,
      ],
    );
    return { user: toPasswordUser(inserted.rows[0]), linkedGuest: false };
  });
}

export async function authenticatePasswordAccount(input: {
  username: unknown;
  password: unknown;
}): Promise<PasswordUser> {
  const username =
    typeof input.username === "string" ? input.username.trim() : "";
  const password = typeof input.password === "string" ? input.password : "";
  const normalized = username.toLowerCase();
  const row = normalized ? await findByUsername(normalized) : null;
  const matched = await verifyPasswordOrDummy(row?.password_hash, password);
  if (!row || !row.password_hash || !matched || !row.username) {
    throw new PasswordAuthError(GENERIC_LOGIN_ERROR, 401);
  }
  return toPasswordUser(row);
}

export async function setUsernamePassword(input: {
  userId: number;
  username: unknown;
  password: unknown;
}): Promise<PasswordUser> {
  const username = validateUsername(input.username);
  if (!username.ok) throw new PasswordAuthError(username.error, 400);
  const password = validatePassword(input.password, username.username);
  if (!password.ok) throw new PasswordAuthError(password.error, 400);
  const passwordHash = await hashPassword(password.password);

  return withTransaction(async (tx) => {
    const current = await loadPasswordRow(tx, input.userId);
    if (!current || current.deleted_at || current.is_house) {
      throw new PasswordAuthError("Account not found", 404);
    }
    if (current.is_guest) {
      throw new PasswordAuthError("Create an account from the sign-in page", 400);
    }
    if (current.password_hash) {
      throw new PasswordAuthError("This account already has a password", 409);
    }
    if (await usernameTaken(tx, username.normalized, input.userId)) {
      throw new PasswordAuthError("That username is taken", 409);
    }
    await tx.query(
      `update users
       set username = $2,
           username_normalized = $3,
           password_hash = $4,
           password_set_at = now(),
           is_guest = false
       where id = $1`,
      [input.userId, username.username, username.normalized, passwordHash],
    );
    const next = await loadPasswordRow(tx, input.userId);
    if (!next) throw new PasswordAuthError("Account not found", 404);
    return toPasswordUser(next);
  });
}

export async function changePassword(input: {
  userId: number;
  currentPassword: unknown;
  newPassword: unknown;
  keepTokenHash?: string | null;
}): Promise<void> {
  const currentPassword =
    typeof input.currentPassword === "string" ? input.currentPassword : "";
  const current = await sql<PasswordRow>(
    `select id, nickname, display_name, email, oauth_image_url, username,
            username_normalized, password_hash, is_guest, is_house, deleted_at
     from users
     where id = $1 and deleted_at is null
     limit 1`,
    [input.userId],
  );
  const row = current[0];
  if (!row?.password_hash || !row.username) {
    throw new PasswordAuthError("This account does not have a password yet", 400);
  }
  const matches = await verifyPassword(row.password_hash, currentPassword);
  if (!matches) {
    throw new PasswordAuthError("Current password is wrong", 401);
  }
  const next = validatePassword(input.newPassword, row.username);
  if (!next.ok) throw new PasswordAuthError(next.error, 400);
  if (next.password === currentPassword) {
    throw new PasswordAuthError("Choose a different password", 400);
  }
  const passwordHash = await hashPassword(next.password);
  await withTransaction(async (tx) => {
    await tx.query(
      `update users
       set password_hash = $2, password_set_at = now()
       where id = $1`,
      [input.userId, passwordHash],
    );
    if (input.keepTokenHash) {
      await tx.query(
        `delete from sessions
         where user_id = $1 and token_hash <> $2`,
        [input.userId, input.keepTokenHash],
      );
    } else {
      await tx.query("delete from sessions where user_id = $1", [input.userId]);
    }
  });
}
