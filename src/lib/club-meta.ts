export type PositionGroup = "GK" | "DF" | "MF" | "FW";

export type SeasonCalendar = "european" | "calendar";

export type TopLeague = {
  id: number;
  name: string;
  shortName: string;
  country: string;
  flag: string;
  strength: number;
  teamCount: number;
  calendar: SeasonCalendar;
  floor: number;
  ceilingScale: number;
};

/** Original top-5. Kept so older imports and tests stay readable. */
export const TOP_5_LEAGUES: readonly TopLeague[] = [
  { id: 39, name: "Premier League", shortName: "PL", country: "England", flag: "🏴󠁧󠁢󠁥󠁮󠁧󠁿", strength: 1.15, teamCount: 20, calendar: "european", floor: 1.5, ceilingScale: 1 },
  { id: 140, name: "La Liga", shortName: "LL", country: "Spain", flag: "🇪🇸", strength: 1.08, teamCount: 20, calendar: "european", floor: 1.2, ceilingScale: 1 },
  { id: 135, name: "Serie A", shortName: "SA", country: "Italy", flag: "🇮🇹", strength: 1.02, teamCount: 20, calendar: "european", floor: 1.0, ceilingScale: 1 },
  { id: 78, name: "Bundesliga", shortName: "BL", country: "Germany", flag: "🇩🇪", strength: 1.02, teamCount: 18, calendar: "european", floor: 1.0, ceilingScale: 1 },
  { id: 61, name: "Ligue 1", shortName: "L1", country: "France", flag: "🇫🇷", strength: 0.92, teamCount: 18, calendar: "european", floor: 0.8, ceilingScale: 0.85 },
] as const;

/**
 * Extra leagues are synced in the background. Their published strength stays at
 * the model's existing "other leagues" prior (0.85) until the production
 * API-Football fee calibration writes a shrunk estimate.
 */
export const EXTRA_LEAGUE_STRENGTH_PRIOR = 0.85;

export const EXTRA_LEAGUES: readonly TopLeague[] = [
  { id: 94, name: "Primeira Liga", shortName: "PLG", country: "Portugal", flag: "🇵🇹", strength: EXTRA_LEAGUE_STRENGTH_PRIOR, teamCount: 18, calendar: "european", floor: 0.6, ceilingScale: 0.75 },
  { id: 40, name: "Championship", shortName: "CH", country: "England", flag: "🏴󠁧󠁢󠁥󠁮󠁧󠁿", strength: EXTRA_LEAGUE_STRENGTH_PRIOR, teamCount: 24, calendar: "european", floor: 0.6, ceilingScale: 0.72 },
  { id: 88, name: "Eredivisie", shortName: "ERE", country: "Netherlands", flag: "🇳🇱", strength: EXTRA_LEAGUE_STRENGTH_PRIOR, teamCount: 18, calendar: "european", floor: 0.55, ceilingScale: 0.7 },
  { id: 144, name: "Belgian Pro League", shortName: "BPL", country: "Belgium", flag: "🇧🇪", strength: EXTRA_LEAGUE_STRENGTH_PRIOR, teamCount: 18, calendar: "european", floor: 0.5, ceilingScale: 0.68 },
  { id: 253, name: "MLS", shortName: "MLS", country: "USA", flag: "🇺🇸", strength: EXTRA_LEAGUE_STRENGTH_PRIOR, teamCount: 30, calendar: "calendar", floor: 0.5, ceilingScale: 0.65 },
] as const;

export const SYNC_LEAGUES: readonly TopLeague[] = [...TOP_5_LEAGUES, ...EXTRA_LEAGUES];

/** @deprecated Use visibleLeagues() for UI and SYNC_LEAGUES for data refresh. */
export const TRADEABLE_LEAGUES: readonly TopLeague[] = SYNC_LEAGUES;

export const TOP_5_LEAGUE_BY_ID = new Map<number, TopLeague>(
  TOP_5_LEAGUES.map((league) => [league.id, league]),
);

export const EXTRA_LEAGUE_BY_ID = new Map<number, TopLeague>(
  EXTRA_LEAGUES.map((league) => [league.id, league]),
);

export const SYNC_LEAGUE_BY_ID = new Map<number, TopLeague>(
  SYNC_LEAGUES.map((league) => [league.id, league]),
);

export const TRADEABLE_LEAGUE_BY_ID = SYNC_LEAGUE_BY_ID;

