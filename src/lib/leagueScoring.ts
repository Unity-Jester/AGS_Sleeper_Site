// League scoring adjustment for market trade values.
//
// FantasyCalc prices players for standard scoring at a given PPR level.
// A league that scores differently (points per completion, TE premium,
// half-value receiving yards, ...) rewards different players, so each
// player's recent stat lines are scored twice, once with the league's
// rules and once with the standard ones, and the market value is scaled
// by how much the player's value over replacement changes.
//
// Kept free of fetching and React so it can be tested directly.

export type StatLine = Record<string, number>;
export type Scoring = Record<string, number>;

export const SKILL_POSITIONS = ['QB', 'RB', 'WR', 'TE'] as const;
export type SkillPosition = (typeof SKILL_POSITIONS)[number];

export function isSkillPosition(position: string | null | undefined): position is SkillPosition {
  return SKILL_POSITIONS.includes(position as SkillPosition);
}

// Sleeper's default offensive scoring, which is what the market values
// assume. `ppr` is the reception value the market values were requested
// for, so a league at 0.75 PPR is compared against the full-PPR market.
export function standardScoring(ppr: number): Scoring {
  return {
    pass_yd: 0.04,
    pass_td: 4,
    pass_int: -1,
    pass_2pt: 2,
    rush_yd: 0.1,
    rush_td: 6,
    rush_2pt: 2,
    rec: ppr,
    rec_yd: 0.1,
    rec_td: 6,
    rec_2pt: 2,
    fum_lost: -2,
  };
}

// The PPR level market values are requested for: none, half or full
export function marketPpr(scoring: Scoring | null | undefined): 0 | 0.5 | 1 {
  const rec = scoring?.rec ?? 1;
  return rec === 0 ? 0 : rec === 0.5 ? 0.5 : 1;
}

// Sleeper's stat keys match its scoring keys (position bonuses such as
// bonus_rec_te included), so points are a straight dot product.
export function fantasyPoints(stats: StatLine, scoring: Scoring): number {
  let total = 0;
  for (const key in scoring) {
    const stat = stats[key];
    if (stat) total += stat * scoring[key];
  }
  return total;
}

// ---------------------------------------------------------------------------
// Scoring differences (for display)
// ---------------------------------------------------------------------------

export interface ScoringDifference {
  key: string;
  league: number;
  standard: number;
}

const OFFENSE_KEY = /^(pass_|rush_|rec$|rec_|bonus_(pass|rush|rec|fd)_|fum$|fum_lost$)/;

// Offensive scoring rules where the league differs from the standard
export function scoringDifferences(league: Scoring, standard: Scoring): ScoringDifference[] {
  const keys = new Set([...Object.keys(league), ...Object.keys(standard)]);
  const differences: ScoringDifference[] = [];
  for (const key of keys) {
    if (!OFFENSE_KEY.test(key)) continue;
    const l = league[key] || 0;
    const s = standard[key] || 0;
    // Sleeper stores per-yard values as floats (0.03999999910593033)
    if (Math.abs(l - s) > 1e-4) differences.push({ key, league: l, standard: s });
  }
  return differences.sort((a, b) => a.key.localeCompare(b.key));
}

// ---------------------------------------------------------------------------
// Replacement level
// ---------------------------------------------------------------------------

const SLOT_ELIGIBILITY: Record<string, SkillPosition[]> = {
  QB: ['QB'],
  RB: ['RB'],
  WR: ['WR'],
  TE: ['TE'],
  WRRB_FLEX: ['RB', 'WR'],
  REC_FLEX: ['WR', 'TE'],
  FLEX: ['RB', 'WR', 'TE'],
  SUPER_FLEX: ['QB', 'RB', 'WR', 'TE'],
};

export interface ReplacementLevels {
  // Points per game of the best player at each position left on the bench
  // once every team's lineup is full
  levels: Record<SkillPosition, number>;
  // Lineup slots filled across the league
  starters: number;
}

// Fill every team's starting lineup with the best scorers: dedicated
// slots first, then flex slots from most to least restrictive, each going
// to the best player still available at an eligible position.
export function replacementLevels(
  players: { position: SkillPosition; ppg: number }[],
  rosterPositions: string[],
  numTeams: number
): ReplacementLevels {
  const queues = {} as Record<SkillPosition, number[]>;
  const next = {} as Record<SkillPosition, number>;
  for (const pos of SKILL_POSITIONS) {
    queues[pos] = players.filter(p => p.position === pos).map(p => p.ppg).sort((a, b) => b - a);
    next[pos] = 0;
  }

  const slots = rosterPositions
    .map(slot => SLOT_ELIGIBILITY[slot])
    .filter((eligible): eligible is SkillPosition[] => !!eligible)
    .sort((a, b) => a.length - b.length);

  let starters = 0;
  for (const eligible of slots) {
    for (let team = 0; team < numTeams; team++) {
      let best: SkillPosition | null = null;
      for (const pos of eligible) {
        if (next[pos] >= queues[pos].length) continue;
        if (best === null || queues[pos][next[pos]] > queues[best][next[best]]) best = pos;
      }
      if (best === null) break;
      next[best]++;
      starters++;
    }
  }

  const levels = {} as Record<SkillPosition, number>;
  for (const pos of SKILL_POSITIONS) {
    const queue = queues[pos];
    // Everyone starting: the last starter is the replacement
    levels[pos] = queue.length === 0 ? 0 : queue[Math.min(next[pos], queue.length - 1)];
  }
  return { levels, starters };
}

