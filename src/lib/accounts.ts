import { randomBytes } from "node:crypto";
import { asNumber, sql, withTransaction, type Queryable } from "./db";
import {
  displayNameKey,
  nicknameFromDisplayName,
  reservedNameError,
  validateDisplayName,
} from "./display-name";
import { STARTING_CASH } from "./format";
import { hashToken } from "./session-token";

export type OAuthProfile = {
  provider: "google" | "twitter" | "facebook" | "dev";
  providerAccountId: string;
  email?: string | null;
  name?: string | null;
  image?: string | null;
};

export type LinkedUser = {
  id: number;
  nickname: string;
  displayName: string;
  email: string | null;
  image: string | null;
};

export type SignInResolution = {
  user: LinkedUser;
  linkedGuest: boolean;
  restoredExisting: boolean;
  switchedFromGuest: boolean;
};

function syntheticEmail(provider: string, providerAccountId: string): string {
  return `${providerAccountId}@${provider}.oauth.local`;
}

function realEmail(email: string | null | undefined): string | null {
  const value = email?.trim().toLowerCase() ?? "";
  if (!value || value.endsWith(".oauth.local")) return null;
  if (!value.includes("@")) return null;
  return value;
}

export async function uniqueNickname(
  tx: Queryable,
  preferred: string,
): Promise<string> {
  const base = nicknameFromDisplayName(preferred).slice(0, 12) || "scout";
  for (let i = 0; i < 40; i += 1) {
    const suffix = i === 0 ? "" : String(i + 1);
    const candidate = `${base}${suffix}`.slice(0, 16);
    if (candidate.length < 3) continue;
    if (reservedNameError(candidate)) continue;
    const rows = await tx.query<{ id: string | number }>(
      "select id from users where nickname_normalized = $1 limit 1",
      [candidate.toLowerCase()],
    );
    if (!rows.rows[0]) return candidate;
  }
  return `s${randomBytes(6).toString("hex")}`.slice(0, 16);
}

export async function uniqueDisplayName(
  tx: Queryable,
  preferred: string,
  exceptUserId?: number,
): Promise<string> {
  const validated = validateDisplayName(preferred);
  const base = validated.ok
    ? validated.displayName
    : nicknameFromDisplayName(preferred || "Scout");
  for (let i = 0; i < 50; i += 1) {
    const suffix = i === 0 ? "" : ` ${i + 1}`;
    const candidate = `${base}${suffix}`.slice(0, 24).trim();
    const check = validateDisplayName(candidate);
    if (!check.ok) continue;
    const rows = await tx.query<{ id: string | number }>(
      `select id from users
       where display_name_normalized = $1 and deleted_at is null
       limit 1`,
      [check.normalized],
    );
    const owner = rows.rows[0] ? asNumber(rows.rows[0].id) : null;
    if (!owner || owner === exceptUserId) return check.displayName;
  }
  return `Scout ${randomBytes(3).toString("hex")}`;
}

function toLinkedUser(row: {
  id: string | number;
  nickname: string;
  display_name: string;
  email: string | null;
  oauth_image_url: string | null;
}): LinkedUser {
  return {
    id: asNumber(row.id),
    nickname: row.nickname,
    displayName: row.display_name,
    email: row.email,
    image: row.oauth_image_url,
  };
}

export async function getLinkedUserById(id: number): Promise<LinkedUser | null> {
  const rows = await sql<{
    id: string | number;
    nickname: string;
    display_name: string;
    email: string | null;
    oauth_image_url: string | null;
  }>(
    `select id, nickname, display_name, email, oauth_image_url
     from users
     where id = $1 and is_house = false and deleted_at is null
     limit 1`,
    [id],
  );
  return rows[0] ? toLinkedUser(rows[0]) : null;
}

export async function getLinkedUserByEmail(email: string): Promise<LinkedUser | null> {
  const normalized = realEmail(email);
  if (!normalized) return null;
  const rows = await sql<{
    id: string | number;
    nickname: string;
    display_name: string;
    email: string | null;
    oauth_image_url: string | null;
  }>(
    `select id, nickname, display_name, email, oauth_image_url
     from users
     where lower(email) = $1 and deleted_at is null and is_house = false
     limit 1`,
    [normalized],
  );
  return rows[0] ? toLinkedUser(rows[0]) : null;
}

export async function getLinkedUserByAccount(
  provider: string,
  providerAccountId: string,
): Promise<LinkedUser | null> {
  const rows = await sql<{
    id: string | number;
    nickname: string;
    display_name: string;
    email: string | null;
    oauth_image_url: string | null;
  }>(
    `select u.id, u.nickname, u.display_name, u.email, u.oauth_image_url
     from oauth_accounts a
     join users u on u.id = a.user_id
     where a.provider = $1 and a.provider_account_id = $2
       and u.deleted_at is null and u.is_house = false
     limit 1`,
    [provider, providerAccountId],
  );
  return rows[0] ? toLinkedUser(rows[0]) : null;
}

