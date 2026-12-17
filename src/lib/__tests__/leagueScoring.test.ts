import { describe, it, expect } from 'vitest';
import {
  DYNASTY_STRENGTH,
  MAX_MULTIPLIER,
  MIN_MULTIPLIER,
  NO_ADJUSTMENT,
  StatLine,
  computeScoringMultipliers,
  fantasyPoints,
  marketPpr,
  replacementLevels,
  scoringDifferences,
  scoringMultiplier,
  standardScoring,
  statSeasonAt,
} from '../leagueScoring';
import { slimSeasonStats } from '../playerStats';

const std = standardScoring(1);

describe('fantasyPoints', () => {
  it('scores a stat line with standard scoring', () => {
    const line = { pass_yd: 300, pass_td: 2, pass_int: 1, rush_yd: 20, fum_lost: 1, pass_cmp: 25, pass_inc: 10 };
    // 12 + 8 - 1 + 2 - 2
    expect(fantasyPoints(line, std)).toBeCloseTo(19);
  });

  it('counts only the stats the scoring names', () => {
    const line = { pass_cmp: 25, pass_inc: 10, gp: 1 };
    expect(fantasyPoints(line, std)).toBe(0);
    expect(fantasyPoints(line, { ...std, pass_cmp: 0.5, pass_inc: -0.5 })).toBeCloseTo(7.5);
  });

  it('uses the PPR level given', () => {
    expect(fantasyPoints({ rec: 6 }, standardScoring(0.5))).toBe(3);
    expect(fantasyPoints({ rec: 6 }, standardScoring(0))).toBe(0);
  });
});

describe('scoringDifferences', () => {
  it('lists offensive rules that differ from standard', () => {
    const league = {
      ...std,
      pass_yd: 0.03999999910593033, // Sleeper's float for 0.04
      pass_cmp: 0.5,
      pass_inc: -0.5,
      rec_yd: 0.05,
      pts_allow_0: 12, // defense: not an offensive rule
      sack: 1,
    };
    expect(scoringDifferences(league, std)).toEqual([
      { key: 'pass_cmp', league: 0.5, standard: 0 },
      { key: 'pass_inc', league: -0.5, standard: 0 },
      { key: 'rec_yd', league: 0.05, standard: 0.1 },
    ]);
  });

  it('includes a standard rule the league dropped', () => {
    const { pass_int: _dropped, ...league } = std;
    expect(scoringDifferences(league, std)).toEqual([{ key: 'pass_int', league: 0, standard: -1 }]);
  });
});

describe('replacementLevels', () => {
  const players = [
    ...[30, 25, 20, 15].map(ppg => ({ position: 'QB' as const, ppg })),
    ...[22, 18, 14, 10, 6].map(ppg => ({ position: 'RB' as const, ppg })),
    ...[21, 17, 13, 9].map(ppg => ({ position: 'WR' as const, ppg })),
  ];

  it('is the best player left once dedicated slots are filled', () => {
    const { levels, starters } = replacementLevels(players, ['QB', 'RB', 'RB', 'WR', 'BN', 'K'], 2);
    expect(starters).toBe(8);
    expect(levels.QB).toBe(20);
    expect(levels.RB).toBe(6);
    expect(levels.WR).toBe(13);
  });

  it('gives flex slots to the best remaining eligible player', () => {
    // After QB/RB/WR: RB 14, 10 and WR 13, 9 remain; two flex go to 14 and 13
    const { levels } = replacementLevels(players, ['QB', 'RB', 'WR', 'FLEX'], 2);
    expect(levels.RB).toBe(10);
    expect(levels.WR).toBe(9);
    expect(levels.QB).toBe(20);
  });

  it('lets quarterbacks take superflex slots', () => {
    const { levels } = replacementLevels(players, ['QB', 'SUPER_FLEX'], 2);
    // QBs 30, 25 start; superflex takes RB 22 and WR 21 over QB 20
    expect(levels.QB).toBe(20);
    expect(levels.RB).toBe(18);
    expect(levels.WR).toBe(17);
  });

  it('uses the last starter when a position runs out', () => {
    const { levels } = replacementLevels(players, ['QB'], 6);
    expect(levels.QB).toBe(15);
    expect(levels.TE).toBe(0);
  });
});

// A small league: 2 teams, 1 QB / 1 RB / 1 WR. Three players per
// position, so the third is the replacement.
function season(lines: Record<string, StatLine>, weight = 1) {
  return { stats: lines, weight };
}

