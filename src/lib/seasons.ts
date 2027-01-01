import { asNumber, sql } from "./db";
import { monthlyWindow, seasonReturnPct, weeklyWindow, type SeasonWindow } from "./season-calendar";
import { rebuildTraderStandings } from "./standings";

export const DIVISION_GROUP_SIZE = 50;
export const PROMOTION_SLOTS = 5;

export type SeasonKind = "weekly" | "monthly";

export type SeasonRow = {
  id: number;
  kind: SeasonKind;
  periodKey: string;
  startsAt: string;
  endsAt: string;
  status: "open" | "closed";
};

export type SeasonStandingRow = {
  rank: number;
  userId: number;
  nickname: string;
  displayName: string;
  isBot: boolean;
  avatarSeed: string | null;
  returnPct: number;
  totalValue: number;
};

function iso(value: string | Date): string {
  return value instanceof Date ? value.toISOString() : String(value);
}

function mapSeason(row: {
  id: string | number;
  kind: SeasonKind;
  period_key: string;
  starts_at: string | Date;
  ends_at: string | Date;
  status: "open" | "closed";
}): SeasonRow {
  return {
    id: asNumber(row.id),
    kind: row.kind,
    periodKey: row.period_key,
    startsAt: iso(row.starts_at),
    endsAt: iso(row.ends_at),
    status: row.status,
  };
}

async function loadSeason(kind: SeasonKind, periodKey: string): Promise<SeasonRow | null> {
  const rows = await sql<{
    id: string | number;
    kind: SeasonKind;
    period_key: string;
    starts_at: string | Date;
    ends_at: string | Date;
    status: "open" | "closed";
  }>(
    "select id, kind, period_key, starts_at, ends_at, status from seasons where kind = $1 and period_key = $2",
    [kind, periodKey],
  );
  const row = rows[0];
  return row ? mapSeason(row) : null;
}

async function loadSeasonByStart(kind: SeasonKind, startsAt: Date): Promise<SeasonRow | null> {
  const rows = await sql<{
    id: string | number;
    kind: SeasonKind;
    period_key: string;
    starts_at: string | Date;
    ends_at: string | Date;
    status: "open" | "closed";
  }>(
    `select id, kind, period_key, starts_at, ends_at, status
     from seasons
     where kind = $1 and starts_at = $2::timestamptz
     order by id desc
     limit 1`,
    [kind, startsAt.toISOString()],
  );
  const row = rows[0];
  return row ? mapSeason(row) : null;
}

async function snapshotEntries(seasonId: number): Promise<void> {
  await sql(
    `insert into season_entries (
       season_id, user_id, start_value, start_bonus_net, live_value, live_return_pct
     )
     select $1, s.user_id, s.total_value, s.bonus_net, s.total_value, 0
     from trader_standings s
     on conflict (season_id, user_id) do nothing`,
    [seasonId],
  );
}

async function openSeason(window: SeasonWindow): Promise<SeasonRow> {
  const existing = (await loadSeason(window.kind, window.periodKey)) ?? (await loadSeasonByStart(window.kind, window.startsAt));
  if (existing) {
    if (existing.periodKey !== window.periodKey) {
      await sql("update seasons set period_key = $2 where id = $1", [existing.id, window.periodKey]);
      existing.periodKey = window.periodKey;
    }
    await snapshotEntries(existing.id);
    return existing;
  }
  const inserted = await sql<{ id: string | number }>(
    `insert into seasons (kind, period_key, starts_at, ends_at, status)
     values ($1, $2, $3, $4, 'open')
     returning id`,
    [window.kind, window.periodKey, window.startsAt.toISOString(), window.endsAt.toISOString()],
  );
  const season: SeasonRow = {
    id: asNumber(inserted[0]!.id),
    kind: window.kind,
    periodKey: window.periodKey,
    startsAt: window.startsAt.toISOString(),
    endsAt: window.endsAt.toISOString(),
    status: "open",
  };
  await snapshotEntries(season.id);
  if (window.kind === "monthly") {
    await assignDivisions(season.id);
  }
  return season;
}

