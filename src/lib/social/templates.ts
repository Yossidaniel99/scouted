import { formatPlayMoney } from "../format";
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

function clipName(name: string, max = 24): string {
  const trimmed = name.trim();
  if (trimmed.length <= max) return trimmed;
  return trimmed.slice(0, max - 1).trimEnd() + "…";
}

/** Stable FNV-1a hash so the same date and entity always get the same phrasing. */
export function variantIndex(seed: string, count: number): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  // Final avalanche so the low bits used by the modulo are well mixed.
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 0x85ebca6b) >>> 0;
  hash ^= hash >>> 13;
  hash = Math.imul(hash, 0xc2b2ae35) >>> 0;
  hash ^= hash >>> 16;
  return count > 0 ? (hash >>> 0) % count : 0;
}

function pick<T>(items: readonly T[], seed: string, salt: string): T {
  return items[variantIndex(seed + "|" + salt, items.length)]!;
}

const DISCLOSURES = [
  "free · play money",
  "Play money only, free to trade.",
  "Free to play · play money.",
  "Play-money prices · free.",
] as const;

function disclosure(seed: string): string {
  return pick(DISCLOSURES, seed, "disclosure");
}

function footer(seed: string, cta: string, link?: string): string {
  const disc = disclosure(seed).replace(/\.$/, "");
  return disc + " · " + cta + (link ? " " + link : "");
}

function pctPlain(value: number): string {
  return Math.abs(value).toFixed(1) + "%";
}

function pctSigned(value: number): string {
  return (value > 0 ? "+" : value < 0 ? "−" : "") + Math.abs(value).toFixed(1) + "%";
}

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(to + "T00:00:00Z") - Date.parse(from + "T00:00:00Z")) / 86_400_000);
}

function moverLine(rows: MoverFact[]): string {
  return rows
    .map((row) => clipName(row.shortName || row.name, 18) + " " + pctSigned(row.changePct))
    .join(" · ");
}

