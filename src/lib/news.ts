import { foldName, readCache, writeCache } from "./cache";
import { envUrl, fetchWithTimeout } from "./external-fetch";
import { PLAYERS, type Player } from "./players";
import { readSnapshot, readSnapshotForRefresh, writeSnapshot } from "./snapshots";

export type NewsItem = {
  id: string;
  headline: string;
  source: string;
  publishedAt: string;
  url: string;
  playerIds: string[];
  impactPct: number;
  impactReason: string;
};

export type NewsFeed = {
  items: NewsItem[];
  fetchedAt: string | null;
  sources: string[];
  error: string | null;
};

const SNAPSHOT_KEY = "news";
const LEGACY_CACHE_KEY = "news:rss";

const CLUB_NEEDLES: Record<string, string[]> = {
  "Manchester City": ["manchester city", "man city"],
  "Real Madrid": ["real madrid"],
  Barcelona: ["barcelona", "barca", "barça"],
  Arsenal: ["arsenal"],
  "Bayern Munich": ["bayern munich", "bayern"],
  Liverpool: ["liverpool"],
  Chelsea: ["chelsea"],
  "Paris Saint-Germain": ["paris saint-germain", "paris saint germain", "psg"],
  Trabzonspor: ["trabzonspor"],
  "Borussia Dortmund": ["borussia dortmund", "dortmund"],
  Fiorentina: ["fiorentina"],
  Roma: ["roma"],
  "Aston Villa": ["aston villa"],
  "Willem II": ["willem ii", "willem"],
  "Athletic Club": ["athletic club", "athletic bilbao"],
  Inter: ["inter milan", "internazionale"],
  Juventus: ["juventus"],
  Tottenham: ["tottenham", "spurs"],
  Leipzig: ["leipzig", "rb leipzig"],
  Toulouse: ["toulouse"],
  Tijuana: ["tijuana", "club tijuana"],
  Köln: ["koln", "köln", "cologne"],
};

function newsFeeds() {
  return [
    {
      source: "BBC Sport",
      url: envUrl(
        "NEWS_BBC_RSS_URL",
        "https://feeds.bbci.co.uk/sport/football/rss.xml",
      ),
    },
    {
      source: "The Guardian",
      url: envUrl("NEWS_GUARDIAN_RSS_URL", "https://www.theguardian.com/football/rss"),
    },
    {
      source: "ESPN",
      url: envUrl("NEWS_ESPN_RSS_URL", "https://www.espn.com/espn/rss/soccer/news"),
    },
  ] as const;
}

export function emptyNewsFeed(): NewsFeed {
  return {
    items: [],
    fetchedAt: null,
    sources: newsFeeds().map((feed) => feed.source),
    error: null,
  };
}

let newsMemory: { feed: NewsFeed; expiresAt: number } | null = null;

export async function getNewsFeed(): Promise<NewsFeed> {
  if (newsMemory && newsMemory.expiresAt > Date.now()) return newsMemory.feed;
  const snapshot = await readSnapshot<NewsFeed>(SNAPSHOT_KEY);
  if (snapshot) {
    const feed = { ...snapshot.payload, fetchedAt: snapshot.fetchedAt };
    newsMemory = { feed, expiresAt: Date.now() + 20_000 };
    return feed;
  }
  const legacy = await readCache<NewsFeed>(LEGACY_CACHE_KEY);
  if (legacy) {
    const feed = { ...legacy.payload, fetchedAt: legacy.fetchedAt };
    newsMemory = { feed, expiresAt: Date.now() + 20_000 };
    return feed;
  }
  return emptyNewsFeed();
}

export function newsForPlayer(feed: NewsFeed, playerId: string): NewsItem[] {
  return feed.items.filter((item) => item.playerIds.includes(playerId));
}