function divisionName(tier: number, groupIndex: number): string {
  const names = ["Premier", "Championship", "League One", "League Two", "National", "Regional"];
  const tierName = names[tier - 1] ?? `Division ${tier}`;
  return `${tierName} · Group ${groupIndex}`;
}

async function assignDivisions(seasonId: number): Promise<void> {
  const existing = await sql<{ cnt: string | number }>(
    "select count(*) as cnt from divisions where season_id = $1",
    [seasonId],
  );
  if (asNumber(existing[0]?.cnt ?? 0) > 0) return;

  const traders = await sql<{ user_id: string | number; tier: number | null; rank_return: number }>(
    `select s.user_id, t.tier, s.rank_return
     from trader_standings s
     left join trader_division_tier t on t.user_id = s.user_id
     order by coalesce(t.tier, 99) asc, s.rank_return asc`,
  );

  const untiered = traders.filter((row) => row.tier == null);
  if (untiered.length === traders.length) {
    traders.forEach((row, index) => {
      row.tier = Math.floor(index / DIVISION_GROUP_SIZE) + 1;
    });
  } else {
    for (const row of traders) {
      if (row.tier == null) {
        const maxTier = Math.max(1, ...traders.map((item) => item.tier ?? 1));
        row.tier = maxTier;
      }
    }
  }

  const byTier = new Map<number, typeof traders>();
  for (const row of traders) {
    const tier = row.tier ?? 1;
    const list = byTier.get(tier) ?? [];
    list.push(row);
    byTier.set(tier, list);
    await sql(
      `insert into trader_division_tier (user_id, tier) values ($1, $2)
       on conflict (user_id) do update set tier = excluded.tier`,
      [asNumber(row.user_id), tier],
    );
  }

  for (const [tier, members] of byTier) {
    for (let i = 0; i < members.length; i += DIVISION_GROUP_SIZE) {
      const groupIndex = Math.floor(i / DIVISION_GROUP_SIZE) + 1;
      const slice = members.slice(i, i + DIVISION_GROUP_SIZE);
      const created = await sql<{ id: string | number }>(
        `insert into divisions (season_id, tier, group_index, name)
         values ($1, $2, $3, $4)
         returning id`,
        [seasonId, tier, groupIndex, divisionName(tier, groupIndex)],
      );
      const divisionId = asNumber(created[0]!.id);
      for (const member of slice) {
        await sql(
          `insert into division_members (division_id, user_id)
           values ($1, $2)
           on conflict do nothing`,
          [divisionId, asNumber(member.user_id)],
        );
      }
    }
  }
}

async function ensureDivisionMembership(seasonId: number): Promise<void> {
  const missing = await sql<{ user_id: string | number; tier: number | null }>(
    `select s.user_id, t.tier
     from trader_standings s
     left join trader_division_tier t on t.user_id = s.user_id
     where not exists (
       select 1
       from division_members m
       join divisions d on d.id = m.division_id
       where d.season_id = $1 and m.user_id = s.user_id
     )`,
    [seasonId],
  );
  if (missing.length === 0) return;
  const maxTierRow = await sql<{ max: number | null }>(
    "select max(tier) as max from divisions where season_id = $1",
    [seasonId],
  );
  const fallbackTier = maxTierRow[0]?.max ?? 1;
  for (const row of missing) {
    const tier = row.tier ?? fallbackTier;
    await sql(
      `insert into trader_division_tier (user_id, tier) values ($1, $2)
       on conflict (user_id) do nothing`,
      [asNumber(row.user_id), tier],
    );
    const openGroup = await sql<{ id: string | number; size: string | number }>(
      `select d.id, count(m.user_id) as size
       from divisions d
       left join division_members m on m.division_id = d.id
       where d.season_id = $1 and d.tier = $2
       group by d.id
       order by size asc, d.group_index asc
       limit 1`,
      [seasonId, tier],
    );
    let divisionId = openGroup[0] ? asNumber(openGroup[0].id) : null;
    if (!divisionId) {
      const created = await sql<{ id: string | number }>(
        `insert into divisions (season_id, tier, group_index, name)
         values ($1, $2, 1, $3) returning id`,
        [seasonId, tier, divisionName(tier, 1)],
      );
      divisionId = asNumber(created[0]!.id);
    }
    await sql(
      `insert into division_members (division_id, user_id) values ($1, $2)
       on conflict do nothing`,
      [divisionId, asNumber(row.user_id)],
    );
  }
}

