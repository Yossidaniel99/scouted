/** Reported fee and the economic-rights share it bought. */
export function resolveFeeRights(
  reportedFee: number,
  rightsPct: number | string | null | undefined,
): { fee: number; reportedFee?: number; rightsPct?: number } {
  const pct = rightsPct == null ? 100 : Number(rightsPct);
  if (!Number.isFinite(pct) || pct <= 0 || pct > 100) {
    throw new Error("Invalid economic-rights percentage: " + String(rightsPct));
  }
  if (pct === 100) return { fee: reportedFee };
  return {
    fee: Math.round((reportedFee * 100 / pct) * 1000) / 1000,
    reportedFee,
    rightsPct: pct,
  };
}
