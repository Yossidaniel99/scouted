import { avatarUrlFor, getSessionUser, hitRateLimit } from "@/lib/auth";
import { isTrustedBrowserWrite, jsonError, readJsonBody } from "@/lib/http";
import { ProfileError, saveUploadedAvatar, updateDisplayName } from "@/lib/profile";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!isTrustedBrowserWrite(request)) return jsonError("Forbidden", 403);
  const user = await getSessionUser();
  if (!user) return jsonError("Sign in to edit your profile", 401);

  const limited = await hitRateLimit(`profile:${user.id}`, 20, 60 * 60 * 1000);
  if (limited) return jsonError("Too many profile updates. Try later.", 429);

  const contentType = request.headers.get("content-type") ?? "";
  try {
    if (contentType.includes("multipart/form-data")) {
      const form = await request.formData();
      const file = form.get("photo");
      if (!(file instanceof File)) return jsonError("Choose a photo to upload", 400);
      const bytes = Buffer.from(await file.arrayBuffer());
      await saveUploadedAvatar(user.id, bytes, file.type);
      return Response.json(
        { ok: true, avatarUrl: avatarUrlFor(user.id, Date.now()) },
        { headers: { "cache-control": "no-store" } },
      );
    }

    const body = await readJsonBody<{ displayName?: unknown }>(request);
    const result = await updateDisplayName(user.id, body?.displayName);
    return Response.json(result, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    if (error instanceof ProfileError) return jsonError(error.message, error.status);
    throw error;
  }
}
