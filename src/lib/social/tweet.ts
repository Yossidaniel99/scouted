/** Twitter/X weighted length: URLs count as 23, most BMP Latin as 1, the rest as 2. */
export const TWEET_MAX_WEIGHTED = 280;
export const TWEET_URL_WEIGHT = 23;

const URL_RE = /https?:\/\/[^\s]+/gi;

function codePointWeight(cp: number): number {
  if (cp <= 4351) return 1;
  if (cp >= 8192 && cp <= 8205) return 1;
  if (cp >= 8208 && cp <= 8223) return 1;
  if (cp >= 8242 && cp <= 8247) return 1;
  return 2;
}

function weightedSlice(slice: string): number {
  let total = 0;
  for (const char of slice) {
    total += codePointWeight(char.codePointAt(0) ?? 0);
  }
  return total;
}

export function twitterWeightedLength(text: string): number {
  let length = 0;
  let last = 0;
  const source = text ?? "";
  for (const match of source.matchAll(URL_RE)) {
    const index = match.index ?? 0;
    length += weightedSlice(source.slice(last, index));
    length += TWEET_URL_WEIGHT;
    last = index + match[0].length;
  }
  length += weightedSlice(source.slice(last));
  return length;
}

export function tweetFits(text: string): boolean {
  return twitterWeightedLength(text) <= TWEET_MAX_WEIGHTED;
}

const BANNED = [
  /\bsoccer\b/i,
  /\bbet\b/i,
  /\bodds\b/i,
  /\bwin money\b/i,
  /\bgambl/i,
  /\bapi-football\b/i,
  /\bfinancial advice\b/i,
];

export function tweetCopyIssues(text: string): string[] {
  const issues: string[] = [];
  if (!tweetFits(text)) issues.push("over_280");
  for (const pattern of BANNED) {
    if (pattern.test(text)) issues.push(`banned:${pattern.source}`);
  }
  if (!/play[- ]money/i.test(text)) {
    issues.push("missing_play_money");
  }
  if (!/\bfree\b/i.test(text)) issues.push("missing_free");
  return issues;
}