export async function refreshOpenSeasonStandings(seasonId: number): Promise<void> {
  await snapshotEntries(seasonId);
  const season = await readSeasonById(seasonId);
  if (season?.kind === "monthly") {
    await assignDivisions(seasonId);
    await ensureDivisionMembership(seasonId);
  }
  const entries = await sql<{
    user_id: string | number;
    start_value: string | number;
    start_bonus_net: string | number;
    total_value: string | number;
    bonus_net: string | number;
  }>(
    `select e.user_id, e.start_value, e.start_bonus_net, s.total_value, s.bonus_net
     from season_entries e
     join trader_standings s on s.user_id = e.user_id
     where e.season_id = $1`,
    [seasonId],
  );
  const ranked = entries
    .map((row) => ({
      userId: asNumber(row.user_id),
      liveValue: asNumber(row.total_value),
      returnPct: seasonReturnPct({
        startValue: asNumber(row.start_value),
        startBonusNet: asNumber(row.start_bonus_net),
        liveValue: asNumber(row.total_value),
        liveBonusNet: asNumber(row.bonus_net),
      }),
    }))
    .sort((a, b) => b.returnPct - a.returnPct || a.userId - b.userId);

  for (let i = 0; i < ranked.length; i += 1) {
    const row = ranked[i]!;
    await sql(
      `update season_entries
       set live_value = $3, live_return_pct = $4, live_rank = $5
       where season_id = $1 and user_id = $2`,
      [seasonId, row.userId, row.liveValue, row.returnPct, i + 1],
    );
  }

  const divisions = await sql<{ id: string | number }>(
    "select id from divisions where season_id = $1",
    [seasonId],
  );
  for (const division of divisions) {
    const members = await sql<{ user_id: string | number; live_return_pct: string | number }>(
      `select m.user_id, e.live_return_pct
       from division_members m
       join season_entries e on e.season_id = $2 and e.user_id = m.user_id
       where m.division_id = $1`,
      [asNumber(division.id), seasonId],
    );
    const ordered = members
      .map((row) => ({ userId: asNumber(row.user_id), pct: asNumber(row.live_return_pct) }))
      .sort((a, b) => b.pct - a.pct || a.userId - b.userId);
    for (let i = 0; i < ordered.length; i += 1) {
      await sql(
        `update division_members
         set live_rank = $3, live_return_pct = $4
         where division_id = $1 and user_id = $2`,
        [asNumber(division.id), ordered[i]!.userId, i + 1, ordered[i]!.pct],
      );
    }
  }
}

async function awardBadge(userId: number, seasonId: number, badgeKey: string, label: string) {
  await sql(
    `insert into trader_badges (user_id, season_id, badge_key, label)
     values ($1, $2, $3, $4)
     on conflict (user_id, badge_key, season_id) do nothing`,
    [userId, seasonId, badgeKey, label],
  );
}