// ---------------------------------------------------------------------------
// Multipliers
// ---------------------------------------------------------------------------

export interface SeasonStats {
  // Season totals by Sleeper player id; `gp` is games played
  stats: Record<string, StatLine>;
  // Recency weight
  weight: number;
}

export interface ScoringMultipliers {
  // Full-strength multiplier for each player with enough games to judge
  players: Record<string, number>;
  // How each position's share of the league's value changes; used for
  // players without their own multiplier (rookies, long-term injuries)
  positions: Record<SkillPosition, number>;
}

export const NO_ADJUSTMENT: ScoringMultipliers = {
  players: {},
  positions: { QB: 1, RB: 1, WR: 1, TE: 1 },
};

// Fewer games than this says too little about a player
export const MIN_GAMES = 6;
// No single player's value moves more than this, either way
export const MIN_MULTIPLIER = 0.7;
export const MAX_MULTIPLIER = 1.5;
// Weight of the positional shift against the player's own ratio, in units
// of an average starter's value over replacement. Value over replacement
// is tiny for fringe starters, so their raw ratio swings wildly; this
// pulls them toward what happens to their position as a whole.
const POSITION_PRIOR = 1;
// Dynasty values price years of future production, so they take less of
// an adjustment drawn from recent production than this-season values do
export const DYNASTY_STRENGTH = 0.75;

const clamp = (m: number) => Math.min(MAX_MULTIPLIER, Math.max(MIN_MULTIPLIER, m));
const round3 = (m: number) => Math.round(m * 1000) / 1000;

export function computeScoringMultipliers(input: {
  seasons: SeasonStats[];
  // Position of each player to consider, by Sleeper id
  positions: Record<string, string | null | undefined>;
  leagueScoring: Scoring;
  standardScoring: Scoring;
  rosterPositions: string[];
  numTeams: number;
}): ScoringMultipliers {
  const { seasons, positions, leagueScoring, standardScoring: standard, rosterPositions, numTeams } = input;

  // Recency-weighted points per game under each scoring
  const pool: { id: string; position: SkillPosition; league: number; standard: number }[] = [];
  for (const id in positions) {
    const position = positions[id];
    if (!isSkillPosition(position)) continue;

    let games = 0;
    let weightedGames = 0;
    let leaguePoints = 0;
    let standardPoints = 0;
    for (const season of seasons) {
      const line = season.stats[id];
      const gp = line?.gp || 0;
      if (gp <= 0) continue;
      games += gp;
      weightedGames += gp * season.weight;
      leaguePoints += fantasyPoints(line, leagueScoring) * season.weight;
      standardPoints += fantasyPoints(line, standard) * season.weight;
    }
    if (games < MIN_GAMES || weightedGames <= 0) continue;
    pool.push({
      id,
      position,
      league: leaguePoints / weightedGames,
      standard: standardPoints / weightedGames,
    });
  }

  // Value over replacement, in units of the average starter's, so the
  // league's total value is the same under both scorings and a multiplier
  // is a change in a player's share of it
  const normalized = (key: 'league' | 'standard'): number[] | null => {
    const { levels, starters } = replacementLevels(
      pool.map(p => ({ position: p.position, ppg: p[key] })),
      rosterPositions,
      numTeams
    );
    const over = pool.map(p => Math.max(0, p[key] - levels[p.position]));
    const total = over.reduce((s, v) => s + v, 0);
    if (starters === 0 || total <= 0) return null;
    const average = total / starters;
    return over.map(v => v / average);
  };

  const league = normalized('league');
  const base = normalized('standard');
  if (!league || !base) return NO_ADJUSTMENT;

  const positionMultipliers = {} as Record<SkillPosition, number>;
  for (const pos of SKILL_POSITIONS) {
    let leagueTotal = 0;
    let baseTotal = 0;
    pool.forEach((p, i) => {
      if (p.position !== pos) return;
      leagueTotal += league[i];
      baseTotal += base[i];
    });
    positionMultipliers[pos] = baseTotal > 0 && leagueTotal > 0 ? round3(clamp(leagueTotal / baseTotal)) : 1;
  }

  const players: Record<string, number> = {};
  pool.forEach((p, i) => {
    const prior = POSITION_PRIOR * positionMultipliers[p.position];
    players[p.id] = round3(clamp((league[i] + prior) / (base[i] + POSITION_PRIOR)));
  });

  return { players, positions: positionMultipliers };
}

// A player's multiplier: their own if they have one, else their
// position's. `strength` scales how far it moves from 1.
export function scoringMultiplier(
  multipliers: ScoringMultipliers,
  playerId: string,
  position: string | null | undefined,
  strength: number = 1
): number {
  const full =
    multipliers.players[playerId] ?? (isSkillPosition(position) ? multipliers.positions[position] : 1);
  return 1 + (full - 1) * strength;
}

// ---------------------------------------------------------------------------
// Past trades
// ---------------------------------------------------------------------------

// Multipliers for grading a past trade: its value-at-trade side uses the
// league's scoring and the stats known around the trade, its value-today
// side the current ones
export interface TradeScoring {
  atTrade: ScoringMultipliers;
  current: ScoringMultipliers;
}

// The latest NFL season with games as of a date: the year's own from
// September on, the previous year's before that. A trade made in the
// offseason is priced on the seasons already played, not the one coming.
export function statSeasonAt(timestampMs: number): number {
  const date = new Date(timestampMs);
  return date.getUTCMonth() >= 8 ? date.getUTCFullYear() : date.getUTCFullYear() - 1;
}
