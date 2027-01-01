/**
 * Transfer-row guards.
 *
 * A destination club that is the player's own name, or that is not a club in
 * the stored teams table, must not move the reconstructed or live club.
 * Confirmed corrections live in transfer_row_overrides and are applied before
 * the guard.
 */

export type TransferGuardRow = {
  transfer_date: string;
  from_team_id: number;
  to_team_id: number;
  from_team?: string | null;
  to_team?: string | null;
  fee_text?: string | null;
};

export type TransferOverride = {
  stored_date: string;
  from_team: string | null;
  to_team: string | null;
  action: "suppress" | "redate";
  corrected_date: string | null;
};

function tokens(value: string): string[] {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter((token) => token.length > 1);
}

/** True when the club label is the player's own name, including a reversed "Surname First" form. */
export function clubNameMatchesPlayer(clubName: string | null | undefined, playerName: string | null | undefined): boolean {
  if (!clubName || !playerName) return false;
  const club = tokens(clubName);
  const player = tokens(playerName);
  if (club.length === 0 || player.length === 0) return false;
  if (club.join(" ") === player.join(" ")) return true;
  if (club.length !== player.length) return false;
  const clubSet = [...club].sort().join(" ");
  const playerSet = [...player].sort().join(" ");
  return clubSet === playerSet;
}

export function transferDestinationRejected(input: {
  toTeamId: number;
  toTeam?: string | null;
  playerName?: string | null;
  knownTeamIds?: ReadonlySet<number> | null;
}): boolean {
  if (!input.toTeamId) return true;
  if (clubNameMatchesPlayer(input.toTeam, input.playerName)) return true;
  if (input.knownTeamIds && !input.knownTeamIds.has(input.toTeamId)) return true;
  return false;
}

export function applyTransferOverrides<T extends TransferGuardRow>(
  rows: readonly T[],
  overrides: readonly TransferOverride[],
): T[] {
  const out: T[] = [];
  for (const row of rows) {
    const override = overrides.find(
      (item) =>
        item.stored_date === row.transfer_date &&
        (item.from_team ?? null) === (row.from_team ?? null) &&
        (item.to_team ?? null) === (row.to_team ?? null),
    );
    if (!override) {
      out.push(row);
      continue;
    }
    if (override.action === "suppress") continue;
    if (override.action === "redate" && override.corrected_date) {
      out.push({ ...row, transfer_date: override.corrected_date });
    }
  }
  return out;
}

export function isLoanFee(feeText: string | null | undefined): boolean {
  return (feeText ?? "").toLowerCase().includes("loan");
}