export function visibleLeagues(extraEnabled: boolean): readonly TopLeague[] {
  return extraEnabled ? SYNC_LEAGUES : TOP_5_LEAGUES;
}

export function universeLabel(extraEnabled: boolean): string {
  return extraEnabled ? "Europe's top leagues + MLS" : "Top 5 European leagues";
}

export function isSyncedLeague(leagueId: number | null | undefined): boolean {
  return leagueId != null && SYNC_LEAGUE_BY_ID.has(leagueId);
}

export function isVisibleLeague(leagueId: number | null | undefined, extraEnabled: boolean): boolean {
  if (leagueId == null) return false;
  if (TOP_5_LEAGUE_BY_ID.has(leagueId)) return true;
  return extraEnabled && EXTRA_LEAGUE_BY_ID.has(leagueId);
}

export function isTradeableLeague(leagueId: number | null | undefined): boolean {
  return isSyncedLeague(leagueId);
}

const CLUB_META: Record<string, { short: string; color: string }> = {
  // Premier League
  "arsenal": { short: "ARS", color: "#EF0107" },
  "aston villa": { short: "AVL", color: "#670E36" },
  "bournemouth": { short: "BOU", color: "#DA291C" },
  "brentford": { short: "BRE", color: "#E30613" },
  "brighton": { short: "BHA", color: "#0057B8" },
  "burnley": { short: "BUR", color: "#6C1D45" },
  "chelsea": { short: "CHE", color: "#034694" },
  "crystal palace": { short: "CRY", color: "#1B458F" },
  "everton": { short: "EVE", color: "#003399" },
  "fulham": { short: "FUL", color: "#3A3F4B" },
  "ipswich": { short: "IPS", color: "#0044A9" },
  "leeds": { short: "LEE", color: "#D4AF37" },
  "leicester": { short: "LEI", color: "#003090" },
  "liverpool": { short: "LIV", color: "#C8102E" },
  "manchester city": { short: "MCI", color: "#6CABDD" },
  "manchester united": { short: "MUN", color: "#DA291C" },
  "newcastle": { short: "NEW", color: "#2D3139" },
  "nottingham forest": { short: "NFO", color: "#DD0000" },
  "southampton": { short: "SOU", color: "#D71920" },
  "sunderland": { short: "SUN", color: "#EB172B" },
  "tottenham": { short: "TOT", color: "#2B3A67" },
  "west ham": { short: "WHU", color: "#7A263A" },
  "wolves": { short: "WOL", color: "#FDB913" },
  "wolverhampton": { short: "WOL", color: "#FDB913" },
  // La Liga
  "alaves": { short: "ALA", color: "#0057B8" },
  "athletic club": { short: "ATH", color: "#EE2523" },
  "atletico madrid": { short: "ATM", color: "#CB3524" },
  "barcelona": { short: "BAR", color: "#A50044" },
  "celta vigo": { short: "CEL", color: "#78B7E7" },
  "elche": { short: "ELC", color: "#007A3D" },
  "espanyol": { short: "ESP", color: "#007FC8" },
  "getafe": { short: "GET", color: "#005999" },
  "girona": { short: "GIR", color: "#CD2534" },
  "las palmas": { short: "LPA", color: "#F2C500" },
  "leganes": { short: "LEG", color: "#005BAC" },
  "levante": { short: "LEV", color: "#A50044" },
  "mallorca": { short: "MLL", color: "#E20613" },
  "osasuna": { short: "OSA", color: "#D91A21" },
  "oviedo": { short: "OVI", color: "#00529F" },
  "rayo vallecano": { short: "RAY", color: "#E53027" },
  "real betis": { short: "BET", color: "#0BB363" },
  "real madrid": { short: "RMA", color: "#C9A227" },
  "real sociedad": { short: "RSO", color: "#0067B1" },
  "sevilla": { short: "SEV", color: "#D40028" },
  "valencia": { short: "VAL", color: "#EE7600" },
  "valladolid": { short: "VLL", color: "#5E2A84" },
  "villarreal": { short: "VIL", color: "#E5B80B" },
  // Serie A
  "ac milan": { short: "MIL", color: "#FB090B" },
  "milan": { short: "MIL", color: "#FB090B" },
  "atalanta": { short: "ATA", color: "#1E71B8" },
  "bologna": { short: "BOL", color: "#9E1B32" },
  "cagliari": { short: "CAG", color: "#990024" },
  "como": { short: "COM", color: "#0055A4" },
  "cremonese": { short: "CRE", color: "#A71930" },
  "empoli": { short: "EMP", color: "#00579C" },
  "fiorentina": { short: "FIO", color: "#482E92" },
  "genoa": { short: "GEN", color: "#A6192E" },
  "verona": { short: "VER", color: "#005395" },
  "hellas verona": { short: "VER", color: "#005395" },
  "inter": { short: "INT", color: "#010E80" },
  "juventus": { short: "JUV", color: "#3B3F4A" },
  "lazio": { short: "LAZ", color: "#87D8F7" },
  "lecce": { short: "LEC", color: "#D62728" },
  "monza": { short: "MON", color: "#D6001C" },
  "napoli": { short: "NAP", color: "#007FFF" },
  "parma": { short: "PAR", color: "#F2C500" },
  "pisa": { short: "PIS", color: "#004B93" },
  "roma": { short: "ROM", color: "#8E1F2F" },
  "sassuolo": { short: "SAS", color: "#00A752" },
  "torino": { short: "TOR", color: "#8A1E03" },
  "udinese": { short: "UDI", color: "#3C4048" },
  "venezia": { short: "VEN", color: "#006847" },
  // Bundesliga
  "augsburg": { short: "AUG", color: "#BA3733" },
  "bayer leverkusen": { short: "B04", color: "#E32221" },
  "bayern munich": { short: "BAY", color: "#DC052D" },
  "bayern munchen": { short: "BAY", color: "#DC052D" },
  "bochum": { short: "BOC", color: "#005CA9" },
  "borussia dortmund": { short: "BVB", color: "#D4A800" },
  "borussia monchengladbach": { short: "BMG", color: "#1A7F37" },
  "eintracht frankfurt": { short: "SGE", color: "#E1000F" },
  "freiburg": { short: "SCF", color: "#D71920" },
  "hamburger sv": { short: "HSV", color: "#005CA9" },
  "heidenheim": { short: "HDH", color: "#E2001A" },
  "hoffenheim": { short: "TSG", color: "#1961B5" },
  "holstein kiel": { short: "KSV", color: "#005CA9" },
  "koln": { short: "KOE", color: "#ED1C24" },
  "1. fc koln": { short: "KOE", color: "#ED1C24" },
  "mainz": { short: "M05", color: "#C3141E" },
  "rb leipzig": { short: "RBL", color: "#DD0741" },
  "st. pauli": { short: "STP", color: "#624839" },
  "stuttgart": { short: "VFB", color: "#E32219" },
  "union berlin": { short: "FCU", color: "#EB1923" },
  "werder bremen": { short: "SVW", color: "#1D9053" },
  "wolfsburg": { short: "WOB", color: "#65B32E" },
  // Ligue 1
  "angers": { short: "ANG", color: "#3A3F4B" },
  "auxerre": { short: "AJA", color: "#0066B3" },
  "brest": { short: "SB29", color: "#E30613" },
  "le havre": { short: "HAC", color: "#5FA8D3" },
  "lens": { short: "RCL", color: "#D9A404" },
  "lille": { short: "LOSC", color: "#E01E13" },
  "lorient": { short: "FCL", color: "#F26522" },
  "lyon": { short: "OL", color: "#1D428A" },
  "marseille": { short: "OM", color: "#2FAEE0" },
  "metz": { short: "FCM", color: "#7B1E3A" },
  "monaco": { short: "ASM", color: "#E51B22" },
  "montpellier": { short: "MHSC", color: "#003B79" },
  "nantes": { short: "FCN", color: "#D4AF00" },
  "nice": { short: "OGCN", color: "#CC0000" },
  "paris fc": { short: "PFC", color: "#1B3C73" },
  "paris saint germain": { short: "PSG", color: "#004170" },
  "paris saint-germain": { short: "PSG", color: "#004170" },
  "reims": { short: "SDR", color: "#D71920" },
  "rennes": { short: "SRFC", color: "#D71920" },
  "saint-etienne": { short: "ASSE", color: "#00994C" },
  "strasbourg": { short: "RCSA", color: "#009FE3" },
  "toulouse": { short: "TFC", color: "#5E2B97" },
};

