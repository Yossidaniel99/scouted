import { getSessionUser, hitRateLimit } from "@/lib/auth";
import { isTrustedBrowserWrite, jsonError, readJsonBody } from "@/lib/http";
import { executeTrade, TradeError } from "@/lib/trade";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!isTrustedBrowserWrite(request)) return jsonError("Forbidden", 403);
  const user = await getSessionUser();
  if (!user) return jsonError("Pick a nickname to trade", 401);

  const limited = await hitRateLimit(`trade:${user.id}`, 40, 60 * 1000);
  if (limited) return jsonError("Slow down — too many trades this minute", 429);

  const body = await readJsonBody<{
    playerId?: unknown;
    side?: unknown;
    shares?: unknown;
    idempotencyKey?: unknown;
  }>(request);
  const playerId = typeof body?.playerId === "string" ? body.playerId : "";
  const side = body?.side === "buy" || body?.side === "sell" ? body.side : null;
  const shares = typeof body?.shares === "number" ? body.shares : Number(body?.shares);
  const headerIdem = request.headers.get("idempotency-key")?.trim();
  const bodyIdem =
    typeof body?.idempotencyKey === "string" ? body.idempotencyKey.trim() : "";
  const idempotencyKey = bodyIdem || headerIdem || undefined;
  if (!playerId || !side) return jsonError("Invalid trade", 400);

  try {
    const result = await executeTrade({
      userId: user.id,
      playerId,
      side,
      shares,
      idempotencyKey,
    });
    const { recordPeak } = await import("@/lib/notifications");
    const { sql } = await import("@/lib/db");
    const valueRows = await sql<{ portfolio_value: string | number | null; cash: string | number }>(
      "select portfolio_value, cash from users where id = $1",
      [user.id],
    );
    const totalValue = Number(valueRows[0]?.portfolio_value ?? valueRows[0]?.cash ?? result.cash);
    const personalBest = await recordPeak(user.id, totalValue).catch(() => false);
    const { evaluateAchievements } = await import("@/lib/achievements");
    const cabinet = await evaluateAchievements(user.id).catch(() => null);
    const { userTradeCount } = await import("@/lib/starter-picks");
    const trades = await userTradeCount(user.id).catch(() => 0);
    const { recordPlayDay } = await import("@/lib/play-streak");
    await recordPlayDay(user.id, "trade").catch(() => undefined);
    if (trades === 1) {
      const { recordAnalyticsEvent } = await import("@/lib/analytics");
      await recordAnalyticsEvent({ kind: "first_trade", userId: user.id, path: "/market" }).catch(() => undefined);
    }
    return Response.json(
      {
        ...result,
        personalBest: trades > 1 ? personalBest : false,
        firstTrade: trades === 1,
        newlyUnlocked: cabinet?.newlyUnlocked ?? [],
        profitableSell: side === "sell" && (result.realizedPnl ?? 0) > 0,
      },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (error) {
    if (error instanceof TradeError) return jsonError(error.message, error.status);
    throw error;
  }
}
