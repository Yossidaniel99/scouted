export function avatarUrlFor(
  userId: number,
  version?: string | number | Date | null,
): string {
  const stamp =
    version instanceof Date
      ? String(version.getTime())
      : version == null || version === ""
        ? ""
        : String(version);
  return stamp
    ? `/api/avatar/${userId}?v=${encodeURIComponent(stamp)}`
    : `/api/avatar/${userId}`;
}