const FALLBACK_PALETTE = [
  "#2F5D8C",
  "#7B2D42",
  "#2E6F5E",
  "#6B4E71",
  "#8C5A2B",
  "#385170",
  "#5B6E2D",
  "#4A5568",
];

function normalizeKey(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function stableHash(value: string): number {
  let h = 2166136261;
  for (let i = 0; i < value.length; i++) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function clubVisual(clubName: string): { short: string; color: string } {
  const norm = normalizeKey(clubName);
  const direct = CLUB_META[norm];
  if (direct) return direct;
  for (const [key, meta] of Object.entries(CLUB_META)) {
    if (norm.includes(key) || key.includes(norm)) {
      return meta;
    }
  }
  const words = norm.split(" ").filter((w) => w.length > 0 && !["fc", "cf", "ac", "sc", "rc", "as", "us", "ss", "sv", "vfb", "vfl", "fsv", "tsg", "ogc", "stade", "olympique", "real", "de", "la", "le"].includes(w));
  const base = words[0] ?? norm.replace(/\s+/g, "");
  const short = base.slice(0, 3).toUpperCase() || "CLB";
  const color = FALLBACK_PALETTE[stableHash(norm) % FALLBACK_PALETTE.length]!;
  return { short, color };
}

const NATION_FLAGS: Record<string, string> = {
  "albania": "🇦🇱", "algeria": "🇩🇿", "andorra": "🇦🇩", "angola": "🇦🇴",
  "argentina": "🇦🇷", "armenia": "🇦🇲", "australia": "🇦🇺", "austria": "🇦🇹",
  "azerbaijan": "🇦🇿", "belgium": "🇧🇪", "benin": "🇧🇯", "bolivia": "🇧🇴",
  "bosnia and herzegovina": "🇧🇦", "brazil": "🇧🇷", "bulgaria": "🇧🇬",
  "burkina faso": "🇧🇫", "burundi": "🇧🇮", "cameroon": "🇨🇲", "canada": "🇨🇦",
  "cape verde": "🇨🇻", "cape verde islands": "🇨🇻", "central african republic": "🇨🇫",
  "chile": "🇨🇱", "china": "🇨🇳", "colombia": "🇨🇴", "comoros": "🇰🇲",
  "congo": "🇨🇬", "congo dr": "🇨🇩", "costa rica": "🇨🇷", "cote d ivoire": "🇨🇮",
  "ivory coast": "🇨🇮", "croatia": "🇭🇷", "cuba": "🇨🇺", "curacao": "🇨🇼",
  "cyprus": "🇨🇾", "czech republic": "🇨🇿", "czechia": "🇨🇿", "denmark": "🇩🇰",
  "dominican republic": "🇩🇴", "ecuador": "🇪🇨", "egypt": "🇪🇬", "el salvador": "🇸🇻",
  "england": "🏴󠁧󠁢󠁥󠁮󠁧󠁿", "equatorial guinea": "🇬🇶", "estonia": "🇪🇪",
  "finland": "🇫🇮", "france": "🇫🇷", "gabon": "🇬🇦", "gambia": "🇬🇲",
  "georgia": "🇬🇪", "germany": "🇩🇪", "ghana": "🇬🇭", "greece": "🇬🇷",
  "grenada": "🇬🇩", "guadeloupe": "🇬🇵", "guatemala": "🇬🇹", "guinea": "🇬🇳",
  "guinea bissau": "🇬🇼", "haiti": "🇭🇹", "honduras": "🇭🇳", "hungary": "🇭🇺",
  "iceland": "🇮🇸", "iran": "🇮🇷", "iraq": "🇮🇶", "ireland": "🇮🇪",
  "republic of ireland": "🇮🇪", "israel": "🇮🇱", "italy": "🇮🇹", "jamaica": "🇯🇲",
  "japan": "🇯🇵", "jordan": "🇯🇴", "kazakhstan": "🇰🇿", "kenya": "🇰🇪",
  "korea republic": "🇰🇷", "south korea": "🇰🇷", "kosovo": "🇽🇰", "latvia": "🇱🇻",
  "liberia": "🇱🇷", "libya": "🇱🇾", "lithuania": "🇱🇹", "luxembourg": "🇱🇺",
  "madagascar": "🇲🇬", "mali": "🇲🇱", "malta": "🇲🇹", "martinique": "🇲🇶",
  "mauritania": "🇲🇷", "mexico": "🇲🇽", "moldova": "🇲🇩", "montenegro": "🇲🇪",
  "morocco": "🇲🇦", "mozambique": "🇲🇿", "netherlands": "🇳🇱", "new zealand": "🇳🇿",
  "nigeria": "🇳🇬", "north macedonia": "🇲🇰", "fyr macedonia": "🇲🇰",
  "northern ireland": "🇬🇧", "norway": "🇳🇴", "panama": "🇵🇦", "paraguay": "🇵🇾",
  "peru": "🇵🇪", "philippines": "🇵🇭", "poland": "🇵🇱", "portugal": "🇵🇹",
  "romania": "🇷🇴", "russia": "🇷🇺", "scotland": "🏴󠁧󠁢󠁳󠁣󠁴󠁿", "senegal": "🇸🇳",
  "serbia": "🇷🇸", "sierra leone": "🇸🇱", "slovakia": "🇸🇰", "slovenia": "🇸🇮",
  "south africa": "🇿🇦", "spain": "🇪🇸", "suriname": "🇸🇷", "sweden": "🇸🇪",
  "switzerland": "🇨🇭", "syria": "🇸🇾", "togo": "🇹🇬", "trinidad and tobago": "🇹🇹",
  "tunisia": "🇹🇳", "turkey": "🇹🇷", "turkiye": "🇹🇷", "ukraine": "🇺🇦",
  "united states": "🇺🇸", "usa": "🇺🇸", "uruguay": "🇺🇾", "uzbekistan": "🇺🇿",
  "venezuela": "🇻🇪", "wales": "🏴󠁧󠁢󠁷󠁬󠁳󠁿", "zambia": "🇿🇲", "zimbabwe": "🇿🇼",
};

export function nationFlag(nationality: string | null | undefined): string {
  if (!nationality) return "";
  return NATION_FLAGS[normalizeKey(nationality)] ?? "";
}

export function normalizePosition(raw: string | null | undefined): {
  position: string;
  positionGroup: PositionGroup;
} {
  const s = (raw ?? "").trim().toUpperCase();
  if (s === "GK" || s.startsWith("GOAL")) return { position: "GK", positionGroup: "GK" };
  if (["CB", "LB", "RB", "LWB", "RWB", "DF"].includes(s)) {
    return { position: s, positionGroup: "DF" };
  }
  if (s.startsWith("DEF")) return { position: "DF", positionGroup: "DF" };
  if (["DM", "CM", "AM", "LM", "RM", "MF"].includes(s)) {
    return { position: s, positionGroup: "MF" };
  }
  if (s.startsWith("MID")) return { position: "MF", positionGroup: "MF" };
  if (["LW", "RW", "ST", "CF", "FW"].includes(s)) {
    return { position: s, positionGroup: "FW" };
  }
  if (s.startsWith("ATT") || s.startsWith("FOR")) return { position: "FW", positionGroup: "FW" };
  return { position: "MF", positionGroup: "MF" };
}

export function computeInitials(name: string): string {
  const parts = name
    .replace(/\./g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return "XI";
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  const first = parts[0]![0] ?? "";
  const last = parts[parts.length - 1]![0] ?? "";
  return (first + last).toUpperCase();
}

export function computeShortName(name: string): string {
  const trimmed = name.trim();
  if (trimmed.length <= 18) return trimmed;
  const parts = trimmed.split(/\s+/).filter(Boolean);
  if (parts.length <= 1) return trimmed.slice(0, 18);
  const last = parts[parts.length - 1]!;
  if (last.length >= 4) return last;
  return parts.slice(-2).join(" ");
}

export function computeAgeFromBirthDate(birthDate: string | null | undefined, asOfDate: string): number | null {
  if (!birthDate || !/^\d{4}-\d{2}-\d{2}$/.test(birthDate)) return null;
  const [by, bm, bd] = birthDate.split("-").map(Number);
  const [ay, am, ad] = asOfDate.slice(0, 10).split("-").map(Number);
  if (!by || !bm || !bd || !ay || !am || !ad) return null;
  let age = ay - by;
  if (am < bm || (am === bm && ad < bd)) age -= 1;
  return age >= 14 && age <= 55 ? age : null;
}

export function buildSearchText(name: string, club: string, nationality: string | null): string {
  return normalizeKey([name, club, nationality ?? ""].join(" "));
}
