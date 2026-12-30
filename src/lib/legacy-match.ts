export type MatchLegacy = {
  id: string;
  name: string;
  aliases: string[];
  club: string;
  birthDate: string;
  birthYear: number;
};

export type MatchCandidate = {
  apiPlayerId: number;
  name: string;
  fullName?: string | null;
  birthDate: string | null;
  club: string;
};

export function foldMatchName(value: string): string {
  return value
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[ıİ]/g, "i")
    .replace(/[øØ]/g, "o")
    .replace(/[łŁ]/g, "l")
    .replace(/ß/g, "ss")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const particles = new Set(["de", "da", "do", "dos", "das", "del", "di", "van", "von", "der", "la", "le", "el"]);

function tokens(value: string): string[] {
  return foldMatchName(value).split(" ").filter((t) => t && !particles.has(t));
}

function distance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(
        prev[j]! + 1,
        cur[j - 1]! + 1,
        prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    prev = cur;
  }
  return prev[b.length]!;
}

function tokenMatch(a: string, b: string): number {
  if (a === b) return 1;
  if ((a.length === 1 && b.startsWith(a)) || (b.length === 1 && a.startsWith(b))) return 0.6;
  if (a.length >= 5 && b.length >= 5) {
    const d = distance(a, b);
    if (d <= (Math.min(a.length, b.length) >= 8 ? 2 : 1)) return 0.8;
  }
  return 0;
}

const clubAliases: Record<string, string> = {
  psg: "paris saint germain",
  "bayern munchen": "bayern munich",
  inter: "inter milan",
  "internazionale": "inter milan",
};

function clubKey(value: string): string {
  const folded = foldMatchName(value)
    .split(" ")
    .filter((t) => !["fc", "cf", "club", "ac", "sc", "1"].includes(t))
    .join(" ");
  return clubAliases[folded] ?? folded;
}

export function sameClub(a: string, b: string): boolean {
  const x = clubKey(a);
  const y = clubKey(b);
  if (!x || !y) return false;
  return x === y || (" " + x + " ").includes(" " + y + " ") || (" " + y + " ").includes(" " + x + " ");
}

export function legacyMatchScore(legacy: MatchLegacy, candidate: MatchCandidate): number {
  const birth = candidate.birthDate;
  const exactBirth = birth != null && birth === legacy.birthDate;
  const club = sameClub(legacy.club, candidate.club);

  // Full birth dates, when available, are stronger evidence than a shared nickname.
  if (birth && birth !== legacy.birthDate) {
    if (Math.abs(Number(birth.slice(0, 4)) - legacy.birthYear) > 1) return 0;
    // Different dates in nearby years require an exact full name and the same club.
  }

  let best = 0;
  const legacyNames = [legacy.name, ...legacy.aliases];
  const candidateNames = [candidate.name, candidate.fullName ?? ""].filter(Boolean);
  for (const ln of legacyNames) {
    const lt = tokens(ln);
    if (lt.length === 0) continue;
    for (const cn of candidateNames) {
      const ct = tokens(cn);
      if (ct.length === 0) continue;
      const primaryLast = tokens(legacy.name).slice(-1)[0] ?? "";
      const last = lt[lt.length - 1]!;
      const surname = Math.max(...ct.map((t) => (t.length >= 3 ? tokenMatch(last, t) : Number(t === last))));
      const primarySurname = Math.max(
        ...ct.map((t) => (t.length >= 3 && primaryLast.length >= 3 ? tokenMatch(primaryLast, t) : 0)),
      );
      const joined = foldMatchName(ln).replace(/ /g, "");
      const candidateJoined = foldMatchName(cn).replace(/ /g, "");
      if (joined && joined === candidateJoined) {
        best = Math.max(best, 1);
        continue;
      }

      const matched = lt.map((t) => Math.max(...ct.map((c) => tokenMatch(t, c))));
      const coverage = matched.reduce((s, v) => s + v, 0) / lt.length;
      if (lt.length >= 2) {
        const first = lt[0]!;
        const firstMatch = Math.max(...ct.map((c) => tokenMatch(first, c)));
        const surnameEvidence = Math.max(surname, primarySurname);
        if (surnameEvidence >= 0.8 && firstMatch > 0) {
          best = Math.max(best, 0.55 + 0.4 * coverage);
        } else if (exactBirth && (surnameEvidence >= 0.8 || primarySurname >= 0.8)) {
          best = Math.max(best, 0.65);
        } else if (club && exactBirth && coverage >= 0.5) {
          best = Math.max(best, 0.6);
        }
      } else if (lt[0]!.length >= 4 && surname >= 0.8) {
        // Mononyms still need corroborating birth date or club evidence below.
        best = Math.max(best, 0.65 + 0.15 * surname);
      }
    }
  }

  if (best === 0) return 0;
  if (birth && !exactBirth) {
    return best >= 0.95 && club ? 0.55 : 0;
  }
  if (!birth && !club) return 0;
  return best + (exactBirth ? 0.3 : 0) + (club ? 0.15 : 0);
}

export function matchLegacyPlayer<T extends MatchLegacy>(
  candidate: MatchCandidate,
  legacy: Iterable<T>,
): T | null {
  const ranked = [...legacy]
    .map((player) => ({ player, score: legacyMatchScore(player, candidate) }))
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score);
  if (ranked.length === 0) return null;
  if (ranked.length > 1 && Math.abs(ranked[0]!.score - ranked[1]!.score) < 0.05) return null;
  return ranked[0]!.player;
}