function finish(candidate: SocialCandidate | null): SocialCandidate | null {
  if (!candidate) return null;
  if (!tweetFits(candidate.text)) return null;
  return candidate;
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
  const entity = "market:" + date;
  const seed = date + "|" + entity;
  const top = risers[0]!;
  const bottom = fallers[0]!;
  const topName = clipName(top.shortName || top.name);
  const bottomName = clipName(bottom.shortName || bottom.name);
  const hooks = [
    "📈 " + topName + " jumped " + pctPlain(top.changePct) + " on " + shortDay(date) + ". Who fell?",
    "Biggest mover on " + shortDay(date) + ": " + topName + ", " + pctSigned(top.changePct) + ".",
    "Up " + pctPlain(top.changePct) + ". Down " + pctPlain(bottom.changePct) + ". The day's extremes:",
    bottomName + " dropped " + pctPlain(bottom.changePct) + " on " + shortDay(date) + ". Overreaction?",
  ];
  const upCap = risers.some((row) => row.atDailyCap);
  const downCap = fallers.some((row) => row.atDailyCap);
  const cap = top.dailyCapPct ?? bottom.dailyCapPct ?? 6;
  const upCount = Math.max(top.capCount ?? 0, risers.filter((row) => row.atDailyCap).length);
  const downCount = Math.max(bottom.capCount ?? 0, fallers.filter((row) => row.atDailyCap).length);
  const selected: string[] = upCap
    ? [
        upCount + (upCount === 1 ? " football player" : " football players") + " hit the daily max +" + cap + "% on " + shortDay(date) + ".",
        "📈 " + upCount + (upCount === 1 ? " player" : " players") + " hit the daily max +" + cap + "%. Who slipped?",
        shortDay(date) + ": " + upCount + " hit the daily max +" + cap + "%. See who dropped.",
      ]
    : downCap
      ? [
          downCount + (downCount === 1 ? " football player" : " football players") + " hit the daily max −" + cap + "% on " + shortDay(date) + ".",
          shortDay(date) + ": " + downCount + " hit the daily max −" + cap + "%.",
          downCount + " fell to the daily limit: they hit the daily max −" + cap + "%.",
        ]
      : hooks;
  const ctas = ["See every mover →", "Who's next? Open the market →", "Full list →"];
  const line = (rows: MoverFact[], max: number) =>
    rows.map((row) => clipName(row.shortName || row.name, max) + (row.atDailyCap ? "" : " " + pctSigned(row.changePct))).join(" · ");
  const build = (max: number, showNote: boolean) => {
    const up = upCap ? "▲ Daily max +" + cap + "%: " + line(risers.filter((r) => r.atDailyCap), max) +
      (risers.some((r) => !r.atDailyCap) ? " · " + line(risers.filter((r) => !r.atDailyCap), max) : "") : "▲ " + line(risers, max);
    const down = downCap ? "▼ Daily max −" + cap + "%: " + line(fallers.filter((r) => r.atDailyCap), max) +
      (fallers.some((r) => !r.atDailyCap) ? " · " + line(fallers.filter((r) => !r.atDailyCap), max) : "") : "▼ " + line(fallers, max);
    return [
      pick(selected, seed, "hook"),
      up,
      down,
      ...(showNote && (upCap || downCap) ? ["Ties ranked by gap to model target."] : []),
      footer(seed, pick(ctas, seed, "cta"), link),
    ].join("\n");
  };
  const text = upCap || downCap
    ? [build(18, true), build(18, false), build(12, false), build(8, false)].find((value) => tweetFits(value)) ?? build(8, false)
    : [
        pick(hooks, seed, "hook"),
        "",
        "▲ " + moverLine(risers),
        "▼ " + moverLine(fallers),
        "",
        footer(seed, pick(ctas, seed, "cta"), link),
      ].join("\n");
  return finish({
    template_id: "daily_movers",
    entity_id: entity,
    player_ids: [...risers, ...fallers].map((row) => row.playerId),
    score: 90 + Math.abs(top.changePct) + Math.abs(bottom.changePct),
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
        ...(row.atDailyCap ? { at_daily_cap: true, daily_cap_pct: row.dailyCapPct, cap_count: row.capCount } : {}),
        ...(row.modelGapPct !== undefined
          ? { target_price: row.targetPrice, model_gap_pct: row.modelGapPct, trade_volume_7d: row.volume7d }
          : {}),
      })),
      fallers: fallers.map((row) => ({
        player_id: row.playerId,
        name: row.name,
        change_pct: row.changePct,
        price: row.price,
        price_date: row.priceDate,
        ...(row.atDailyCap ? { at_daily_cap: true, daily_cap_pct: row.dailyCapPct, cap_count: row.capCount } : {}),
        ...(row.modelGapPct !== undefined
          ? { target_price: row.targetPrice, model_gap_pct: row.modelGapPct, trade_volume_7d: row.volume7d }
          : {}),
      })),
    },
  });
}

