import { jsonError } from "@/lib/http";
import { socialApiToken, socialRequestAuthorized } from "@/lib/social/auth";
import { listSocialCandidates } from "@/lib/social/candidates";
import { isIsoDate } from "@/lib/social/dates";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (!socialApiToken()) return jsonError("Not found", 404);
  if (!socialRequestAuthorized(request)) return jsonError("Forbidden", 403);
  const date = new URL(request.url).searchParams.get("date");
  if (date && !isIsoDate(date)) return jsonError("Invalid date", 400);
  const payload = await listSocialCandidates(date);
  return Response.json(payload, { headers: { "cache-control": "no-store" } });
}
