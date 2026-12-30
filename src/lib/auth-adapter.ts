import type { Adapter, AdapterAccount, AdapterUser } from "next-auth/adapters";
import { cookies } from "next/headers";
import {
  adapterEmail,
  getLinkedUserByAccount,
  getLinkedUserByEmail,
  getLinkedUserById,
  prepareOAuthUser,
  type LinkedUser,
} from "./accounts";
import { SESSION_COOKIE } from "./auth";
import { hashToken } from "./session-token";
import { asNumber, sql } from "./db";

function toAdapterUser(user: LinkedUser): AdapterUser {
  return {
    id: String(user.id),
    name: user.displayName,
    email: adapterEmail(user),
    emailVerified: null,
    image: user.image,
  };
}

async function currentGuestUserId(): Promise<number | null> {
  try {
    const jar = await cookies();
    const token = jar.get(SESSION_COOKIE)?.value;
    if (!token) return null;
    const rows = await sql<{ user_id: string | number }>(
      `select s.user_id
       from sessions s
       join users u on u.id = s.user_id
       where s.token_hash = $1
         and s.expires_at > now()
         and u.deleted_at is null
         and u.is_house = false
         and u.is_bot = false
       limit 1`,
      [hashToken(token)],
    );
    return rows[0] ? asNumber(rows[0].user_id) : null;
  } catch {
    return null;
  }
}

export function ExchangeXIAdapter(): Adapter {
  return {
    async createUser(user) {
      const guestUserId = await currentGuestUserId();
      const created = await prepareOAuthUser({
        guestUserId,
        name: user.name,
        email: user.email,
        image: user.image,
      });
      return toAdapterUser(created);
    },
    async getUser(id) {
      const user = await getLinkedUserById(Number(id));
      return user ? toAdapterUser(user) : null;
    },
    async getUserByEmail(email) {
      const user = await getLinkedUserByEmail(email);
      return user ? toAdapterUser(user) : null;
    },
    async getUserByAccount({ provider, providerAccountId }) {
      const user = await getLinkedUserByAccount(provider, providerAccountId);
      return user ? toAdapterUser(user) : null;
    },
    async updateUser(user) {
      const id = Number(user.id);
      if (user.name) {
        await sql(
          `update users
           set oauth_image_url = coalesce($2, oauth_image_url)
           where id = $1`,
          [id, user.image ?? null],
        );
      } else if (user.image) {
        await sql("update users set oauth_image_url = $2 where id = $1", [
          id,
          user.image,
        ]);
      }
      const next = await getLinkedUserById(id);
      if (!next) throw new Error("User not found");
      return toAdapterUser(next);
    },
    async linkAccount(account: AdapterAccount) {
      const userId = Number(account.userId);
      const existing = await getLinkedUserByAccount(
        account.provider,
        account.providerAccountId,
      );
      if (existing) return account;
      await sql(
        `insert into oauth_accounts (user_id, provider, provider_account_id)
         values ($1, $2, $3)
         on conflict (provider, provider_account_id) do nothing`,
        [userId, account.provider, account.providerAccountId],
      );
      await sql("update users set is_guest = false where id = $1", [userId]);
      return account;
    },
    async createSession(session) {
      await sql(
        `insert into sessions (user_id, token_hash, expires_at, session_kind)
         values ($1, $2, $3, 'oauth')`,
        [Number(session.userId), hashToken(session.sessionToken), session.expires],
      );
      return session;
    },
    async getSessionAndUser(sessionToken) {
      const rows = await sql<{
        user_id: string | number;
        expires_at: string | Date;
        nickname: string;
        display_name: string;
        email: string | null;
        oauth_image_url: string | null;
      }>(
        `select s.user_id, s.expires_at, u.nickname, u.display_name, u.email, u.oauth_image_url
         from sessions s
         join users u on u.id = s.user_id
         where s.token_hash = $1
           and s.expires_at > now()
           and u.deleted_at is null
           and u.is_house = false
         limit 1`,
        [hashToken(sessionToken)],
      );
      const row = rows[0];
      if (!row) return null;
      return {
        session: {
          sessionToken,
          userId: String(asNumber(row.user_id)),
          expires: new Date(row.expires_at),
        },
        user: toAdapterUser({
          id: asNumber(row.user_id),
          nickname: row.nickname,
          displayName: row.display_name,
          email: row.email,
          image: row.oauth_image_url,
        }),
      };
    },
    async updateSession(session) {
      if (session.expires) {
        await sql("update sessions set expires_at = $2 where token_hash = $1", [
          hashToken(session.sessionToken),
          session.expires,
        ]);
      }
      const current = await this.getSessionAndUser?.(session.sessionToken);
      return current?.session ?? null;
    },
    async deleteSession(sessionToken) {
      await sql("delete from sessions where token_hash = $1", [
        hashToken(sessionToken),
      ]);
    },
    async createVerificationToken(token) {
      await sql(
        `insert into auth_verification_tokens (identifier, token, expires)
         values ($1, $2, $3)`,
        [token.identifier, token.token, token.expires],
      );
      return token;
    },
    async useVerificationToken({ identifier, token }) {
      const rows = await sql<{
        identifier: string;
        token: string;
        expires: string | Date;
      }>(
        `delete from auth_verification_tokens
         where identifier = $1 and token = $2
         returning identifier, token, expires`,
        [identifier, token],
      );
      const row = rows[0];
      if (!row) return null;
      return {
        identifier: row.identifier,
        token: row.token,
        expires: new Date(row.expires),
      };
    },
  };
}