const qb = (cmp: number, inc: number, yd = 4000, td = 25): StatLine => ({
  gp: 16, pass_cmp: cmp, pass_inc: inc, pass_att: cmp + inc, pass_yd: yd, pass_td: td,
});
const rb = (yd: number, td: number): StatLine => ({ gp: 16, rush_att: 200, rush_yd: yd, rush_td: td });
const wr = (rec: number, yd: number, td: number): StatLine => ({ gp: 16, rec, rec_tgt: rec + 40, rec_yd: yd, rec_td: td });

const positions = {
  accurate: 'QB', scattershot: 'QB', backup: 'QB',
  rb1: 'RB', rb2: 'RB', rb3: 'RB',
  wr1: 'WR', wr2: 'WR', wr3: 'WR',
};
const stats = {
  // Same yards and touchdowns, very different accuracy
  accurate: qb(400, 150),
  scattershot: qb(330, 220),
  backup: qb(250, 200, 2800, 14),
  rb1: rb(1400, 12), rb2: rb(1000, 8), rb3: rb(600, 3),
  wr1: wr(110, 1500, 10), wr2: wr(80, 1000, 6), wr3: wr(50, 600, 3),
};
const lineup = ['QB', 'RB', 'WR', 'BN', 'BN'];

function multipliers(leagueScoring: Record<string, number>, overrides: Partial<Parameters<typeof computeScoringMultipliers>[0]> = {}) {
  return computeScoringMultipliers({
    seasons: [season(stats)],
    positions,
    leagueScoring,
    standardScoring: std,
    rosterPositions: lineup,
    numTeams: 2,
    ...overrides,
  });
}

describe('computeScoringMultipliers', () => {
  it('changes nothing when the league uses standard scoring', () => {
    const m = multipliers(std);
    expect(m.positions).toEqual({ QB: 1, RB: 1, WR: 1, TE: 1 });
    for (const value of Object.values(m.players)) expect(value).toBe(1);
  });

  it('ignores scoring that offensive players never touch', () => {
    const m = multipliers({ ...std, sack: 1, pts_allow_0: 10, fgm: 3 });
    for (const value of Object.values(m.players)) expect(value).toBe(1);
  });

  it('separates accurate passers from inaccurate ones when completions score', () => {
    const m = multipliers({ ...std, pass_cmp: 0.5, pass_inc: -0.5 });
    expect(m.players.accurate).toBeGreaterThan(1);
    expect(m.players.accurate).toBeGreaterThan(m.players.scattershot);
    // Quarterbacks as a group take a bigger share of the league's value,
    // which comes out of the other positions
    expect(m.positions.QB).toBeGreaterThan(1);
    expect(m.positions.RB).toBeLessThan(1);
    expect(m.players.rb1).toBeLessThan(1);
  });

  it('lowers receivers when receiving yards are worth less', () => {
    const m = multipliers({ ...std, rec_yd: 0.05 });
    expect(m.positions.WR).toBeLessThan(1);
    expect(m.players.wr1).toBeLessThan(1);
    expect(m.positions.RB).toBeGreaterThan(1);
  });

  it('keeps every multiplier inside the cap', () => {
    const m = multipliers({ ...std, pass_cmp: 5, pass_inc: -5, rec_yd: 0 });
    for (const value of [...Object.values(m.players), ...Object.values(m.positions)]) {
      expect(value).toBeGreaterThanOrEqual(MIN_MULTIPLIER);
      expect(value).toBeLessThanOrEqual(MAX_MULTIPLIER);
    }
    expect(m.players.accurate).toBe(MAX_MULTIPLIER);
  });

  it('moves a bench player with his position, not his own tiny numbers', () => {
    const m = multipliers({ ...std, pass_cmp: 0.5, pass_inc: -0.5 });
    expect(m.players.backup).toBe(m.positions.QB);
  });

  it('skips players without enough games', () => {
    const m = multipliers(
      { ...std, pass_cmp: 0.5, pass_inc: -0.5 },
      {
        seasons: [season({ ...stats, rookie: { ...qb(100, 20, 1200, 9), gp: 4 } })],
        positions: { ...positions, rookie: 'QB' },
      }
    );
    expect(m.players.rookie).toBeUndefined();
    expect(m.players.accurate).toBeDefined();
  });

  it('skips positions it does not price and players without stats', () => {
    const m = multipliers(
      { ...std, pass_cmp: 0.5, pass_inc: -0.5 },
      { positions: { ...positions, kicker: 'K', ghost: 'WR' } }
    );
    expect(m.players.kicker).toBeUndefined();
    expect(m.players.ghost).toBeUndefined();
  });

  it('weights recent seasons more heavily', () => {
    const league = { ...std, pass_cmp: 0.5, pass_inc: -0.5 };
    const improved = { ...stats, scattershot: qb(400, 150) };
    // Accurate lately, scattershot before
    const recent = multipliers(league, { seasons: [season(improved, 1), season(stats, 0.5)] });
    // Scattershot lately, accurate before
    const older = multipliers(league, { seasons: [season(stats, 1), season(improved, 0.5)] });
    expect(recent.players.scattershot).toBeGreaterThan(older.players.scattershot);
  });

  it('counts games across seasons toward the minimum', () => {
    const half = { ...qb(100, 20, 1200, 9), gp: 4 };
    const m = multipliers(std, {
      seasons: [season({ ...stats, split: half }), season({ split: half }, 0.5)],
      positions: { ...positions, split: 'QB' },
    });
    expect(m.players.split).toBeDefined();
  });

  it('makes no adjustment without stats', () => {
    expect(multipliers({ ...std, pass_cmp: 1 }, { seasons: [season({})] })).toEqual(NO_ADJUSTMENT);
    expect(multipliers({ ...std, pass_cmp: 1 }, { rosterPositions: ['BN', 'K'] })).toEqual(NO_ADJUSTMENT);
  });
});

