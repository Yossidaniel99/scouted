import { asNumber, sql, withTransaction } from "./db";
import {
  NAME_CHANGE_LIMIT,
  NAME_CHANGE_WINDOW_MS,
  validateDisplayName,
} from "./display-name";
import { processAvatarUpload } from "./avatar-image";

export class ProfileError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = "ProfileError";
    this.status = status;
  }
}

export async function updateDisplayName(
  userId: number,
  rawName: unknown,
): Promise<{ displayName: string }> {
  const parsed = validateDisplayName(rawName);
  if (!parsed.ok) throw new ProfileError(parsed.error, 400);

  return withTransaction(async (tx) => {
    const current = await tx.query<{
      display_name: string;
      display_name_normalized: string;
    }>(
      `select display_name, display_name_normalized
       from users where id = $1 and deleted_at is null limit 1`,
      [userId],
    );
    const row = current.rows[0];
    if (!row) throw new ProfileError("Account not found", 404);
    if (row.display_name_normalized === parsed.normalized) {
      return { displayName: row.display_name };
    }

    const recent = await tx.query<{ n: string | number }>(
      `select count(*) as n from name_change_log
       where user_id = $1 and created_at > now() - ($2::int * interval '1 millisecond')`,
      [userId, NAME_CHANGE_WINDOW_MS],
    );
    if (asNumber(recent.rows[0]?.n) >= NAME_CHANGE_LIMIT) {
      throw new ProfileError("You can change your name 3 times per day", 429);
    }

    const taken = await tx.query<{ id: string | number; is_bot: boolean }>(
      `select id, is_bot from users
       where deleted_at is null and id <> $2
         and (
           display_name_normalized = $1
           or nickname_normalized = $1
           or nickname_normalized = replace($1, ' ', '')
         )
       limit 1`,
      [parsed.normalized, userId],
    );
    if (taken.rows[0]?.is_bot) {
      throw new ProfileError("That name is reserved for a bot trader", 409);
    }
    if (taken.rows[0]) throw new ProfileError("That name is taken", 409);

    await tx.query(
      `update users
       set display_name = $2, display_name_normalized = $3, name_changed_at = now()
       where id = $1`,
      [userId, parsed.displayName, parsed.normalized],
    );
    await tx.query(
      `insert into name_change_log (user_id, old_name, new_name)
       values ($1, $2, $3)`,
      [userId, row.display_name, parsed.displayName],
    );
    return { displayName: parsed.displayName };
  });
}

export async function saveUploadedAvatar(
  userId: number,
  bytes: Buffer,
  declaredType?: string | null,
): Promise<void> {
  const processed = await processAvatarUpload({ bytes, declaredType });
  if (!processed.ok) throw new ProfileError(processed.error, 400);
  await withTransaction(async (tx) => {
    await tx.query(
      `insert into profile_photos (user_id, bytes, content_type, width, height, updated_at)
       values ($1, $2, 'image/webp', $3, $4, now())
       on conflict (user_id) do update
         set bytes = excluded.bytes,
             content_type = excluded.content_type,
             width = excluded.width,
             height = excluded.height,
             updated_at = now()`,
      [userId, processed.bytes, processed.width, processed.height],
    );
    await tx.query("update users set avatar_kind = 'upload' where id = $1", [
      userId,
    ]);
  });
}

export async function readAvatar(userId: number): Promise<{
  kind: "upload" | "oauth" | "generated";
  bytes?: Buffer;
  contentType: string;
  displayName: string;
  seed: string;
  oauthImageUrl: string | null;
} | null> {
  const users = await sql<{
    display_name: string;
    nickname: string;
    avatar_kind: "upload" | "oauth" | "generated";
    oauth_image_url: string | null;
  }>(
    `select display_name, nickname, avatar_kind, oauth_image_url
     from users
     where id = $1 and deleted_at is null
     limit 1`,
    [userId],
  );
  const user = users[0];
  if (!user) return null;
  if (user.avatar_kind === "upload") {
    const photos = await sql<{ bytes: Buffer | Uint8Array }>(
      "select bytes from profile_photos where user_id = $1 limit 1",
      [userId],
    );
    const raw = photos[0]?.bytes;
    if (raw) {
      return {
        kind: "upload",
        bytes: Buffer.isBuffer(raw) ? raw : Buffer.from(raw),
        contentType: "image/webp",
        displayName: user.display_name,
        seed: user.nickname,
        oauthImageUrl: user.oauth_image_url,
      };
    }
  }
  return {
    kind: user.avatar_kind === "oauth" && user.oauth_image_url ? "oauth" : "generated",
    contentType: "image/svg+xml",
    displayName: user.display_name,
    seed: user.nickname,
    oauthImageUrl: user.oauth_image_url,
  };
}
