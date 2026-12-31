import Link from "next/link";
import { BotBadge } from "@/components/BotBadge";
import { IndexPanel } from "@/components/IndexPanel";
import { Money } from "@/components/Money";
import { TraderAvatar } from "@/components/TraderAvatar";
import { getSessionUser } from "@/lib/auth";
import { BOT_BADGE_EXPLANATION, botsEnabled } from "@/lib/bots-enabled";
import { seedBotsIfNeeded } from "@/lib/bots";
import { formatPlayMoney, formatPct, STARTING_CASH } from "@/lib/format";
import {
  getLeaderboard,
  type LeaderboardFilter,
  type LeaderboardSort,
} from "@/lib/portfolio";
import { ensureRefreshLoop } from "@/lib/refresh";
import { CompetitionNav } from "@/components/CompetitionNav";
import { SeasonBoardList } from "@/components/SeasonBoardList";
import { SeasonResultBanner } from "@/components/SeasonResultBanner";
import { seasonLabel } from "@/lib/season-calendar";
import {
  readDivisionBoard,
  readOpenSeason,
  readPreviewDivision,
  readSeasonBoard,
  readUnseenSeasonResult,
  readUserDivision,
} from "@/lib/seasons";
import { standingsAreReady } from "@/lib/standings";

export const dynamic = "force-dynamic";

type RawSearchParams = Record<string, string | string[] | undefined>;

function first(val: string | string[] | undefined): string {
  return Array.isArray(val) ? (val[0] ?? "") : (val ?? "");
}

function parseFilter(raw: string): LeaderboardFilter {
  return raw === "humans" || raw === "bots" ? raw : "all";
}

function parseSort(raw: string): LeaderboardSort {
  return raw === "return" ? "return" : "value";
}

function hrefFor(filter: LeaderboardFilter, sort: LeaderboardSort, page = 1): string {
  const params = new URLSearchParams();
  if (filter !== "all") params.set("filter", filter);
  if (sort !== "value") params.set("sort", sort);
  if (page > 1) params.set("page", String(page));
  const query = params.toString();
  return query ? `/leaderboard?${query}` : "/leaderboard";
}