export async function refreshNewsFeed(): Promise<NewsFeed> {
  const stored = await readSnapshotForRefresh<NewsFeed>("news");
  const previous = stored ? { ...stored.payload, fetchedAt: stored.fetchedAt } : emptyNewsFeed();
  const baseline = previous.fetchedAt ? previous : null;
  const feeds = newsFeeds();
  const collected: NewsItem[] = [];
  const errors: string[] = [];
  const failedSources = new Set<string>();
  await Promise.all(
    feeds.map(async (feed) => {
      try {
        const xml = await fetchText(feed.url);
        if (!/<(?:rss|rdf:RDF|feed)(?:\s|>)/i.test(xml)) {
          throw new Error("Response was not an RSS feed");
        }
        collected.push(...parseFeed(xml, feed.source));
      } catch (error) {
        failedSources.add(feed.source);
        const message = error instanceof Error ? error.message : "fetch failed";
        errors.push(`${feed.source}: ${message}`);
        console.error(`[refresh] news ${feed.source}: ${message}`);
      }
    }),
  );

  if (collected.length === 0 && errors.length > 0) {
    throw new Error(`News refresh failed; previous snapshot retained. ${errors.join("; ")}`);
  }

  if (collected.length === 0) {
    if (baseline) return baseline;
    const empty: NewsFeed = {
      items: [],
      fetchedAt: new Date().toISOString(),
      sources: feeds.map((feed) => feed.source),
      error: errors.join("; ") || "No headlines returned",
    };
    const fetchedAt = await writeSnapshot(SNAPSHOT_KEY, empty);
    await writeCache(LEGACY_CACHE_KEY, empty);
    return { ...empty, fetchedAt };
  }

  const byUrl = new Map<string, NewsItem>();
  const retained = (baseline?.items ?? []).filter((item) => failedSources.has(item.source));
  for (const item of [...collected, ...retained]) {
    if (!byUrl.has(item.url)) byUrl.set(item.url, item);
  }
  const items = [...byUrl.values()].sort((a, b) =>
    b.publishedAt.localeCompare(a.publishedAt),
  );
  const payload: NewsFeed = {
    items,
    fetchedAt: new Date().toISOString(),
    sources: feeds.map((feed) => feed.source),
    error: errors.length ? errors.join("; ") : null,
  };
  const fetchedAt = await writeSnapshot(SNAPSHOT_KEY, payload);
  await writeCache(LEGACY_CACHE_KEY, payload);
  return { ...payload, fetchedAt };
}

function parseFeed(xml: string, source: string): NewsItem[] {
  const blocks = xml.split(/<item[\s>]/i).slice(1);
  const items: NewsItem[] = [];
  for (const block of blocks) {
    const headline = decodeXml(tagText(block, "title"));
    const url = decodeXml(tagText(block, "link") || tagText(block, "guid"));
    const publishedRaw = tagText(block, "pubDate") || tagText(block, "dc:date");
    if (!headline || !url) continue;
    const published = Date.parse(publishedRaw);
    if (!publishedRaw || Number.isNaN(published) || !/^https?:\/\//i.test(url)) continue;
    const publishedAt = new Date(published).toISOString();
    const playerIds = matchPlayers(headline);
    if (playerIds.length === 0) continue;
    const impact = classifyHeadline(headline);
    items.push({
      id: `${source}:${url}`,
      headline,
      source,
      publishedAt,
      url: url.split("?")[0] ?? url,
      playerIds,
      impactPct: impact.impactPct,
      impactReason: impact.reason,
    });
  }
  return items;
}

function matchPlayers(headline: string): string[] {
  const folded = ` ${foldName(headline)} `;
  const hits: string[] = [];
  for (const player of PLAYERS) {
    if (playerMentioned(player, folded)) hits.push(player.id);
  }
  return hits;
}

function playerMentioned(player: Player, foldedHeadline: string): boolean {
  const aliases = [...new Set([player.name, ...player.aliases])];
  for (const alias of aliases) {
    const needle = foldName(alias);
    if (!needle) continue;
    if (!foldedHeadline.includes(` ${needle} `)) continue;
    if (aliasNeedsContext(alias) && !clubMentioned(player, foldedHeadline)) {
      continue;
    }
    return true;
  }
  return false;
}

function aliasNeedsContext(alias: string): boolean {
  const tokens = foldName(alias).split(" ").filter(Boolean);
  if (tokens.length >= 2) return false;
  return (tokens[0]?.length ?? 0) < 7;
}

function clubMentioned(player: Player, foldedHeadline: string): boolean {
  const needles = CLUB_NEEDLES[player.club] ?? [foldName(player.club)];
  return needles.some((needle) => foldedHeadline.includes(` ${foldName(needle)} `));
}

export function classifyHeadline(headline: string): {
  impactPct: number;
  reason: string;
} {
  const text = foldName(headline);
  if (
    /\b(player of the month|golden boy|ballon d or|footballer of the year|player of the year|golden boot)\b/.test(
      text,
    )
  ) {
    return {
      impactPct: 1.2,
      reason: "Published headline contains an award phrase",
    };
  }
  if (/\b(suspended|banned|sent off|red card|charged|arrested)\b/.test(text)) {
    return {
      impactPct: -1.5,
      reason: "Published headline contains a discipline phrase",
    };
  }
  if (/\b(injured|injury|ruled out)\b/.test(text)) {
    return {
      impactPct: -1,
      reason: "Published headline contains an injury phrase",
    };
  }
  return {
    impactPct: 0,
    reason: "Shown as published; no price adjustment",
  };
}

function tagText(block: string, tag: string): string {
  const match = block.match(
    new RegExp(`<${tag}[^>]*>(?:<\\!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?<\\/${tag}>`, "i"),
  );
  return match?.[1]?.trim() ?? "";
}

function decodeXml(value: string): string {
  return value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .trim();
}

async function fetchText(url: string): Promise<string> {
  const response = await fetchWithTimeout(url, {
    headers: { "User-Agent": "ExchangeXI/1.0 (play-money simulation)" },
  });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  return response.text();
}
