import {
  PLAYER_COOLDOWN_DAYS,
  PLAYER_TEMPLATES,
  TEMPLATE_DAILY_CAP,
  type PostedRow,
  type SocialCandidate,
  type SocialTemplateId,
} from "./types";
import { shiftIsoDate } from "./dates";

export function postedOnDate(rows: readonly PostedRow[], date: string): PostedRow[] {
  return rows.filter((row) => row.status === "posted" && row.post_date === date);
}

export function templateCountOnDate(
  rows: readonly PostedRow[],
  templateId: string,
  date: string,
): number {
  return postedOnDate(rows, date).filter((row) => row.template_id === templateId).length;
}

export function playersPostedWithinCooldown(
  rows: readonly PostedRow[],
  date: string,
  cooldownDays = PLAYER_COOLDOWN_DAYS,
): Set<string> {
  const earliest = shiftIsoDate(date, -cooldownDays);
  const blocked = new Set<string>();
  for (const row of rows) {
    if (row.status !== "posted") continue;
    if (row.post_date < earliest || row.post_date > date) continue;
    if (!PLAYER_TEMPLATES.has(row.template_id as SocialTemplateId) && row.template_id !== "daily_movers") {
      // Still treat any stored player entity as a cooldown hit.
    }
    if (row.entity_id && !row.entity_id.startsWith("market:") && !row.entity_id.startsWith("season:")) {
      blocked.add(row.entity_id);
    }
  }
  return blocked;
}

export function applyDedupe(
  candidates: readonly SocialCandidate[],
  posted: readonly PostedRow[],
  date: string,
): SocialCandidate[] {
  const blockedPlayers = playersPostedWithinCooldown(posted, date);
  const usedPlayers = new Set<string>();
  const kept: SocialCandidate[] = [];

  for (const candidate of candidates) {
    const cap = TEMPLATE_DAILY_CAP[candidate.template_id] ?? 1;
    const already = templateCountOnDate(posted, candidate.template_id, date);
    const keptSameTemplate = kept.filter((row) => row.template_id === candidate.template_id).length;
    if (already + keptSameTemplate >= cap) continue;

    const hitsCooldown = candidate.player_ids.some((id) => blockedPlayers.has(id));
    if (hitsCooldown && PLAYER_TEMPLATES.has(candidate.template_id)) continue;

    const hitsSameDay = candidate.player_ids.some((id) => usedPlayers.has(id));
    if (hitsSameDay && PLAYER_TEMPLATES.has(candidate.template_id)) continue;

    kept.push(candidate);
    for (const id of candidate.player_ids) usedPlayers.add(id);
  }
  return kept;
}
