import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { deleteUserAccount, getLinkedUserByAccount } from "./accounts";
import { sql } from "./db";

function base64UrlDecode(input: string): Buffer {
  const padded = input.replace(/-/g, "+").replace(/_/g, "/");
  return Buffer.from(padded, "base64");
}

export function parseFacebookSignedRequest(
  signedRequest: string,
  secret: string,
): { user_id?: string } | null {
  const [encodedSig, payload] = signedRequest.split(".");
  if (!encodedSig || !payload) return null;
  const expected = createHmac("sha256", secret).update(payload).digest();
  const actual = base64UrlDecode(encodedSig);
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    return null;
  }
  try {
    return JSON.parse(base64UrlDecode(payload).toString("utf8")) as {
      user_id?: string;
    };
  } catch {
    return null;
  }
}

export async function handleFacebookDeletion(providerAccountId: string): Promise<{
  confirmation_code: string;
  status: "completed" | "not_found";
}> {
  const confirmation = randomBytes(12).toString("hex");
  const user = await getLinkedUserByAccount("facebook", providerAccountId);
  if (!user) {
    await sql(
      `insert into data_deletion_requests
         (confirmation_code, provider, provider_account_id, status, completed_at)
       values ($1, 'facebook', $2, 'not_found', now())`,
      [confirmation, providerAccountId],
    );
    return { confirmation_code: confirmation, status: "not_found" };
  }
  await deleteUserAccount(user.id);
  await sql(
    `insert into data_deletion_requests
       (confirmation_code, provider, provider_account_id, user_id, status, completed_at)
     values ($1, 'facebook', $2, $3, 'completed', now())`,
    [confirmation, providerAccountId, user.id],
  );
  return { confirmation_code: confirmation, status: "completed" };
}
