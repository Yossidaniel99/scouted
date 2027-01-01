import { searchCallPlayers } from "@/lib/daily-calls";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const q = new URL(request.url).searchParams.get("q") ?? "";
  return Response.json(
    { players: await searchCallPlayers(q) },
    { headers: { "cache-control": "no-store" } },
  );
}
