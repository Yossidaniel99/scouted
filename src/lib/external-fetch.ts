export const FETCH_TIMEOUT_MS = Number(process.env.FETCH_TIMEOUT_MS) || 8000;

export async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = FETCH_TIMEOUT_MS,
): Promise<Response> {
  // The signal must remain active while the caller reads the response body.
  const timeout = AbortSignal.timeout(timeoutMs);
  try {
    return await fetch(url, {
      ...init,
      signal: init.signal ? AbortSignal.any([init.signal, timeout]) : timeout,
      cache: "no-store",
    });
  } catch (error) {
    if (timeout.aborted) {
      throw new Error(`timeout after ${timeoutMs}ms`);
    }
    throw error;
  }
}

export function envUrl(name: string, fallback: string): string {
  const value = process.env[name]?.trim();
  return value || fallback;
}
