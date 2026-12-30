import {
  handleFacebookDeletion,
  parseFacebookSignedRequest,
} from "@/lib/facebook-deletion";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const secret = process.env.AUTH_FACEBOOK_SECRET?.trim() ?? "";
  if (!secret) {
    return Response.json({ error: "Facebook login is not configured" }, { status: 404 });
  }
  const form = await request.formData().catch(() => null);
  const signed =
    (form?.get("signed_request") as string | null) ??
    new URL(request.url).searchParams.get("signed_request");
  if (!signed) {
    return Response.json({ error: "Missing signed_request" }, { status: 400 });
  }
  const parsed = parseFacebookSignedRequest(signed, secret);
  if (!parsed?.user_id) {
    return Response.json({ error: "Invalid signed_request" }, { status: 400 });
  }
  const result = await handleFacebookDeletion(parsed.user_id);
  const origin = new URL(request.url).origin;
  return Response.json({
    url: `${origin}/data-deletion?code=${result.confirmation_code}`,
    confirmation_code: result.confirmation_code,
  });
}