async function closeSeason(season: SeasonRow): Promise<void> {
  await refreshOpenSeasonStandings(season.id);
  await sql(
    `update season_entries
     set end_value = live_value, end_return_pct = live_return_pct, final_rank = live_rank
     where season_id = $1`,
    [season.id],
  );

  const podium = await sql<{ user_id: string | number; final_rank: number }>(
    `select user_id, final_rank from season_entries
     where season_id = $1 and final_rank <= 3
     order by final_rank asc`,
    [season.id],
  );
  for (const row of podium) {
    const medal = row.final_rank === 1 ? "Champion" : row.final_rank === 2 ? "Runner-up" : "Third place";
    await awardBadge(
      asNumber(row.user_id),
      season.id,
      `${season.kind}-podium-${row.final_rank}`,
      `${season.kind === "weekly" ? "Weekly" : "Monthly"} ${medal}`,
    );
  }

  if (season.kind === "monthly") {
    const divisions = await sql<{ id: string | number; tier: number }>(
      "select id, tier from divisions where season_id = $1",
      [season.id],
    );
    const maxTierRow = await sql<{ max: number | null }>("select max(tier) as max from divisions where season_id = $1", [
      season.id,
    ]);
    const maxTier = maxTierRow[0]?.max ?? 1;
    for (const division of divisions) {
      const members = await sql<{ user_id: string | number; live_rank: number; cnt: string | number }>(
        `select user_id, live_rank, count(*) over () as cnt
         from division_members
         where division_id = $1
         order by live_rank asc`,
        [division.id],
      );
      const size = members.length;
      const slots = size >= PROMOTION_SLOTS * 2 ? PROMOTION_SLOTS : Math.max(1, Math.floor(size / 5));
      for (const member of members) {
        let outcome: "promoted" | "relegated" | "stayed" = "stayed";
        let nextTier = division.tier;
        if (division.tier > 1 && member.live_rank <= slots) {
          outcome = "promoted";
          nextTier = division.tier - 1;
        } else if (division.tier < maxTier && member.live_rank > size - slots) {
          outcome = "relegated";
          nextTier = division.tier + 1;
        }
        await sql(
          `update division_members set final_rank = $3, outcome = $4
           where division_id = $1 and user_id = $2`,
          [division.id, asNumber(member.user_id), member.live_rank, outcome],
        );
        await sql(
          `insert into trader_division_tier (user_id, tier) values ($1, $2)
           on conflict (user_id) do update set tier = excluded.tier`,
          [asNumber(member.user_id), nextTier],
        );
        if (member.live_rank === 1) {
          await awardBadge(
            asNumber(member.user_id),
            season.id,
            "division-champion",
            "Division champion",
          );
        }
      }
    }
  }

  await sql("update seasons set status = 'closed', closed_at = now() where id = $1", [season.id]);
}

export async function ensureCompetitionState(now = new Date()): Promise<void> {
  await rebuildTraderStandings();
  const weekly = weeklyWindow(now);
  const monthly = monthlyWindow(now);

  const open = await sql<{
    id: string | number;
    kind: SeasonKind;
    period_key: string;
    starts_at: string | Date;
    ends_at: string | Date;
    status: "open" | "closed";
  }>("select id, kind, period_key, starts_at, ends_at, status from seasons where status = 'open'");

  for (const row of open) {
    if (new Date(row.ends_at).getTime() <= now.getTime()) {
      await closeSeason({
        id: asNumber(row.id),
        kind: row.kind,
        periodKey: row.period_key,
        startsAt: iso(row.starts_at),
        endsAt: iso(row.ends_at),
        status: row.status,
      });
    }
  }

  const weeklySeason = await openSeason(weekly);
  const monthlySeason = await openSeason(monthly);
  await refreshOpenSeasonStandings(weeklySeason.id);
  await refreshOpenSeasonStandings(monthlySeason.id);
}

export async function readOpenSeason(kind: SeasonKind): Promise<SeasonRow | null> {
  const window = kind === "weekly" ? weeklyWindow() : monthlyWindow();
  return (await loadSeason(kind, window.periodKey)) ?? (await loadSeasonByStart(kind, window.startsAt));
}

