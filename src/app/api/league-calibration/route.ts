import { calibrationSummary, readCalibrationReport, runLeagueCalibration } from "@/lib/league-calibration";
import { extraLeaguesEnabled } from "@/lib/extra-leagues-flag";
import { jsonError } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function triggerSecret(): string {
  return (
    process.env.LEAGUE_CALIBRATION_SECRET?.trim() ||
    process.env.CAREER_BACKFILL_SECRET?.trim() ||
    ""
  );
}

function authorized(request: Request): boolean {
  const secret = triggerSecret();
  if (!secret) return false;
  const header = request.headers.get("authorization")?.trim() ?? "";
  const bearer = header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : "";
  const alt = request.headers.get("x-league-calibration-secret")?.trim() ?? "";
  return bearer === secret || alt === secret;
}

export async function GET(request: Request) {
  if (!triggerSecret()) return jsonError("Not found", 404);
  if (!authorized(request)) return jsonError("Forbidden", 403);
  const report = await readCalibrationReport();
  return Response.json(report ?? { status: "missing" }, {
    headers: { "cache-control": "no-store" },
  });
}

export async function POST(request: Request) {
  if (!triggerSecret()) return jsonError("Not found", 404);
  if (!authorized(request)) return jsonError("Forbidden", 403);
  const report = await runLeagueCalibration(extraLeaguesEnabled());
  return Response.json(
    { started: true, summary: calibrationSummary(report), report },
    { headers: { "cache-control": "no-store" } },
  );
}