async function userHasOAuth(tx: Queryable, userId: number): Promise<boolean> {
  const rows = await tx.query<{ n: string | number }>(
    "select count(*) as n from oauth_accounts where user_id = $1",
    [userId],
  );
  return asNumber(rows.rows[0]?.n) > 0;
}

async function attachAccount(
  tx: Queryable,
  userId: number,
  profile: OAuthProfile,
): Promise<void> {
  await tx.query(
    `insert into oauth_accounts (user_id, provider, provider_account_id, email, image_url)
     values ($1, $2, $3, $4, $5)
     on conflict (provider, provider_account_id) do nothing`,
    [
      userId,
      profile.provider,
      profile.providerAccountId,
      realEmail(profile.email),
      profile.image ?? null,
    ],
  );
}

async function applyOAuthProfile(
  tx: Queryable,
  userId: number,
  profile: OAuthProfile,
  opts: { setDisplayName: boolean },
): Promise<void> {
  const email = realEmail(profile.email);
  const image = profile.image?.trim() || null;
  if (opts.setDisplayName) {
    const displayName = await uniqueDisplayName(
      tx,
      profile.name?.trim() || "Scout",
      userId,
    );
    await tx.query(
      `update users
       set display_name = $2,
           display_name_normalized = $3,
           email = coalesce(email, $4),
           oauth_image_url = coalesce($5, oauth_image_url),
           avatar_kind = case
             when avatar_kind = 'upload' then avatar_kind
             when $5 is not null then 'oauth'
             else avatar_kind
           end,
           is_guest = false
       where id = $1`,
      [userId, displayName, displayNameKey(displayName), email, image],
    );
    return;
  }
  await tx.query(
    `update users
     set email = coalesce(email, $2),
         oauth_image_url = coalesce($3, oauth_image_url),
         avatar_kind = case
           when avatar_kind = 'upload' then avatar_kind
           when avatar_kind = 'generated' and $3 is not null then 'oauth'
           else avatar_kind
         end,
         is_guest = false
     where id = $1`,
    [userId, email, image],
  );
}

export async function prepareOAuthUser(input: {
  guestUserId?: number | null;
  name?: string | null;
  email?: string | null;
  image?: string | null;
}): Promise<LinkedUser> {
  return withTransaction(async (tx) => {
    const guestId = input.guestUserId ?? null;
    if (guestId) {
      const guestRows = await tx.query<{
        id: string | number;
        nickname: string;
        display_name: string;
        is_guest: boolean;
        is_house: boolean;
        deleted_at: string | Date | null;
        name_changed_at: string | Date | null;
      }>(
        `select id, nickname, display_name, is_guest, is_house, deleted_at, name_changed_at
         from users where id = $1 limit 1`,
        [guestId],
      );
      const guest = guestRows.rows[0];
      if (
        guest &&
        !guest.is_house &&
        !guest.deleted_at &&
        !(await userHasOAuth(tx, guestId))
      ) {
        await applyOAuthProfile(
          tx,
          guestId,
          {
            provider: "google",
            providerAccountId: "pending",
            email: input.email,
            name: input.name,
            image: input.image,
          },
          { setDisplayName: false },
        );
        const { defaultDisplayNameOnRegister } = await import("./registration-name");
        await defaultDisplayNameOnRegister(tx, {
          userId: guestId,
          preferred: input.name?.trim() || guest.nickname,
          displayName: guest.display_name,
          nickname: guest.nickname,
          nameChangedAt: guest.name_changed_at,
        });
        const linked = await tx.query<{
          id: string | number;
          nickname: string;
          display_name: string;
          email: string | null;
          oauth_image_url: string | null;
        }>(
          `select id, nickname, display_name, email, oauth_image_url
           from users where id = $1`,
          [guestId],
        );
        return toLinkedUser(linked.rows[0]);
      }
    }

    const preferredName = input.name?.trim() || "Scout";
    const nickname = await uniqueNickname(tx, preferredName);
    const displayName = await uniqueDisplayName(tx, preferredName);
    const email = realEmail(input.email);
    const image = input.image?.trim() || null;
    const inserted = await tx.query<{
      id: string | number;
      nickname: string;
      display_name: string;
      email: string | null;
      oauth_image_url: string | null;
    }>(
      `insert into users (
         nickname, nickname_normalized, display_name, display_name_normalized,
         cash, is_house, email, oauth_image_url, avatar_kind, is_guest
       ) values ($1, $2, $3, $4, $5, false, $6, $7, $8, false)
       returning id, nickname, display_name, email, oauth_image_url`,
      [
        nickname,
        nickname.toLowerCase(),
        displayName,
        displayNameKey(displayName),
        STARTING_CASH,
        email,
        image,
        image ? "oauth" : "generated",
      ],
    );
    return toLinkedUser(inserted.rows[0]);
  });
}

