export async function fetchAuthCsrfToken(): Promise<string> {
  const response = await fetch("/api/auth/csrf", {
    method: "GET",
    credentials: "same-origin",
    cache: "no-store",
  });
  if (!response.ok) throw new Error("Could not start a secure sign-in");
  const data = (await response.json()) as { csrfToken?: string };
  if (!data.csrfToken) throw new Error("Could not start a secure sign-in");
  return data.csrfToken;
}
