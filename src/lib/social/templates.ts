import { formatPct, formatPlayMoney } from "../format";
import { shortDay } from "./dates";
import {
  cardImageUrl,
  leaderboardDeepLink,
  marketDeepLink,
  playerDeepLink,
} from "./links";
import { tweetFits } from "./tweet";
import type {
  BoughtFact,
  FormFact,
  LeaderboardFact,
  MarketStatFact,
  MilestoneFact,
  MoverFact,
  PollFact,
  PostMatchFact,
  SocialCandidate,
  SocialFacts,
  SocialTemplateId,
  WonderkidFact,
} from "./types";

function clipName(name: string, max = 22): string {
  const trimmed = name.trim();
  if (trimmed.length <= max) return trimmed;
  return `${trimmed.slice(0, max - 1).trimEnd()}…`;
}

function finish(candidate: SocialCandidate | null): SocialCandidate | null {
  if (!candidate) return null;
  if (!tweetFits(candidate.text)) return null;
  return candidate;
}

function moverLine(rows: MoverFact[]): string {
  return rows
    .map((row) => `${clipName(row.shortName || row.name, 16)} ${formatPct(row.changePct)}`)
    .join(", ");
}

export function renderDailyMovers(
  date: string,
  dataAsOf: string,
  movers: { risers: MoverFact[]; fallers: MoverFact[] },
): SocialCandidate | null {
  if (movers.risers.length < 3 || movers.fallers.length < 3) return null;
  const risers = movers.risers.slice(0, 3);
  const fallers = movers.fallers.slice(0, 3);
  if (risers.some((row) => !(row.changePct > 0)) || fallers.some((row) => !(row.changePct < 0))) {
    return null;
  }
  const link = marketDeepLink("daily_movers");
  const text = [
    "Today's biggest play-money movers.",
    "",
    `Up: ${moverLine(risers)}`,
    `Down: ${moverLine(fallers)}`,
    "",
    "Free football-player market.",
    `Trade free → ${link}`,
  ].join("\n");
  return finish({
    template_id: "daily_movers",
    entity_id: `market:${date}`,
    player_ids: [...risers, ...fallers].map((row) => row.playerId),
    score: 90 + Math.abs(risers[0]!.changePct) + Math.abs(fallers[0]!.changePct),
    text,
    image_url: cardImageUrl("daily_movers", date, date),
    link,
    data_as_of: dataAsOf,
    source_facts: {
      date,
      risers: risers.map((row) => ({
        player_id: row.playerId,
        name: row.name,
        change_pct: row.changePct,
        price: row.price,
        price_date: row.priceDate,
      })),
      fallers: fallers.map((row) => ({
        player_id: row.playerId,
        name: row.name,
        change_pct: row.changePct,
        price: row.price,
        price_date: row.priceDate,
      })),
    },
  });
}

export function renderInForm(date: string, dataAsOf: string, fact: FormFact): SocialCandidate | null {
  if (!(fact.avgRating > 0) || fact.games < 5 || fact.minutes < 180) return null;
  const link = playerDeepLink(fact.playerId, "in_form");
  const ga = fact.goals + fact.assists;
  const name = clipName(fact.name);
  const text = [
    `${name} leads recent form.`,
    "",
    `${fact.avgRating.toFixed(2)} avg rating over his last 5 matches (${shortDay(fact.fromDate)}–${shortDay(fact.toDate)}), ${ga} G/A.`,
    "",
    "Free play-money football market.",
    `Trade free → ${link}`,
  ].join("\n");
  return finish({
    template_id: "in_form",
    entity_id: fact.playerId,
    player_ids: [fact.playerId],
    score: 80 + fact.avgRating,
    text,
    image_url: cardImageUrl("in_form", fact.playerId, date),
    link,
    data_as_of: dataAsOf,
    source_facts: {
      player_id: fact.playerId,
      name: fact.name,
      avg_rating: fact.avgRating,
      minutes: fact.minutes,
      goals: fact.goals,
      assists: fact.assists,
      games: fact.games,
      from_date: fact.fromDate,
      to_date: fact.toDate,
      price: fact.price,
      change_pct: fact.changePct,
    },
  });
}