export function renderInForm(date: string, dataAsOf: string, fact: FormFact): SocialCandidate | null {
  if (!(fact.avgRating > 0) || fact.games < 5 || fact.minutes < 180) return null;
  const link = playerDeepLink(fact.playerId, "in_form");
  const seed = date + "|" + fact.playerId;
  const name = clipName(fact.name);
  const rating = fact.avgRating.toFixed(2);
  const ga = fact.goals + fact.assists;
  const hooks = [
    "🔥 " + rating + " average rating. " + name + " is on a run.",
    "Who's the hottest football player right now? " + name + ": " + rating + " over his last 5.",
    name + " has averaged " + rating + " in his last 5 matches.",
    "Form watch: " + name + ", " + rating + " average.",
  ];
  const ctas = ["See his chart →", "Is the price keeping up? →", "Check his price →"];
  const gaText = ga > 0 ? ", " + fact.goals + " goals and " + fact.assists + " assists" : "";
  const text = [
    pick(hooks, seed, "hook"),
    "",
    fact.minutes + " minutes from " + shortDay(fact.fromDate) + " to " + shortDay(fact.toDate) + gaText + ". Price " + formatPlayMoney(fact.price) + ".",
    "",
    footer(seed, pick(ctas, seed, "cta"), link),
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
  if (fact.includesReconstruction) return null;
  if (fact.fromPrice < 1 || fact.toPrice < 1 || !(fact.changePct > 0) || fact.changePct > 150) return null;
  const link = playerDeepLink(fact.playerId, "if_you_bought");
  const seed = date + "|" + fact.playerId;
  const name = clipName(fact.name);
  const pct = pctPlain(fact.changePct);
  const days = daysBetween(fact.fromDate, fact.toDate);
  if (!(days > 0)) return null;
  const span = shortDay(fact.fromDate) + " to " + shortDay(fact.toDate);
  let hooks: string[];
  let detail: string;
  if (fact.liveWindow === "since_launch" || fact.liveWindow === "since_date") {
    const since = (fact.liveWindow === "since_launch" ? "since launch on " : "since ") + shortDay(fact.fromDate);
    hooks = [
      name + " is up " + pct + " " + since + ".",
      "📈 +" + pct + " for " + name + " " + since + ".",
      "If you'd bought " + name + " on " + shortDay(fact.fromDate) + ": " + pctSigned(fact.changePct) + " " + since + ".",
      "Did you catch " + name + "? Up " + pct + " " + since + ".",
    ];
    detail = "Play-money price from " + span + ": " + formatPlayMoney(fact.fromPrice) + " → " + formatPlayMoney(fact.toPrice) + ".";
  } else {
    hooks = [
      "If you'd bought " + name + " " + days + " days ago: " + pctSigned(fact.changePct) + ".",
      name + " is up " + pct + " in " + days + " days. Did you catch it?",
      "📈 +" + pct + " in " + days + " days for " + name + ".",
      days + " days ago, " + name + " cost " + formatPlayMoney(fact.fromPrice) + ". Now " + formatPlayMoney(fact.toPrice) + ".",
    ];
    detail = "Play-money price from " + span + ": " + formatPlayMoney(fact.fromPrice) + " → " + formatPlayMoney(fact.toPrice) + ".";
  }
  const ctas = ["See the full chart →", "Where does it go next? →", "Open his page →"];
  const text = [
    pick(hooks, seed, "hook"),
    "",
    detail,
    "",
    footer(seed, pick(ctas, seed, "cta"), link),
  ].join("\n");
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
      window_days: days,
      from_price: fact.fromPrice,
      to_price: fact.toPrice,
      change_pct: fact.changePct,
      includes_reconstruction: fact.includesReconstruction,
      price_label: "live_price",
      ...(fact.liveWindow ? { live_window: fact.liveWindow, launch_date: fact.launchDate } : {}),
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
  const seed = date + "|" + fact.playerId;
  const name = clipName(fact.name);
  const gapPct = Math.round(gap * 100) + "%";
  const hooks = [
    "👀 " + name + ", " + fact.age + ", is priced " + gapPct + " below his model value.",
    "Wonderkid watch: " + name + " (" + fact.age + "). Still under his model value.",
    "The model rates " + name + " " + gapPct + " above his current price.",
    fact.age + " years old, and " + gapPct + " under his model value: " + name + ".",
  ];
  const ctas = ["See why →", "Scout him →", "Check his profile →"];
  const text = [
    pick(hooks, seed, "hook"),
    "",
    "Price " + formatPlayMoney(fact.price) + " · model target " + formatPlayMoney(fact.targetPrice) + " · " + fact.minutes + " min this season · as of " + shortDay(fact.asOf) + ".",
    "",
    footer(seed, pick(ctas, seed, "cta"), link),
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
      gap_pct: Math.round(gap * 10000) / 100,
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
  const top = rows[0]!;
  if (!Number.isFinite(top.rating) || !(top.minutes > 0) || !Number.isFinite(top.changePct) || !(top.rating > 0)) return null;
  const link = playerDeepLink(top.playerId, "post_match");
  const seed = date + "|" + top.playerId;
  const name = clipName(top.name);
  const rating = top.rating.toFixed(1);
  const move = pctSigned(top.changePct);
  const since = top.fromDate ? "since " + shortDay(top.fromDate) : "since the match";
  const hooks = [
    "⚽ " + name + " was rated " + rating + ". His price: " + move + " " + since + ".",
    "Rated " + rating + ": " + name + ". Price " + move + " " + since + ".",
    name + " put in a " + rating + " performance. Price " + move + " " + since + ".",
    "Post-match: " + name + ", rated " + rating + ". Price move " + since + ": " + move + ".",
  ];
  const ctas = ["See the move →", "Overreaction or fair? →", "Open his chart →"];
  const fixture = top.fixtureLabel?.trim();
  const contributions = top.goals !== undefined
    ? " · " + top.goals + (top.goals === 1 ? " goal, " : " goals, ") + (top.assists ?? 0) + (top.assists === 1 ? " assist" : " assists")
    : "";
  const prices = top.fromPrice !== undefined
    ? "\n" + formatPlayMoney(top.fromPrice) + " → " + formatPlayMoney(top.price)
    : "";
  const end = footer(seed, pick(ctas, seed, "cta"), link);
  const make = (label: string | undefined, extra: boolean) => [
    pick(hooks, seed, "hook"),
    "",
    (label ? label + " · " : "") + top.minutes + " min played" + (extra ? contributions : "") + " · " + shortDay(top.matchDate) + "." + (extra ? prices : ""),
    "",
    end,
  ].join("\n");
  const text = [
    make(fixture, true),
    make(fixture ? clipName(fixture, 36) : undefined, true),
    make(fixture ? clipName(fixture, 28) : undefined, false),
  ].find((value) => tweetFits(value)) ?? make(undefined, false);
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
      ...(top.fixtureId !== undefined
        ? {
            fixture_id: top.fixtureId,
            goals: top.goals,
            assists: top.assists,
            from_price: top.fromPrice,
            from_date: top.fromDate,
          }
        : {}),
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
  if (rows.some((row) => row.isBot)) return null;
  const link = leaderboardDeepLink("weekly_leaderboard");
  const seed = date + "|" + fact.seasonId;
  const leader = clipName(rows[0]!.displayName || rows[0]!.nickname, 20);
  const lead = pctSigned(rows[0]!.returnPct);
  const hooks = fact.closed
    ? [
        "🏆 " + leader + " topped last week's board at " + lead + ".",
        "Last week's top scouts are in. " + leader + " finished first.",
        "Weekly leaderboard: " + leader + " finished first at " + lead + ".",
        "Who led last week's board? " + leader + ", at " + lead + ".",
      ]
    : [
        "🏆 " + leader + " leads this week's board at " + lead + ".",
        "This week's board so far: " + leader + " is on top.",
        "Weekly leaderboard update: " + leader + " leads at " + lead + ".",
        "Who leads this week's board? " + leader + ", at " + lead + ".",
      ];
  const ctas = ["See the full board →", "Can you crack the top 3? →", "Full leaderboard →"];
  const lines = rows.map((row) => {
    const label = clipName(row.displayName || row.nickname, 20);
    return row.rank + ". " + label + " " + pctSigned(row.returnPct);
  });
  const text = [
    pick(hooks, seed, "hook"),
    "",
    ...lines,
    "",
    "Human traders only · " + footer(seed, pick(ctas, seed, "cta"), link),
  ].join("\n");
  return finish({
    template_id: "weekly_leaderboard",
    entity_id: "season:" + fact.seasonId,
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
      bots_excluded: true,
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
  const seed = date + "|" + fact.playerId;
  const name = clipName(fact.name);
  const hooks = [
    "Buy or sell? " + name + " is this week's most-traded football player.",
    "🗳️ " + name + " drew more trading than anyone else this week. Buy or sell?",
    "Most traded this week: " + name + ". Your call?",
    "Traders have been busy with " + name + " this week. Buy or sell?",
  ];
  if (fact.isMostTraded === false) {
    hooks.splice(
      0,
      hooks.length,
      "Buy or sell? " + name + " has been drawing trades this week.",
      "🗳️ " + name + " saw trades this week. Buy or sell?",
      "Your call on " + name + ": buy or sell?",
      "Traders have been busy with " + name + " this week. Buy or sell?",
    );
  }
  const text = [
    pick(hooks, seed, "hook"),
    "",
    "Price " + formatPlayMoney(fact.price) + " · " + shortDay(date) + ": " + pctSigned(fact.changePct) + ".",
    "",
    footer(seed, "Vote below."),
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
  const seed = date + "|" + fact.playerId;
  const name = clipName(fact.name);
  const n = fact.holders;
  const hooks =
    n === 1
      ? [
          "Only 1 trader holds " + name + " right now.",
          name + " has just 1 holder so far.",
          "One trader holds " + name + ". Who's next?",
        ]
      : [
          n + " traders hold " + name + ". Are you one of them?",
          "👥 " + name + " is the most-held football player on Exchange XI: " + n + " holders.",
          "Most held right now: " + name + ", with " + n + " traders.",
          n + " traders have " + name + " in their squad.",
        ];
  if (fact.isMostHeld === false && n > 1) {
    hooks.splice(
      0,
      hooks.length,
      n + " traders hold " + name + ". Are you one of them?",
      "👥 " + name + " is in " + n + " traders' portfolios.",
      n + " traders have " + name + " in their squad.",
    );
  }
  const ctas = ["See his price →", "Join them? →", "Open his page →"];
  const text = [
    pick(hooks, seed, "hook"),
    "",
    (fact.botHolders ? fact.botHolders + " of them " + (fact.botHolders === 1 ? "is a bot" : "are bots") + " · " : "") +
      "Price " + formatPlayMoney(fact.price) + ".",
    "",
    footer(seed, pick(ctas, seed, "cta"), link),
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
      ...(fact.botHolders !== undefined ? { bot_holders: fact.botHolders, human_holders: fact.holders - fact.botHolders } : {}),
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
  const seed = date + "|market:" + date;
  const n = fact.tradesToday;
  const hooks =
    n === 1
      ? ["1 trade by human traders on " + shortDay(date) + ".", "A single human trade on " + shortDay(date) + "."]
      : [
          "📊 " + n + " trades by human traders on " + shortDay(date) + ".",
          n + " human trades on " + shortDay(date) + ". Were you in?",
          "The market recorded " + n + " human trades on " + shortDay(date) + ".",
          shortDay(date) + " tally: " + n + " trades by human traders.",
        ];
  const botTrades = fact.botTrades ?? 0;
  if (fact.botTrades !== undefined) {
    hooks.splice(
      0,
      hooks.length,
      ...(n === 1
        ? ["1 trade on " + shortDay(date) + ".", "A single trade on " + shortDay(date) + "."]
        : [
            "📊 " + n + " trades on " + shortDay(date) + ".",
            n + " trades on " + shortDay(date) + ". Were you in?",
            "The market recorded " + n + " trades on " + shortDay(date) + ".",
            shortDay(date) + " tally: " + n + " football trades.",
          ]),
    );
  }
  const ctas = ["See what's moving →", "Open the market →", "Check the movers →"];
  const text = [
    pick(hooks, seed, "hook"),
    "",
    ...(fact.botTrades !== undefined
      ? [
          (n - botTrades) + " by human traders, " + botTrades + " by bots" +
            (fact.playersTraded ? ", across " + fact.playersTraded + (fact.playersTraded === 1 ? " football player." : " football players.") : "."),
          "",
        ]
      : []),
    footer(seed, pick(ctas, seed, "cta"), link),
  ].join("\n");
  return finish({
    template_id: "market_stat",
    entity_id: "market:" + date,
    player_ids: [],
    score: 50,
    text,
    image_url: cardImageUrl("market_stat", date, date),
    link,
    data_as_of: dataAsOf,
    source_facts: {
      date: fact.date,
      trades_today: fact.tradesToday,
      bots_excluded: fact.botTrades === undefined,
      ...(fact.botTrades !== undefined
        ? { bot_trades: botTrades, human_trades: n - botTrades, players_traded: fact.playersTraded }
        : {}),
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
