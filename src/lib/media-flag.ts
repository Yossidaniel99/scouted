/**
 * Single feature flag controlling whether real player photos and team logos
 * from API-Football are rendered in the UI. Default OFF until licensing is confirmed.
 * When OFF, the UI renders initials/club-color avatars and never hotlinks images.
 */
export function isMediaEnabled(): boolean {
  const raw = (process.env.SHOW_MEDIA ?? "").trim().toLowerCase();
  return raw === "true" || raw === "1" || raw === "yes";
}
