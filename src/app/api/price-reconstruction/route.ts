import {
  drainPriceReconstruction,
  reconstructionBackfillRuntime,
  startPriceReconstructionDrain,
} from "@/lib/price-reconstruction-backfill";
import { reconstructionProgress } from "@/lib/price-reconstruction-store";
import { jsonError } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function triggerSecret(): string {
  return process.env.CAREER_BACKFILL_SECRET?.trim() ?? "";
}

function authorized(request: Request): boolean {
  const secret = triggerSecret();
  if (!secret) return false;
  const header = request.headers.get("authorization")?.trim() ?? "";
  const bearer = header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : "";
  const alt = request.headers.get("x-career-backfill-secret")?.trim() ?? "";
  return bearer === secret || alt === secret;
}

export async function POST(request: Request) {
  if (!triggerSecret()) return jsonError("Not found", 404);
  if (!authorized(request)) return jsonError("Forbidden", 403);
  startPriceReconstructionDrain("admin");
  const progress = await reconstructionProgress();
  return Response.json(
    {
      started: true,
      reason: "admin",
      priceReconstruction: {
        ...progress,
        ...reconstructionBackfillRuntime(),
      },
    },
    { headers: { "cache-control": "no-store" } },
  );
}

export async function GET(request: Request) {
  if (!triggerSecret()) return jsonError("Not found", 404);
  if (!authorized(request)) return jsonError("Forbidden", 403);
  const progress = await reconstructionProgress();
  void drainPriceReconstruction;
  return Response.json(
    {
      priceReconstruction: {
        ...progress,
        ...reconstructionBackfillRuntime(),
      },
    },
    { headers: { "cache-control": "no-store" } },
  );
}