export function renderIfYouBought(
  date: string,
  dataAsOf: string,
  fact: BoughtFact,
): SocialCandidate | null {
  if (!(fact.fromPrice > 0) || !(fact.toPrice > 0) || !(fact.changePct > 0)) return null;
  const link = playerDeepLink(fact.playerId, "if_you_bought");
  const name = clipName(fact.name);
  const pct = formatPct(fact.changePct);
  const hook = fact.includesReconstruction
    ? `${name}'s model price is ${pct} vs 30 days ago.`
    : `If you'd bought ${name} 30 days ago you'd be ${pct}.`;
  const detail = fact.includesReconstruction
    ? "This window includes pre-launch model prices. Free play money."
    : "Play-money prices on a free football-player market.";
  const text = [hook, "", detail, `Trade free → ${link}`].join("\n");
  return finish({
    template_id: "if_you_bought",
    entity_id: fact.playerId,
    player_ids: [fact.playerId],
    score: 70 + fact.changePct,
    text,
    image_url: cardImageUrl("if_you_bought", fact.playerId, date),
    link,
    data_as_of: dataAsOf,
    source_facts: {
      player_id: fact.playerId,
      name: fact.name,
      from_date: fact.fromDate,
      to_date: fact.toDate,
      from_price: fact.fromPrice,
      to_price: fact.toPrice,
      change_pct: fact.changePct,
      includes_reconstruction: fact.includesReconstruction,
      price_label: fact.includesReconstruction ? "model_price" : "live_price",
    },
  });
}

export function renderWonderkid(
  date: string,
  dataAsOf: string,
  fact: WonderkidFact,
): SocialCandidate | null {
  if (fact.age > 21 || fact.age < 15) return null;
  if (!(fact.targetPrice > fact.price) || !(fact.price > 0)) return null;
  const gap = (fact.targetPrice - fact.price) / fact.price;
  if (gap < 0.15) return null;
  const link = playerDeepLink(fact.playerId, "wonderkid");
  const name = clipName(fact.name);
  const text = [
    `Wonderkid watch: ${name}, ${fact.age}.`,
    "",
    `Model target ${formatPlayMoney(fact.targetPrice)} vs price ${formatPlayMoney(fact.price)}, ${fact.minutes} min. As of ${shortDay(fact.asOf)}.`,
    "",
    "Free play-money football market.",
    `Trade free → ${link}`,
  ].join("\n");
  return finish({
    template_id: "wonderkid",
    entity_id: fact.playerId,
    player_ids: [fact.playerId],
    score: 75 + gap * 20,
    text,
    image_url: cardImageUrl("wonderkid", fact.playerId, date),
    link,
    data_as_of: dataAsOf,
    source_facts: {
      player_id: fact.playerId,
      name: fact.name,
      age: fact.age,
      minutes: fact.minutes,
      price: fact.price,
      target_price: fact.targetPrice,
      as_of: fact.asOf,
    },
  });
}

export function renderPostMatch(
  date: string,
  dataAsOf: string,
  rows: PostMatchFact[],
): SocialCandidate | null {
  if (rows.length === 0) return null;
  const ranked = [...rows].sort((a, b) => Math.abs(b.changePct) - Math.abs(a.changePct));
  const top = ranked[0]!;
  if (!Number.isFinite(top.rating) || !(top.minutes > 0) || top.changePct === 0) return null;
  const link = playerDeepLink(top.playerId, "post_match");
  const name = clipName(top.name);
  const text = [
    `After the final whistle: ${name} ${formatPct(top.changePct)}.`,
    "",
    `Rated ${top.rating.toFixed(1)} in ${top.minutes} min.`,
    "",
    "Free play-money football market.",
    `Trade free → ${link}`,
  ].join("\n");
  return finish({
    template_id: "post_match",
    entity_id: top.playerId,
    player_ids: [top.playerId],
    score: 100 + Math.abs(top.changePct),
    text,
    image_url: cardImageUrl("post_match", top.playerId, date),
    link,
    data_as_of: dataAsOf,
    source_facts: {
      player_id: top.playerId,
      name: top.name,
      change_pct: top.changePct,
      rating: top.rating,
      minutes: top.minutes,
      match_date: top.matchDate,
      fixture_label: top.fixtureLabel,
      price: top.price,
    },
  });
}

export function renderWeeklyLeaderboard(
  date: string,
  dataAsOf: string,
  fact: LeaderboardFact,
): SocialCandidate | null {
  if (fact.rows.length < 3) return null;
  const rows = fact.rows.slice(0, 3);
  const link = leaderboardDeepLink("weekly_leaderboard");
  const lines = rows.map((row) => {
    const label = clipName(row.displayName || row.nickname, 18);
    const bot = row.isBot ? " (bot)" : "";
    return `${row.rank}. ${label}${bot} ${formatPct(row.returnPct)}`;
  });
  const text = [
    "Weekly season leaders.",
    "",
    ...lines,
    "",
    "Free play-money football market.",
    `See the board → ${link}`,
  ].join("\n");
  return finish({
    template_id: "weekly_leaderboard",
    entity_id: `season:${fact.seasonId}`,
    player_ids: [],
    score: 85,
    text,
    image_url: cardImageUrl("weekly_leaderboard", date, date),
    link,
    data_as_of: dataAsOf,
    source_facts: {
      season_id: fact.seasonId,
      period_key: fact.periodKey,
      closed: fact.closed,
      rows: rows.map((row) => ({
        rank: row.rank,
        nickname: row.nickname,
        display_name: row.displayName,
        is_bot: row.isBot,
        return_pct: row.returnPct,
      })),
    },
  });
}

