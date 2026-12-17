// Sleeper season stats and the league scoring adjustment built from them.
// Server-only, like lib/players: it pulls in Node's zlib through the cache.

import { SleeperLeague, SleeperPlayersMap } from './types';
import { cachedText } from './serverCache';
import {
  NO_ADJUSTMENT,
  ScoringMultipliers,
  SeasonStats,
  StatLine,
  computeScoringMultipliers,
  standardScoring,
} from './leagueScoring';

const STATS_URL = 'https://api.sleeper.app/v1/stats/nfl/regular';

// Season totals for everyone who threw, ran or was targeted. Sleeper's
// payload (~1.2MB) is mostly defenders and team rows; this keeps ~400KB.
export function slimSeasonStats(stats: Record<string, StatLine>): Record<string, StatLine> {
  const slim: Record<string, StatLine> = {};
  for (const [id, line] of Object.entries(stats || {})) {
    if (id.startsWith('TEAM_') || !line || !line.gp) continue;
    if (line.pass_att || line.rush_att || line.rec_tgt || line.rec) slim[id] = line;
  }
  return slim;
}

const loaders = new Map<string, () => Promise<string>>();

// A season Sleeper has no stats for yet (or a failed request) is empty
export async function getSeasonStats(season: string): Promise<Record<string, StatLine>> {
  let load = loaders.get(season);
  if (!load) {
    load = cachedText(`sleeper-season-stats-v1-${season}`, 6 * 60 * 60, async () => {
      const response = await fetch(`${STATS_URL}/${season}`, { cache: 'no-store' });
      if (!response.ok) {
        throw new Error(`Sleeper API error: ${response.status} ${response.statusText}`);
      }
      return JSON.stringify(slimSeasonStats(await response.json()));
    });
    loaders.set(season, load);
  }
  try {
    return JSON.parse(await load()) as Record<string, StatLine>;
  } catch (error) {
    console.error(`Error fetching ${season} season stats:`, error);
    return {};
  }
}

// The league's season and the two before it, each counting half as much
// as the one after. Before a season has games its stats are empty, which
// leaves the earlier seasons to carry the same relative weights.
const SEASON_WEIGHTS = [1, 0.5, 0.25];

// How this league's scoring changes each player's value relative to the
// standard scoring the market values assume. `ppr` is the reception value
// those market values were requested for.
export async function getLeagueScoringMultipliers(
  league: Pick<SleeperLeague, 'season' | 'scoring_settings' | 'roster_positions' | 'total_rosters'>,
  players: SleeperPlayersMap,
  ppr: number
): Promise<ScoringMultipliers> {
  const latest = Number(league.season);
  if (!Number.isFinite(latest) || !league.scoring_settings) return NO_ADJUSTMENT;

  const seasons: SeasonStats[] = await Promise.all(
    SEASON_WEIGHTS.map(async (weight, i) => ({
      stats: await getSeasonStats(String(latest - i)),
      weight,
    }))
  );

  // Only players on an NFL team set the replacement level
  const positions: Record<string, string> = {};
  for (const [id, p] of Object.entries(players)) {
    if (p.team && p.position) positions[id] = p.position;
  }

  return computeScoringMultipliers({
    seasons,
    positions,
    leagueScoring: league.scoring_settings,
    standardScoring: standardScoring(ppr),
    rosterPositions: league.roster_positions || [],
    numTeams: league.total_rosters || 12,
  });
}