export default async function LeaderboardPage({
  searchParams,
}: {
  searchParams: Promise<RawSearchParams>;
}) {
  ensureRefreshLoop();
  const sp = await searchParams;
  const filter = parseFilter(first(sp.filter));
  const sort = parseSort(first(sp.sort));
  const pageRaw = Number(first(sp.page));
  const page = Number.isInteger(pageRaw) && pageRaw > 0 ? pageRaw : 1;
  const boardKind = first(sp.board);

  await seedBotsIfNeeded().catch(() => undefined);
  const boardsReady = await standingsAreReady().catch(() => false);

  const user = await getSessionUser();
  const unseen = user ? await readUnseenSeasonResult(user.id).catch(() => null) : null;
  const unseenBanner = unseen ? (
    <SeasonResultBanner
      seasonId={unseen.id}
      kind={unseen.kind}
      periodKey={unseen.periodKey}
      startsAt={unseen.startsAt}
    />
  ) : null;

  if (boardKind === "weekly" || boardKind === "monthly") {
    const season = await readOpenSeason(boardKind);
    const seasonBoard = season ? await readSeasonBoard(season.id, page, 50) : { rows: [], total: 0 };
    const label = season ? seasonLabel(season.kind, season.startsAt) : null;
    return (
      <div style={{ display: "grid", gap: 14, paddingTop: 8 }}>
        <div>
          <h1 style={{ margin: 0, letterSpacing: "-0.04em" }}>
            {boardKind === "weekly" ? "Weekly season" : "Monthly season"}
          </h1>
          <p className="muted" style={{ margin: "6px 0 0", lineHeight: 1.5 }}>
            Ranked by % return this {boardKind === "weekly" ? "week" : "month"}. Bonus cash is excluded.
            {label ? ` ${label}.` : ""}
          </p>
        </div>
        {unseenBanner}
        <CompetitionNav current={boardKind} />
        {season && (
          <Link href={`/seasons/${season.id}`} className="chip" style={{ width: "fit-content" }}>
            Open {label} board
          </Link>
        )}
        {!boardsReady && seasonBoard.rows.length === 0 ? (
          <p className="muted">Boards are updating. Check back in a moment.</p>
        ) : (
          <SeasonBoardList rows={seasonBoard.rows} viewerNickname={user?.nickname} />
        )}
      </div>
    );
  }

  if (boardKind === "division") {
    const ownDivision = user ? await readUserDivision(user.id) : null;
    const preview = ownDivision ? null : await readPreviewDivision();
    const division = ownDivision ?? preview;
    const rows = division ? await readDivisionBoard(division.divisionId) : [];
    return (
      <div style={{ display: "grid", gap: 14, paddingTop: 8 }}>
        <div>
          <h1 style={{ margin: 0, letterSpacing: "-0.04em" }}>Division</h1>
          <p className="muted" style={{ margin: "6px 0 0", lineHeight: 1.5 }}>
            Monthly groups of about 50. Top scouts promote, bottom scouts relegate. Bots are labeled.
          </p>
        </div>
        {unseenBanner}
        <CompetitionNav current="division" />
        {ownDivision ? (
          <div className="card" style={{ padding: 16 }}>
            <strong>{ownDivision.name}</strong>
            <div className="muted" style={{ fontSize: 13, marginTop: 4 }}>
              Rank #{ownDivision.rank ?? "—"} of {ownDivision.size}
            </div>
          </div>
        ) : preview ? (
          <div className="card" style={{ padding: 16 }}>
            <strong>{preview.name}</strong>
            <div className="muted" style={{ fontSize: 13, marginTop: 4 }}>
              Public preview of the top division · {preview.size} scouts
              {user ? "" : " · sign in to see your own group"}
            </div>
          </div>
        ) : (
          <p className="muted">
            {boardsReady ? "Divisions open with the monthly season." : "Boards are updating. Check back in a moment."}
          </p>
        )}
        <SeasonBoardList rows={rows} viewerNickname={user?.nickname} />
      </div>
    );
  }

  const board = await getLeaderboard({
    filter,
    sort,
    page,
    pageSize: 50,
    viewerNickname: user?.nickname ?? null,
  });
  const totalPages = Math.max(1, Math.ceil(board.total / board.pageSize));
  const showBots = botsEnabled();

  return (
    <div style={{ display: "grid", gap: 14, paddingTop: 8 }}>
      <div>
        <h1 style={{ margin: 0, letterSpacing: "-0.04em" }}>Leaderboard</h1>
        <p className="muted" style={{ margin: "6px 0 0", lineHeight: 1.5 }}>
          Ranked by {sort === "return" ? `return since the ${formatPlayMoney(STARTING_CASH)} play-money start` : "play-money portfolio value"}.
          Humans and labeled bots share this board. Bots are computer rivals, not people.
        </p>
      </div>

      {unseenBanner}
      <CompetitionNav current="all" />
      {!boardsReady && board.rows.length === 0 ? (
        <p className="muted">Boards are updating. Check back in a moment.</p>
      ) : null}

      <IndexPanel index={board.index} compact />

      <div
        className="card"
        style={{
          padding: "12px 14px",
          display: "grid",
          gridTemplateColumns: "auto 1fr auto",
          gap: 10,
          alignItems: "center",
          borderColor: "#3a3320",
        }}
      >
        <strong className="muted">IDX</strong>
        <div>
          <strong>Exchange XI Index</strong>
          <div className="muted" style={{ fontSize: 12 }}>
            Benchmark, not a trader
          </div>
        </div>
        <div style={{ textAlign: "right" }}>
          <div style={{ fontWeight: 700 }}>{board.index.level.toFixed(2)}</div>
          <div
            className={board.index.returnPct > 0 ? "up" : board.index.returnPct < 0 ? "down" : "muted"}
            style={{ fontSize: 12 }}
          >
            {formatPct(board.index.returnPct)}
          </div>
        </div>
      </div>

      {board.viewer && (
        <div className="card" style={{ padding: 16, display: "grid", gap: 6 }}>
          <strong>Your place</strong>
          <p className="muted" style={{ margin: 0, lineHeight: 1.5 }}>
            Rank #{board.viewer.rank} overall · human rank #{board.viewer.humanRank}
            {board.viewer.gapToNext != null && board.viewer.nextNickname
              ? board.viewer.gapToNext > 0
                ? ` · ${formatPlayMoney(board.viewer.gapToNext)} more to pass ${board.viewer.nextNickname}${
                    board.viewer.nextIsBot ? " (BOT)" : ""
                  }`
                : ` · tied with ${board.viewer.nextNickname}${board.viewer.nextIsBot ? " (BOT)" : ""}`
              : " · you are currently first"}
          </p>
        </div>
      )}

      <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        {(["all", "humans", "bots"] as const).map((item) => (
          <Link
            key={item}
            href={hrefFor(item, sort)}
            className="chip"
            data-active={filter === item ? "true" : "false"}
          >
            {item === "all" ? "All" : item === "humans" ? "Humans" : "Bots"}
          </Link>
        ))}
        <Link href={hrefFor(filter, "value")} className="chip" data-active={sort === "value" ? "true" : "false"}>
          Value
        </Link>
        <Link href={hrefFor(filter, "return")} className="chip" data-active={sort === "return" ? "true" : "false"}>
          Return
        </Link>
      </div>

      {showBots && filter !== "humans" && (
        <p className="muted" style={{ margin: 0, fontSize: 12, lineHeight: 1.5 }} title={BOT_BADGE_EXPLANATION}>
          {BOT_BADGE_EXPLANATION}
        </p>
      )}

      {!showBots && filter === "bots" ? (
        <p className="muted">Bot traders are disabled.</p>
      ) : board.rows.length === 0 ? (
        <p className="muted">No traders in this filter yet.</p>
      ) : (
        <div style={{ display: "grid", gap: 8 }}>
          {board.rows.map((row) => {
            const mine = user?.nickname === row.nickname;
            return (
              <Link
                key={row.nickname}
                href={`/trader/${encodeURIComponent(row.nickname)}`}
                className="card"
                style={{
                  padding: "12px 14px",
                  display: "grid",
                  gridTemplateColumns: "28px 36px minmax(0, 1fr) auto",
                  gap: 10,
                  alignItems: "center",
                  borderColor: mine ? "var(--lime)" : undefined,
                }}
              >
                <strong className="muted">{row.rank}</strong>
                <TraderAvatar
                  nickname={row.displayName}
                  isBot={row.isBot}
                  avatarSeed={row.avatarSeed}
                  avatarUrl={row.avatarUrl}
                />
                <div>
                  <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                    <strong>{row.displayName}</strong>
                    {row.isBot && <BotBadge compact />}
                  </div>
                  <div className="muted" style={{ fontSize: 12 }}>
                    {row.isBot
                      ? row.personaLabel
                      : mine
                        ? `You · human rank #${row.humanRank}`
                        : `Human rank #${row.humanRank}`}
                  </div>
                </div>
                <div style={{ textAlign: "right" }}>
                  <div style={{ fontWeight: 700 }}>
                    <Money coins={row.totalValue} />
                  </div>
                  <div
                    className={row.pnl > 0 ? "up" : row.pnl < 0 ? "down" : "muted"}
                    style={{ fontSize: 12 }}
                  >
                    {formatPct(row.pnlPct)}
                  </div>
                </div>
              </Link>
            );
          })}
        </div>
      )}

      {totalPages > 1 && (
        <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
          {page > 1 ? (
            <Link href={hrefFor(filter, sort, page - 1)} className="ghost-btn">
              Previous
            </Link>
          ) : (
            <span />
          )}
          <span className="muted" style={{ alignSelf: "center", fontSize: 13 }}>
            Page {page} of {totalPages}
          </span>
          {page < totalPages ? (
            <Link href={hrefFor(filter, sort, page + 1)} className="ghost-btn">
              Next
            </Link>
          ) : (
            <span />
          )}
        </div>
      )}
    </div>
  );
}