export async function resolveOAuthSignIn(input: {
  profile: OAuthProfile;
  guestUserId?: number | null;
}): Promise<SignInResolution> {
  const existing = await getLinkedUserByAccount(
    input.profile.provider,
    input.profile.providerAccountId,
  );
  if (existing) {
    await withTransaction(async (tx) => {
      await applyOAuthProfile(tx, existing.id, input.profile, {
        setDisplayName: false,
      });
    });
    const guestId = input.guestUserId ?? null;
    return {
      user: (await getLinkedUserById(existing.id)) ?? existing,
      linkedGuest: false,
      restoredExisting: true,
      switchedFromGuest: Boolean(guestId && guestId !== existing.id),
    };
  }

  return withTransaction(async (tx) => {
    const guestId = input.guestUserId ?? null;
    if (guestId) {
      const guestRows = await tx.query<{
        id: string | number;
        nickname: string;
        display_name: string;
        email: string | null;
        oauth_image_url: string | null;
        is_guest: boolean;
        is_house: boolean;
        deleted_at: string | Date | null;
        name_changed_at: string | Date | null;
      }>(
        `select id, nickname, display_name, email, oauth_image_url, is_guest, is_house, deleted_at, name_changed_at
         from users where id = $1 limit 1`,
        [guestId],
      );
      const guest = guestRows.rows[0];
      if (
        guest &&
        !guest.is_house &&
        !guest.deleted_at &&
        !(await userHasOAuth(tx, guestId))
      ) {
        await attachAccount(tx, guestId, input.profile);
        await applyOAuthProfile(tx, guestId, input.profile, {
          setDisplayName: false,
        });
        const { defaultDisplayNameOnRegister } = await import("./registration-name");
        await defaultDisplayNameOnRegister(tx, {
          userId: guestId,
          preferred: input.profile.name?.trim() || guest.nickname,
          displayName: guest.display_name,
          nickname: guest.nickname,
          nameChangedAt: guest.name_changed_at,
        });
        const linked = await tx.query<{
          id: string | number;
          nickname: string;
          display_name: string;
          email: string | null;
          oauth_image_url: string | null;
        }>(
          `select id, nickname, display_name, email, oauth_image_url
           from users where id = $1`,
          [guestId],
        );
        return {
          user: toLinkedUser(linked.rows[0]),
          linkedGuest: true,
          restoredExisting: false,
          switchedFromGuest: false,
        };
      }
    }

    const preferredName = input.profile.name?.trim() || "Scout";
    const nickname = await uniqueNickname(tx, preferredName);
    const displayName = await uniqueDisplayName(tx, preferredName);
    const email = realEmail(input.profile.email);
    const image = input.profile.image?.trim() || null;
    const inserted = await tx.query<{
      id: string | number;
      nickname: string;
      display_name: string;
      email: string | null;
      oauth_image_url: string | null;
    }>(
      `insert into users (
         nickname, nickname_normalized, display_name, display_name_normalized,
         cash, is_house, email, oauth_image_url, avatar_kind, is_guest
       ) values ($1, $2, $3, $4, $5, false, $6, $7, $8, false)
       returning id, nickname, display_name, email, oauth_image_url`,
      [
        nickname,
        nickname.toLowerCase(),
        displayName,
        displayNameKey(displayName),
        STARTING_CASH,
        email,
        image,
        image ? "oauth" : "generated",
      ],
    );
    const user = inserted.rows[0];
    await attachAccount(tx, asNumber(user.id), input.profile);
    return {
      user: toLinkedUser(user),
      linkedGuest: false,
      restoredExisting: false,
      switchedFromGuest: Boolean(guestId),
    };
  });
}

export async function createOAuthSession(userId: number): Promise<string> {
  const token = randomBytes(32).toString("hex");
  await sql(
    `insert into sessions (user_id, token_hash, expires_at, session_kind)
     values ($1, $2, now() + interval '365 days', 'oauth')`,
    [userId, hashToken(token)],
  );
  return token;
}

export async function linkAccountToUser(
  userId: number,
  profile: OAuthProfile,
): Promise<void> {
  const existing = await getLinkedUserByAccount(
    profile.provider,
    profile.providerAccountId,
  );
  if (existing && existing.id !== userId) {
    throw new Error("That social account is already linked to another player");
  }
  await withTransaction(async (tx) => {
    await attachAccount(tx, userId, profile);
    await applyOAuthProfile(tx, userId, profile, { setDisplayName: false });
  });
}

export async function deleteUserAccount(userId: number): Promise<void> {
  await withTransaction(async (tx) => {
    const rows = await tx.query<{ is_house: boolean }>(
      "select is_house from users where id = $1 limit 1",
      [userId],
    );
    if (!rows.rows[0] || rows.rows[0].is_house) {
      throw new Error("Account not found");
    }
    await tx.query("delete from profile_photos where user_id = $1", [userId]);
    await tx.query("delete from name_change_log where user_id = $1", [userId]);
    await tx.query("delete from oauth_accounts where user_id = $1", [userId]);
    await tx.query("delete from sessions where user_id = $1", [userId]);
    await tx.query("delete from holdings where user_id = $1", [userId]);
    await tx.query("delete from trades where user_id = $1", [userId]);
    await tx.query("delete from users where id = $1", [userId]);
  });
}

export function adapterEmail(user: LinkedUser, profile?: OAuthProfile): string {
  return (
    realEmail(user.email) ||
    realEmail(profile?.email) ||
    syntheticEmail(profile?.provider ?? "user", String(user.id))
  );
}
