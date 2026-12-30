export const OPERATOR_NAME = "Yossi Daniel";
export const OPERATOR_EMAIL = "support@exchangexi.com";
export const OPERATOR_CONTACT =
  "Exchange XI is operated by Yossi Daniel. Contact: support@exchangexi.com";

export function siteUrl(): string {
  const raw = process.env.SITE_URL?.trim() || "https://exchangexi.com";
  return raw.replace(/\/+$/, "");
}
