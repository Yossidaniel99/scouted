import {
  canSpendApiFootball,
  noteApiFootballHeaders,
  reconcileApiFootballUsageFromHeaders,
  recordApiFootballRequest,
  waitForApiFootballSlot,
} from "./api-football-usage";
import { envUrl, fetchWithTimeout } from "./external-fetch";

function apiFootballKey(): string {
  return process.env.API_FOOTBALL_KEY?.trim() ?? "";
}

export function apiFootballBaseUrl(): string {
  return envUrl("API_FOOTBALL_BASE_URL", "https://v3.football.api-sports.io").replace(/\/+$/, "");
}

/**
 * Count every API-Football HTTP call, including retries. Callers still own
 * response parsing and retry policy.
 */
export async function countedApiFootballFetch(
  path: string,
  timeoutMs = 18_000,
): Promise<Response | null> {
  const key = apiFootballKey();
  if (!key) return null;
  if (!(await canSpendApiFootball(1))) return null;
  await waitForApiFootballSlot();
  await recordApiFootballRequest();
  const response = await fetchWithTimeout(
    `${apiFootballBaseUrl()}${path}`,
    { headers: { "x-apisports-key": key } },
    timeoutMs,
  );
  noteApiFootballHeaders(response.headers);
  await reconcileApiFootballUsageFromHeaders(response.headers);
  return response;
}
