import { siteUrl } from "../legal";
import type { SocialTemplateId } from "./types";

export function socialSiteUrl(): string {
  return siteUrl();
}

export function withSocialUtm(path: string, templateId: SocialTemplateId): string {
  const base = socialSiteUrl();
  const url = new URL(path.startsWith("http") ? path : `${base}${path.startsWith("/") ? path : `/${path}`}`);
  url.searchParams.set("utm_source", "x");
  url.searchParams.set("utm_campaign", templateId);
  return url.toString();
}

export function playerDeepLink(playerId: string, templateId: SocialTemplateId): string {
  return withSocialUtm(`/player/${encodeURIComponent(playerId)}`, templateId);
}

export function marketDeepLink(templateId: SocialTemplateId): string {
  return withSocialUtm("/market", templateId);
}

export function leaderboardDeepLink(templateId: SocialTemplateId): string {
  return withSocialUtm("/leaderboard", templateId);
}

export function cardImageUrl(
  templateId: SocialTemplateId,
  entityId: string,
  date: string,
): string {
  const base = socialSiteUrl();
  const path = `/api/social/card/${encodeURIComponent(templateId)}/${encodeURIComponent(entityId)}`;
  const url = new URL(path, `${base}/`);
  url.searchParams.set("date", date);
  return url.toString();
}
