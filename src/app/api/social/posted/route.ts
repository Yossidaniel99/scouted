import { jsonError, readJsonBody } from "@/lib/http";
import { socialApiToken, socialRequestAuthorized } from "@/lib/social/auth";
import { recordSocialPost } from "@/lib/social/data";
import { isIsoDate } from "@/lib/social/dates";
import { isSocialTemplateId } from "@/lib/social/templates";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type PostedBody = {
  template_id?: unknown;
  entity_id?: unknown;
  date?: unknown;
  text?: unknown;
  tweet_id?: unknown;
};

export async function POST(request: Request) {
  if (!socialApiToken()) return jsonError("Not found", 404);
  if (!socialRequestAuthorized(request)) return jsonError("Forbidden", 403);
  const body = await readJsonBody<PostedBody>(request, 16_384);
  if (!body) return jsonError("Invalid JSON", 400);
  const templateId = typeof body.template_id === "string" ? body.template_id.trim() : "";
  const entityId = typeof body.entity_id === "string" ? body.entity_id.trim() : "";
  const date = typeof body.date === "string" ? body.date.trim() : "";
  const text = typeof body.text === "string" ? body.text.trim() : "";
  const tweetId =
    typeof body.tweet_id === "string" && body.tweet_id.trim() ? body.tweet_id.trim() : null;
  if (!isSocialTemplateId(templateId)) return jsonError("Unknown template", 400);
  if (!entityId || entityId.length > 128) return jsonError("Invalid entity_id", 400);
  if (!isIsoDate(date)) return jsonError("Invalid date", 400);
  if (!text) return jsonError("Missing text", 400);
  if (text.length > 1000) return jsonError("Text too long", 400);
  try {
    const saved = await recordSocialPost({ templateId, entityId, date, text, tweetId });
    return Response.json(
      { ok: true, id: saved.id, tweet_id: tweetId },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not record post";
    if (/social_posts_tweet_id_uidx|duplicate key/i.test(message)) {
      return jsonError("Tweet already recorded", 409);
    }
    return jsonError("Could not record post", 500);
  }
}
