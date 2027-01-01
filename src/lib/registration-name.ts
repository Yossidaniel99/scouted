import { displayNameKey, displayNameWasCustomized, validateDisplayName } from "./display-name";
import { uniqueDisplayName } from "./accounts";
import type { Queryable } from "./db";

export async function defaultDisplayNameOnRegister(
  tx: Queryable,
  input: {
    userId: number;
    preferred: string;
    displayName: string;
    nickname: string;
    nameChangedAt?: string | Date | null;
  },
): Promise<string> {
  if (
    displayNameWasCustomized({
      displayName: input.displayName,
      nickname: input.nickname,
      nameChangedAt: input.nameChangedAt,
    })
  ) {
    return input.displayName;
  }
  const parsed = validateDisplayName(input.preferred);
  const preferred = parsed.ok ? parsed.displayName : input.preferred;
  const next = await uniqueDisplayName(tx, preferred, input.userId);
  await tx.query(
    `update users
     set display_name = $2, display_name_normalized = $3
     where id = $1`,
    [input.userId, next, displayNameKey(next)],
  );
  return next;
}
