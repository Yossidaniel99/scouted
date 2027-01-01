import { getSessionUser } from "@/lib/auth";
import { recordAnalyticsEvent, type AnalyticsKind } from "@/lib/analytics";
import { isTrustedBrowserWrite, jsonError, readJsonBody } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const KINDS = new Set<AnalyticsKind>([
  "landing",
  "join",
  "first_trade",
  "daily_call_submit",
  "share",
  "duel_create",
  "duel_join",
  "return_visit",
]);

export async function POST(request: Request) {
  if (!isTrustedBrowserWrite(request)) return jsonError("Forbidden", 403);
  const user = await getSessionUser();
  const body = await readJsonBody<{ kind?: unknown }>(request);
  const kind = typeof body?.kind === "string" ? body.kind : "";
  if (!KINDS.has(kind as AnalyticsKind)) return jsonError("Unknown event", 400);
  await recordAnalyticsEvent({
    kind: kind as AnalyticsKind,
    userId: user?.id ?? null,
    path: "/",
  }).catch(() => undefined);
  return Response.json({ ok: true }, { headers: { "cache-control": "no-store" } });
}
