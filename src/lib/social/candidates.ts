import { applyDedupe } from "./dedupe";
import { isIsoDate, todayJerusalem } from "./dates";
import { loadSocialFacts, readPostedRows } from "./data";
import { renderCandidatesFromFacts } from "./templates";
import { SOCIAL_TEMPLATES, type SocialCandidate } from "./types";

export async function listSocialCandidates(
  dateInput: string | null | undefined,
  now = new Date(),
): Promise<{ date: string; timezone: string; candidates: SocialCandidate[]; skipped: Record<string, string> }> {
  const date = dateInput && isIsoDate(dateInput) ? dateInput : todayJerusalem(now);
  const [facts, posted] = await Promise.all([loadSocialFacts(date, now), readPostedRows(date)]);
  const ranked = renderCandidatesFromFacts(facts);
  const candidates = applyDedupe(ranked, posted, date);
  const skipped: Record<string, string> = {};
  for (const template of SOCIAL_TEMPLATES) {
    if (candidates.some((candidate) => candidate.template_id === template)) continue;
    const rendered = ranked.find((candidate) => candidate.template_id === template);
    const reason = facts.diagnostics?.[template] ??
      (rendered
        ? "deduplicated because the player or template was already posted or used by another candidate"
        : "no eligible data, or the rendered text did not pass validation");
    skipped[template] = reason;
    if (!facts.diagnostics?.[template]) {
      console.info("[social] " + template + " skipped (" + date + "): " + reason);
    }
  }
  return { date, timezone: "Asia/Jerusalem", candidates, skipped };
}
