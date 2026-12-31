import { NextResponse } from "next/server";
import {
  SOCIAL_PREVIEW_COOKIE,
  SOCIAL_PREVIEW_MAX_AGE,
  socialPreviewCookieValue,
  socialTokenMatches,
} from "@/lib/social/auth";
import { isIsoDate } from "@/lib/social/dates";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const headers = {
    "cache-control": "no-store",
    "referrer-policy": "no-referrer",
    "x-robots-tag": "noindex, nofollow",
  };
  if (!socialTokenMatches(url.searchParams.get("token"))) {
    return new Response("Not found", { status: 404, headers });
  }
  const date = url.searchParams.get("date");
  const location = "/admin/social" + (date && isIsoDate(date) ? "?date=" + encodeURIComponent(date) : "");
  const response = new NextResponse(null, { status: 303, headers: { ...headers, location } });
  response.cookies.set(SOCIAL_PREVIEW_COOKIE, socialPreviewCookieValue(), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: SOCIAL_PREVIEW_MAX_AGE,
  });
  return response;
}
