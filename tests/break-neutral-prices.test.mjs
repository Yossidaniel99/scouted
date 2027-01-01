import assert from "node:assert/strict";
import test from "node:test";

const { buildReconstructionDays } = await import("../src/lib/reconstruction-inputs.ts");
const { reconstructDailySeries } = await import("../src/lib/price-reconstruction.ts");
const {
  isInternationalBreakDay,
  isOffseasonDay,
  performanceSeasonForDate,
} = await import("../src/lib/break-calendar.ts");
const { computeExchangeXIValue, buildSeasonBaseline } = await import("../src/lib/valuation.ts");

function fixture(id, date, season, home, away, hg, ag) {
  return {
    match_date: date,
    league_id: 140,
    season,
    home_team_id: home,
    away_team_id: away,
    home_goals: hg,
    away_goals: ag,
    status: "FT",
    api_fixture_id: id,
  };
}

function appearance(date, season, team, minutes, rating, goals = 0, assists = 0) {
  return {
    match_date: date,
    api_team_id: team,
    league_id: 140,
    minutes,
    rating,
    goals,
    assists,
    yellow_cards: 0,
    red_cards: 0,
    played: minutes > 0,
    season,
  };
}

const player = {
  birthDate: "2003-05-01",
  storedAge: 23,
  positionGroup: "MF",
  teamId: 529,
  leagueId: 140,
};

const seasonStats = [
  { season: 2025, league_id: 140, team_id: 529, minutes: 1800, rating: 7.1, goals: 6, assists: 9, team_played: 38 },
  { season: 2024, league_id: 140, team_id: 529, minutes: 1200, rating: 7.0, goals: 6, assists: 4, team_played: 38 },
];

test("performance season stays on the previous campaign until the club plays", () => {
  const clubFixtures = [
    { date: "2026-05-17", season: 2025, teamId: 529 },
    { date: "2026-08-16", season: 2026, teamId: 529 },
  ];
  assert.equal(
    performanceSeasonForDate({
      labelledSeason: 2026,
      asOf: "2026-07-12",
      clubFixtures,
      teamId: 529,
    }),
    2025,
  );
  assert.equal(
    performanceSeasonForDate({
      labelledSeason: 2026,
      asOf: "2026-08-16",
      clubFixtures,
      teamId: 529,
    }),
    2026,
  );
});

test("summer break and international break are detected from the club calendar", () => {
  const dates = ["2026-03-20", "2026-04-08", "2026-05-17", "2026-08-16"];
  const seasonByDate = new Map([
    ["2026-03-20", 2025],
    ["2026-04-08", 2025],
    ["2026-05-17", 2025],
    ["2026-08-16", 2026],
  ]);
  assert.equal(isInternationalBreakDay({ asOf: "2026-03-28", dates, seasonByDate }), true);
  assert.equal(isOffseasonDay({ asOf: "2026-07-12", dates, seasonByDate }), true);
  assert.equal(isOffseasonDay({ asOf: "2026-05-17", dates, seasonByDate }), false);
});

test("reconstruction stays flat through a summer break", () => {
  const fixtures = [
    fixture(1, "2026-05-10", 2025, 529, 530, 2, 0),
    fixture(2, "2026-05-17", 2025, 531, 529, 1, 1),
    fixture(3, "2026-08-16", 2026, 529, 532, 3, 1),
  ];
  const matches = [
    appearance("2026-05-10", 2025, 529, 90, 7.4, 1, 0),
    appearance("2026-05-17", 2025, 529, 82, 7.2, 0, 1),
    appearance("2026-08-16", 2026, 529, 75, 7.6, 1, 1),
  ];
  const days = buildReconstructionDays({
    start: "2026-05-17",
    end: "2026-08-15",
    player,
    matches,
    transfers: [],
    seasonStats,
    fixtures,
  });
  const series = reconstructDailySeries({ days });
  const breakDays = series.points.filter((point) => point.date > "2026-05-17");
  assert.ok(breakDays.length > 50);
  const first = breakDays[0].price;
  for (const point of breakDays) {
    assert.equal(point.price, first, `${point.date} moved during the summer break`);
  }
  const july = series.points.find((point) => point.date === "2026-07-12");
  const june = series.points.find((point) => point.date === "2026-06-28");
  assert.ok(july && june);
  assert.equal(july.price, june.price);
  assert.ok(july.price > 40, "carried summer value should stay near the late-season level");
});

test("reconstruction stays flat through an international break", () => {
  const fixtures = [
    fixture(11, "2026-03-20", 2025, 529, 530, 1, 0),
    fixture(12, "2026-04-08", 2025, 531, 529, 0, 2),
  ];
  const matches = [
    appearance("2026-03-20", 2025, 529, 90, 7.5, 1, 0),
    appearance("2026-04-08", 2025, 529, 88, 7.3, 0, 1),
  ];
  const days = buildReconstructionDays({
    start: "2026-03-20",
    end: "2026-04-07",
    player,
    matches,
    transfers: [],
    seasonStats,
    fixtures,
  });
  const series = reconstructDailySeries({ days });
  const idle = series.points.filter((point) => point.date > "2026-03-20");
  assert.ok(idle.length >= 17);
  const first = idle[0].price;
  for (const point of idle) {
    assert.equal(point.price, first, `${point.date} moved during the international break`);
  }
});

