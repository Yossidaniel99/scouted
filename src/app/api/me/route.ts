import { getSessionUser } from "@/lib/auth";
import { getPortfolio } from "@/lib/portfolio";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const user = await getSessionUser();
  if (!user) {
    return Response.json({ user: null }, { headers: { "cache-control": "no-store" } });
  }
  const portfolio = await getPortfolio(user.id);
  return Response.json(
    { user, portfolio },
    { headers: { "cache-control": "private, no-store" } },
  );
}