export async function listSeasons(limit = 24): Promise<SeasonRow[]> {
  const rows = await sql<{
    id: string | number;
    kind: SeasonKind;
    period_key: string;
    starts_at: string | Date;
    ends_at: string | Date;
    status: "open" | "closed";
  }>(
    `select id, kind, period_key, starts_at, ends_at, status
     from seasons
     order by starts_at desc, id desc
     limit $1`,
    [limit],
  );
  return rows.map(mapSeason);
}

export async function readSeasonById(id: number): Promise<SeasonRow | null> {
  const rows = await sql<{
    id: string | number;
    kind: SeasonKind;
    period_key: string;
    starts_at: string | Date;
    ends_at: string | Date;
    status: "open" | "closed";
  }>("select id, kind, period_key, starts_at, ends_at, status from seasons where id = $1", [id]);
  const row = rows[0];
  if (!row) return null;
  return {
    id: asNumber(row.id),
    kind: row.kind,
    periodKey: row.period_key,
    startsAt: iso(row.starts_at),
    endsAt: iso(row.ends_at),
    status: row.status,
  };
}

export async function readSeasonBoard(
  seasonId: number,
  page = 1,
  pageSize = 50,
): Promise<{ rows: SeasonStandingRow[]; total: number }> {
  const season = await readSeasonById(seasonId);
  const closed = season?.status === "closed";
  const rankCol = closed ? "final_rank" : "live_rank";
  const pctCol = closed ? "end_return_pct" : "live_return_pct";
  const valueCol = closed ? "end_value" : "live_value";
  const count = await sql<{ cnt: string | number }>(
    "select count(*) as cnt from season_entries where season_id = $1",
    [seasonId],
  );
  const rows = await sql<{
    rank: number;
    user_id: string | number;
    nickname: string;
    display_name: string;
    is_bot: boolean;
    avatar_seed: string | null;
    return_pct: string | number;
    total_value: string | number;
  }>(
    `select e.${rankCol} as rank, s.user_id, s.nickname, s.display_name, s.is_bot, s.avatar_seed,
            e.${pctCol} as return_pct, e.${valueCol} as total_value
     from season_entries e
     join trader_standings s on s.user_id = e.user_id
     where e.season_id = $1
     order by e.${rankCol} asc nulls last
     limit $2 offset $3`,
    [seasonId, pageSize, (page - 1) * pageSize],
  );
  return {
    total: asNumber(count[0]?.cnt ?? 0),
    rows: rows.map((row) => ({
      rank: row.rank,
      userId: asNumber(row.user_id),
      nickname: row.nickname,
      displayName: row.display_name,
      isBot: row.is_bot,
      avatarSeed: row.avatar_seed,
      returnPct: asNumber(row.return_pct),
      totalValue: asNumber(row.total_value),
    })),
  };
}

export async function readUserDivision(userId: number): Promise<{
  divisionId: number;
  name: string;
  tier: number;
  rank: number | null;
  size: number;
} | null> {
  const monthly = await readOpenSeason("monthly");
  if (!monthly) return null;
  const rows = await sql<{
    division_id: string | number;
    name: string;
    tier: number;
    live_rank: number | null;
    size: string | number;
  }>(
    `select d.id as division_id, d.name, d.tier, m.live_rank,
            (select count(*) from division_members x where x.division_id = d.id) as size
     from division_members m
     join divisions d on d.id = m.division_id
     where d.season_id = $1 and m.user_id = $2
     limit 1`,
    [monthly.id, userId],
  );
  const row = rows[0];
  if (!row) return null;
  return {
    divisionId: asNumber(row.division_id),
    name: row.name,
    tier: row.tier,
    rank: row.live_rank,
    size: asNumber(row.size),
  };
}

export async function readPreviewDivision(): Promise<{
  divisionId: number;
  name: string;
  tier: number;
  size: number;
} | null> {
  const monthly = await readOpenSeason("monthly");
  if (!monthly) return null;
  const rows = await sql<{
    id: string | number;
    name: string;
    tier: number;
    size: string | number;
  }>(
    `select d.id, d.name, d.tier,
            (select count(*) from division_members m where m.division_id = d.id) as size
     from divisions d
     where d.season_id = $1
     order by d.tier asc, d.group_index asc
     limit 1`,
    [monthly.id],
  );
  const row = rows[0];
  if (!row) return null;
  return {
    divisionId: asNumber(row.id),
    name: row.name,
    tier: row.tier,
    size: asNumber(row.size),
  };
}