describe('scoringMultiplier', () => {
  const m = { players: { a: 1.2, b: 0.8 }, positions: { QB: 1.1, RB: 1, WR: 0.9, TE: 1 } };

  it("uses the player's own multiplier", () => {
    expect(scoringMultiplier(m, 'a', 'QB')).toBeCloseTo(1.2);
  });

  it("falls back to the position's for players without one", () => {
    expect(scoringMultiplier(m, 'rookie', 'QB')).toBeCloseTo(1.1);
    expect(scoringMultiplier(m, 'rookie', 'WR')).toBeCloseTo(0.9);
  });

  it('leaves other positions alone', () => {
    expect(scoringMultiplier(m, 'kicker', 'K')).toBe(1);
    expect(scoringMultiplier(m, 'unknown', undefined)).toBe(1);
  });

  it('scales the move by strength', () => {
    expect(scoringMultiplier(m, 'a', 'QB', 0.5)).toBeCloseTo(1.1);
    expect(scoringMultiplier(m, 'b', 'WR', 0.5)).toBeCloseTo(0.9);
    expect(scoringMultiplier(m, 'a', 'QB', DYNASTY_STRENGTH)).toBeCloseTo(1 + 0.2 * DYNASTY_STRENGTH);
    expect(scoringMultiplier(m, 'a', 'QB', 0)).toBe(1);
  });
});

describe('slimSeasonStats', () => {
  it('keeps offensive players who played and drops the rest', () => {
    const slim = slimSeasonStats({
      TEAM_DAL: { gp: 17, pass_att: 600 },
      qb: { gp: 17, pass_att: 550 },
      wr: { gp: 12, rec_tgt: 90, rec: 60 },
      linebacker: { gp: 17, idp_tkl: 120 },
      inactive: { pass_att: 3 },
    });
    expect(Object.keys(slim).sort()).toEqual(['qb', 'wr']);
  });
});

describe('marketPpr', () => {
  it('maps the reception value to none, half or full', () => {
    expect(marketPpr({ rec: 0 })).toBe(0);
    expect(marketPpr({ rec: 0.5 })).toBe(0.5);
    expect(marketPpr({ rec: 1 })).toBe(1);
    expect(marketPpr({ rec: 0.75 })).toBe(1);
    expect(marketPpr({})).toBe(1);
    expect(marketPpr(null)).toBe(1);
  });
});

describe('statSeasonAt', () => {
  it('is the season under way from September on', () => {
    expect(statSeasonAt(Date.UTC(2024, 8, 1))).toBe(2024);
    expect(statSeasonAt(Date.UTC(2024, 10, 15))).toBe(2024);
    expect(statSeasonAt(Date.UTC(2024, 11, 31))).toBe(2024);
  });

  it('is the season just played before then', () => {
    expect(statSeasonAt(Date.UTC(2025, 0, 10))).toBe(2024);
    expect(statSeasonAt(Date.UTC(2025, 3, 28))).toBe(2024);
    expect(statSeasonAt(Date.UTC(2025, 7, 31))).toBe(2024);
  });
});