test("a summer transfer uses the new club table instead of walking the price down", () => {
  const fixtures = [
    { match_date: "2026-05-17", league_id: 39, season: 2025, home_team_id: 50, away_team_id: 40, home_goals: 1, away_goals: 0, status: "FT" },
    { match_date: "2026-05-17", league_id: 135, season: 2025, home_team_id: 60, away_team_id: 61, home_goals: 2, away_goals: 0, status: "FT" },
  ];
  const matches = [{
    match_date: "2026-05-17", api_team_id: 50, league_id: 39, minutes: 90, rating: 7.1,
    goals: 0, assists: 0, yellow_cards: 0, red_cards: 0, played: true, season: 2025,
  }];
  const base = {
    start: "2026-06-21",
    end: "2026-07-05",
    player: { birthDate: "1994-05-28", storedAge: 32, positionGroup: "DF", teamId: 50, leagueId: 39 },
    matches,
    seasonStats: [
      { season: 2025, league_id: 39, team_id: 50, minutes: 1200, rating: 6.9, goals: 1, assists: 0, team_played: 38 },
      { season: 2024, league_id: 39, team_id: 50, minutes: 1500, rating: 7.0, goals: 1, assists: 1, team_played: 38 },
    ],
    fixtures,
  };
  const moved = reconstructDailySeries({
    days: buildReconstructionDays({
      ...base,
      transfers: [{ transfer_date: "2026-06-29", from_team_id: 50, to_team_id: 60 }],
    }),
  });
  const movedDays = buildReconstructionDays({
    ...base,
    transfers: [{ transfer_date: "2026-06-29", from_team_id: 50, to_team_id: 60 }],
  });
  const afterInput = movedDays.find((day) => day.date === "2026-07-05").modelInput;
  assert.equal(afterInput.leagueId, 135);
  assert.equal(afterInput.standingRank, 1);
  assert.ok(afterInput.teamPlayed > 0);
  const before = moved.points.find((point) => point.date === "2026-06-28").price;
  const after = moved.points.find((point) => point.date === "2026-07-05").price;
  assert.ok(after > before * 0.5, `missing-table collapse ${before} -> ${after}`);
  const ignored = reconstructDailySeries({
    days: buildReconstructionDays({
      ...base,
      transfers: [{ transfer_date: "2026-06-29", from_team_id: 0, to_team_id: 0 }],
    }),
  });
  assert.equal(
    ignored.points.find((point) => point.date === "2026-07-05").price,
    ignored.points.find((point) => point.date === "2026-06-28").price,
  );
});

test("a transfer onto a club with no stored table carries the previous price", () => {
  const fixtures = [
    { match_date: "2026-05-17", league_id: 88, season: 2025, home_team_id: 194, away_team_id: 195, home_goals: 1, away_goals: 0, status: "FT" },
  ];
  const days = buildReconstructionDays({
    start: "2026-06-21",
    end: "2026-07-19",
    player: { birthDate: "2007-01-01", storedAge: 19, positionGroup: "DF", teamId: 420, leagueId: 88 },
    matches: [],
    transfers: [{ transfer_date: "2026-06-30", from_team_id: 194, to_team_id: 420 }],
    seasonStats: [{ season: 2025, league_id: 88, team_id: 194, minutes: 900, rating: 6.8, goals: 0, assists: 1, team_played: 34 }],
    fixtures,
  });
  const series = reconstructDailySeries({ days });
  const before = series.points.find((point) => point.date === "2026-06-28").price;
  const after = series.points.find((point) => point.date === "2026-07-19").price;
  assert.equal(after, before);
});

test("missing current-season standings collapse club strength if the previous table is dropped", () => {
  const baseline = buildSeasonBaseline([
    { season: 2025, minutes: 1800, rating: 7.1, goals: 6, assists: 9, teamPlayed: 38 },
    { season: 2024, minutes: 1200, rating: 7.0, goals: 6, assists: 4, teamPlayed: 38 },
  ]);
  const withTable = computeExchangeXIValue({
    age: 23,
    positionGroup: "MF",
    leagueId: 140,
    standingRank: 1,
    leagueTeamCount: 20,
    teamPlayed: 38,
    teamPoints: 88,
    seasonMinutes: 1800,
    seasonRating: 7.1,
    seasonGoals: 6,
    seasonAssists: 9,
    recentAvgRating: 7.2,
    recentGamesCount: 5,
    recentMinutes: 400,
    baseline,
  });
  const wiped = computeExchangeXIValue({
    age: 23,
    positionGroup: "MF",
    leagueId: 140,
    standingRank: null,
    leagueTeamCount: 20,
    teamPlayed: null,
    teamPoints: null,
    seasonMinutes: 0,
    seasonRating: null,
    seasonGoals: 0,
    seasonAssists: 0,
    recentAvgRating: 7.2,
    recentGamesCount: 5,
    recentMinutes: 400,
    baseline,
  });
  assert.ok(wiped.modelValue < withTable.modelValue * 0.7);
});