export async function readDivisionBoard(divisionId: number): Promise<SeasonStandingRow[]> {
  const rows = await sql<{
    rank: number;
    user_id: string | number;
    nickname: string;
    display_name: string;
    is_bot: boolean;
    avatar_seed: string | null;
    return_pct: string | number;
    total_value: string | number;
  }>(
    `select m.live_rank as rank, s.user_id, s.nickname, s.display_name, s.is_bot, s.avatar_seed,
            m.live_return_pct as return_pct, s.total_value
     from division_members m
     join trader_standings s on s.user_id = m.user_id
     where m.division_id = $1
     order by m.live_rank asc nulls last`,
    [divisionId],
  );
  return rows.map((row) => ({
    rank: row.rank,
    userId: asNumber(row.user_id),
    nickname: row.nickname,
    displayName: row.display_name,
    isBot: row.is_bot,
    avatarSeed: row.avatar_seed,
    returnPct: asNumber(row.return_pct),
    totalValue: asNumber(row.total_value),
  }));
}

export async function readTraderBadges(userId: number): Promise<
  Array<{ label: string; badgeKey: string; awardedAt: string; seasonId: number | null }>
> {
  const rows = await sql<{
    label: string;
    badge_key: string;
    awarded_at: string | Date;
    season_id: string | number | null;
  }>(
    `select label, badge_key, awarded_at, season_id
     from trader_badges where user_id = $1
     order by awarded_at desc`,
    [userId],
  );
  return rows.map((row) => ({
    label: row.label,
    badgeKey: row.badge_key,
    awardedAt: iso(row.awarded_at),
    seasonId: row.season_id == null ? null : asNumber(row.season_id),
  }));
}

export async function readUnseenSeasonResult(userId: number): Promise<SeasonRow | null> {
  const rows = await sql<{
    id: string | number;
    kind: SeasonKind;
    period_key: string;
    starts_at: string | Date;
    ends_at: string | Date;
    status: "open" | "closed";
  }>(
    `select s.id, s.kind, s.period_key, s.starts_at, s.ends_at, s.status
     from seasons s
     join season_entries e on e.season_id = s.id and e.user_id = $1
     left join season_result_views v on v.season_id = s.id and v.user_id = $1
     where s.status = 'closed' and v.user_id is null
     order by s.closed_at desc
     limit 1`,
    [userId],
  );
  const row = rows[0];
  if (!row) return null;
  return {
    id: asNumber(row.id),
    kind: row.kind,
    periodKey: row.period_key,
    startsAt: iso(row.starts_at),
    endsAt: iso(row.ends_at),
    status: row.status,
  };
}

export async function markSeasonResultSeen(userId: number, seasonId: number): Promise<void> {
  await sql(
    `insert into season_result_views (user_id, season_id)
     values ($1, $2)
     on conflict do nothing`,
    [userId, seasonId],
  );
}

export async function readLatestClosedSeasons(limit = 6): Promise<SeasonRow[]> {
  const rows = await sql<{
    id: string | number;
    kind: SeasonKind;
    period_key: string;
    starts_at: string | Date;
    ends_at: string | Date;
    status: "open" | "closed";
  }>(
    `select id, kind, period_key, starts_at, ends_at, status
     from seasons where status = 'closed'
     order by closed_at desc
     limit $1`,
    [limit],
  );
  return rows.map((row) => ({
    id: asNumber(row.id),
    kind: row.kind,
    periodKey: row.period_key,
    startsAt: iso(row.starts_at),
    endsAt: iso(row.ends_at),
    status: row.status,
  }));
}
