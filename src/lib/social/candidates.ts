import { applyDedupe } from "./dedupe";
import { isIsoDate, todayJerusalem } from "./dates";
import { loadSocialFacts, readPostedRows } from "./data";
import { renderCandidatesFromFacts } from "./templates";
import type { SocialCandidate } from "./types";

export async function listSocialCandidates(
  dateInput: string | null | undefined,
  now = new Date(),
): Promise<{ date: string; timezone: string; candidates: SocialCandidate[] }> {
  const date = dateInput && isIsoDate(dateInput) ? dateInput : todayJerusalem(now);
  const [facts, posted] = await Promise.all([loadSocialFacts(date, now), readPostedRows(date)]);
  const ranked = renderCandidatesFromFacts(facts);
  const candidates = applyDedupe(ranked, posted, date);
  return { date, timezone: "Asia/Jerusalem", candidates };
}