export function renderPoll(date: string, dataAsOf: string, fact: PollFact): SocialCandidate | null {
  if (!(fact.volume7d > 0)) return null;
  const link = playerDeepLink(fact.playerId, "poll_buy_sell");
  const name = clipName(fact.name);
  const text = [
    "Buy or sell?",
    "",
    `${name} is the most-traded football player on Exchange XI this week. Free play money.`,
    "",
    "Vote below.",
  ].join("\n");
  return finish({
    template_id: "poll_buy_sell",
    entity_id: fact.playerId,
    player_ids: [fact.playerId],
    score: 65,
    text,
    image_url: cardImageUrl("poll_buy_sell", fact.playerId, date),
    link,
    data_as_of: dataAsOf,
    source_facts: {
      player_id: fact.playerId,
      name: fact.name,
      traded_volume_7d: fact.volume7d,
      price: fact.price,
      change_pct: fact.changePct,
    },
    poll_options: ["Buy", "Sell"],
  });
}

export function renderMilestone(
  date: string,
  dataAsOf: string,
  fact: MilestoneFact,
): SocialCandidate | null {
  if (!(fact.holders > 0)) return null;
  const link = playerDeepLink(fact.playerId, "milestone");
  const name = clipName(fact.name);
  const text = [
    `Most held: ${name}.`,
    "",
    `${fact.holders} traders hold this football player on Exchange XI.`,
    "",
    "Free play-money market.",
    `Trade free → ${link}`,
  ].join("\n");
  return finish({
    template_id: "milestone",
    entity_id: fact.playerId,
    player_ids: [fact.playerId],
    score: 55 + Math.min(fact.holders, 20),
    text,
    image_url: cardImageUrl("milestone", fact.playerId, date),
    link,
    data_as_of: dataAsOf,
    source_facts: {
      player_id: fact.playerId,
      name: fact.name,
      holders: fact.holders,
      price: fact.price,
    },
  });
}

export function renderMarketStat(
  date: string,
  dataAsOf: string,
  fact: MarketStatFact,
): SocialCandidate | null {
  if (!(fact.tradesToday > 0)) return null;
  const link = marketDeepLink("market_stat");
  const text = [
    `${fact.tradesToday} trades today.`,
    "",
    "The free play-money football market is moving.",
    `Trade free → ${link}`,
  ].join("\n");
  return finish({
    template_id: "market_stat",
    entity_id: `market:${date}`,
    player_ids: [],
    score: 50,
    text,
    image_url: cardImageUrl("market_stat", date, date),
    link,
    data_as_of: dataAsOf,
    source_facts: {
      date: fact.date,
      trades_today: fact.tradesToday,
    },
  });
}

export function renderCandidatesFromFacts(facts: SocialFacts): SocialCandidate[] {
  const out: SocialCandidate[] = [];
  const push = (item: SocialCandidate | null) => {
    if (item) out.push(item);
  };
  if (facts.postMatch) push(renderPostMatch(facts.date, facts.dataAsOf, facts.postMatch));
  if (facts.movers) push(renderDailyMovers(facts.date, facts.dataAsOf, facts.movers));
  if (facts.leaderboard) push(renderWeeklyLeaderboard(facts.date, facts.dataAsOf, facts.leaderboard));
  if (facts.inForm) push(renderInForm(facts.date, facts.dataAsOf, facts.inForm));
  if (facts.wonderkid) push(renderWonderkid(facts.date, facts.dataAsOf, facts.wonderkid));
  if (facts.bought) push(renderIfYouBought(facts.date, facts.dataAsOf, facts.bought));
  if (facts.poll) push(renderPoll(facts.date, facts.dataAsOf, facts.poll));
  if (facts.milestone) push(renderMilestone(facts.date, facts.dataAsOf, facts.milestone));
  if (facts.marketStat) push(renderMarketStat(facts.date, facts.dataAsOf, facts.marketStat));
  return out.sort((a, b) => b.score - a.score || a.template_id.localeCompare(b.template_id));
}

export function isSocialTemplateId(value: string): value is SocialTemplateId {
  return (
    value === "daily_movers" ||
    value === "in_form" ||
    value === "if_you_bought" ||
    value === "wonderkid" ||
    value === "post_match" ||
    value === "weekly_leaderboard" ||
    value === "poll_buy_sell" ||
    value === "milestone" ||
    value === "market_stat"
  );
}
