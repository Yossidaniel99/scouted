/** Minimum sample for Top rated and recent-form rankings. */
export const FORM_RANK_MIN_GAMES = 3;
export const FORM_RANK_MIN_MINUTES = 180;

export function qualifiesForFormRanking(games: number, minutes: number): boolean {
  return games >= FORM_RANK_MIN_GAMES && minutes >= FORM_RANK_MIN_MINUTES;
}

/** Card corner rating. Dash when the recent sample is too small. */
export function cardAverageLabel(input: {
  recentAvgRating: number | null | undefined;
  recentGamesCount: number;
  recentMinutes: number;
}): string {
  if (
    input.recentAvgRating == null ||
    !Number.isFinite(input.recentAvgRating) ||
    !qualifiesForFormRanking(input.recentGamesCount, input.recentMinutes)
  ) {
    return "—";
  }
  return input.recentAvgRating.toFixed(1);
}

export const RECENT_MINUTES_SQL = `
  (
    select coalesce(sum(minutes), 0)::int
    from (
      select minutes
      from player_match_stats s
      where s.api_player_id = players.api_player_id
        and s.played = true
      order by match_date desc, api_fixture_id desc
      limit 5
    ) recent_form
  ) as recent_minutes
`;

/** Last-5 played matches, requiring a real sample rather than one or two cameos. */
export const FORM_RANK_SQL = `
  api_player_id in (
    select api_player_id
    from (
      select
        api_player_id,
        minutes,
        row_number() over (
          partition by api_player_id
          order by match_date desc, api_fixture_id desc
        ) as rn
      from player_match_stats
      where played = true
    ) recent
    where rn <= 5
    group by api_player_id
    having count(*) >= ${FORM_RANK_MIN_GAMES}
       and coalesce(sum(minutes), 0) >= ${FORM_RANK_MIN_MINUTES}
  )
`;
