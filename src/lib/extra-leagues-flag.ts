/** Extra leagues stay hidden and unpriced until this flag is explicitly enabled. */
export function extraLeaguesEnabled(): boolean {
  const raw = (process.env.EXTRA_LEAGUES_ENABLED ?? "").trim().toLowerCase();
  return raw === "true" || raw === "1" || raw === "yes";
}
