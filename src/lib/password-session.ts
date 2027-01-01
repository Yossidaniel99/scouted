import { cookies } from "next/headers";
import {
  AUTH_SESSION_COOKIES,
  SESSION_COOKIE,
  sessionCookieOptions,
} from "./auth";
import { authSessionCookieName } from "./auth-csrf";

export async function setPasswordSessionCookie(
  request: Request,
  token: string,
): Promise<void> {
  const jar = await cookies();
  const options = sessionCookieOptions();
  const name = authSessionCookieName(request);
  jar.set(name, token, options);
  for (const cookieName of AUTH_SESSION_COOKIES) {
    if (cookieName !== name) {
      jar.set(cookieName, "", { ...options, maxAge: 0 });
    }
  }
  jar.set(SESSION_COOKIE, "", { ...options, maxAge: 0 });
}
