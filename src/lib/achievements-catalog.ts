export type AchievementDef = {
  id: string;
  title: string;
  detail: string;
  target: number;
};

export const ACHIEVEMENTS: AchievementDef[] = [
  { id: "first_trade", title: "Opening trade", detail: "Complete your first trade.", target: 1 },
  { id: "first_sell", title: "First sale", detail: "Sell shares in a football player.", target: 1 },
  { id: "ten_trades", title: "Active book", detail: "Complete 10 trades.", target: 10 },
  { id: "fifty_trades", title: "Seasoned trader", detail: "Complete 50 trades.", target: 50 },
  { id: "profit_sell", title: "Sold in profit", detail: "Sell a holding above its average cost.", target: 1 },
  { id: "hold_five", title: "Five deep", detail: "Hold five football players at once.", target: 5 },
  { id: "hold_fifteen", title: "Full squad list", detail: "Hold 15 football players.", target: 15 },
  { id: "full_xi", title: "Full XI", detail: "Fill all 11 starting slots.", target: 11 },
  { id: "player_plus_20", title: "Plus 20%", detail: "Hold a football player up 20% on cost.", target: 1 },
  { id: "portfolio_plus_10", title: "Portfolio +10%", detail: "Lift portfolio return to +10%.", target: 1 },
  { id: "portfolio_plus_25", title: "Portfolio +25%", detail: "Lift portfolio return to +25%.", target: 1 },
  { id: "portfolio_plus_50", title: "Portfolio +50%", detail: "Lift portfolio return to +50%.", target: 1 },
  { id: "beat_index", title: "Beat the index", detail: "Outperform the Exchange XI Index.", target: 1 },
  { id: "wonderkid_scout", title: "Wonderkid scout", detail: "Buy a football player aged 21 or under before a 30% rise.", target: 1 },
  { id: "hold_recover", title: "Held and recovered", detail: "Hold through a drop below cost and recover.", target: 1 },
  { id: "first_scout", title: "Daily scout", detail: "Reveal a daily scout card.", target: 1 },
  { id: "first_call", title: "First Daily Call", detail: "Submit Daily Calls.", target: 1 },
  { id: "call_streak_3", title: "Three-day calls", detail: "Submit Daily Calls three days in a row.", target: 3 },
  { id: "call_streak_7", title: "Week of calls", detail: "Submit Daily Calls seven days in a row.", target: 7 },
  { id: "call_streak_30", title: "Month of calls", detail: "Submit Daily Calls 30 days in a row.", target: 30 },
  { id: "login_streak_3", title: "Three-day login", detail: "Claim the login streak three days running.", target: 3 },
  { id: "login_streak_7", title: "Week of logins", detail: "Claim the login streak seven days running.", target: 7 },
  { id: "perfect_call", title: "Perfect call", detail: "Land all three Daily Calls on a scored day.", target: 1 },
  { id: "rare_call", title: "Rare call", detail: "Land a correct Daily Call worth 5× rarity or more.", target: 1 },
  { id: "calls_10", title: "Ten call days", detail: "Submit Daily Calls on 10 days.", target: 10 },
  { id: "calls_50", title: "Fifty call days", detail: "Submit Daily Calls on 50 days.", target: 50 },
  { id: "call_day_100", title: "Hundred-point day", detail: "Score 100 or more on one Daily Calls day.", target: 1 },
  { id: "calls_week", title: "Seven call days", detail: "Submit Daily Calls on seven separate days.", target: 7 },
  { id: "join_league", title: "Friend league", detail: "Join someone else's friend league.", target: 1 },
  { id: "create_league", title: "League founder", detail: "Create a friend league.", target: 1 },
  { id: "join_duel", title: "Duel accepted", detail: "Join a weekly duel as the opponent.", target: 1 },
  { id: "create_duel", title: "Duel issued", detail: "Create a weekly duel.", target: 1 },
  { id: "win_duel", title: "Duel win", detail: "Win a weekly duel.", target: 1 },
  { id: "duel_wins_3", title: "Three duel wins", detail: "Win three weekly duels.", target: 3 },
  { id: "duel_wins_10", title: "Ten duel wins", detail: "Win ten weekly duels.", target: 10 },
  { id: "human_top_10", title: "Human top 10", detail: "Reach the human top 10 by trading return once at least 50 humans are ranked.", target: 1 },
  { id: "weekly_podium", title: "Weekly podium", detail: "Finish a weekly season in the top 3.", target: 1 },
  { id: "half_invested", title: "Capital at work", detail: "Hold shares worth at least half of starting cash.", target: 1 },
  { id: "ten_trophies", title: "Cabinet filling", detail: "Unlock 10 trophies.", target: 10 },
  { id: "twenty_trophies", title: "Cabinet hall", detail: "Unlock 20 trophies.", target: 20 },
];

export const ACHIEVEMENT_BY_ID = new Map(ACHIEVEMENTS.map((row) => [row.id, row]));
