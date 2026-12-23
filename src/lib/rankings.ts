// Power Rankings from external sources
import { FantasyCalcSettings, DraftPickSelection, TradeCalculation, TradeSide } from './types';
import { isFairTrade, buildOwnedPicks, TradedPickRecord } from './tradeCalculator';
import { parseCSVLine, normalizePlayerName, pickRoundLabel, getTeamName } from './utils';

export interface TeamPowerRanking {
  rank: number;
  rosterId: number;
  teamName: string;
  totalValue: number;
  topPlayers: { name: string; value: number }[];
}

export interface FantasyCalcPlayer {
  player: {
    id: number;
    name: string;
    sleeperId: string;
    position: string;
    maybeTeam: string;
  };
  value: number;
  redraftValue?: number;
  overallRank: number;
  positionRank: number;
}

export interface FantasyCalcValues {
  playerValues: Map<string, number>;
  pickValues: Map<string, number>;  // Key format: "2027 1st", "2027 1st (Early)", "2027 Pick 1.01"
  // This-season (redraft) value by Sleeper ID: what a player is worth to a
  // contender right now, as opposed to their long-term dynasty value
  redraftValues: Map<string, number>;
}

// Fetch FantasyCalc dynasty player values with configurable settings
export async function fetchFantasyCalcValues(
  settings?: Partial<FantasyCalcSettings>
): Promise<FantasyCalcValues> {
  const numQbs = settings?.numQbs || 1;
  const numTeams = settings?.numTeams || 12;
  const ppr = settings?.ppr ?? 1;

  try {
    const response = await fetch(
      `https://api.fantasycalc.com/values/current?isDynasty=true&numQbs=${numQbs}&numTeams=${numTeams}&ppr=${ppr}`,
      {
        next: { revalidate: 3600 }, // Cache for 1 hour
      }
    );

    if (!response.ok) {
      throw new Error('Failed to fetch FantasyCalc values');
    }

    const data: FantasyCalcPlayer[] = await response.json();
    const playerValues = new Map<string, number>();
    const pickValues = new Map<string, number>();
    const redraftValues = new Map<string, number>();

    for (const item of data) {
      // Check if it's a draft pick first (by name pattern or position)
      if (item.player?.name && isPickName(item.player.name)) {
        // Draft picks - stored by their FantasyCalc name format
        pickValues.set(item.player.name, item.value || 0);
      } else if (item.player?.sleeperId) {
        // Regular players
        playerValues.set(item.player.sleeperId, item.value || 0);
        redraftValues.set(item.player.sleeperId, item.redraftValue || 0);
      }
    }

    return { playerValues, pickValues, redraftValues };
  } catch (error) {
    console.error('Error fetching FantasyCalc values:', error);
    return { playerValues: new Map(), pickValues: new Map(), redraftValues: new Map() };
  }
}

// Check if a name is a draft pick ("2027 1st", "2027 1st (Early)" or
// "2027 Pick 1.01")
function isPickName(name: string): boolean {
  return /^\d{4}\s+((1st|2nd|3rd|4th)(\s+\((Early|Mid|Late)\))?|Pick\s+\d+\.\d+)$/i.test(name);
}

// Generate a pick key that matches FantasyCalc format (e.g., "2026 1st")
export function getPickKey(pick: DraftPickSelection): string {
  return `${pick.season} ${pickRoundLabel(pick.round)}`;
}

// Get available draft pick options. Seasons come from the picks the
// market actually prices (FantasyCalc lists every tradeable future class,
// e.g. 2027-2029 once the 2026 rookie draft is done); without values,
// assume the rookie draft has happened by June and offer the next three.
export function getDraftPickOptions(
  pickValues?: Record<string, number>,
  now: Date = new Date()
): {
  seasons: string[];
  rounds: { value: number; label: string }[];
} {
  const priced = new Set<string>();
  for (const key of Object.keys(pickValues || {})) {
    const match = /^(\d{4}) (1st|2nd|3rd|4th)$/.exec(key);
    if (match) priced.add(match[1]);
  }

  let seasons = Array.from(priced).sort();
  if (seasons.length === 0) {
    const firstYear = now.getFullYear() + (now.getMonth() >= 5 ? 1 : 0);
    seasons = [0, 1, 2].map(offset => (firstYear + offset).toString());
  }

  return {
    seasons,
    rounds: [
      { value: 1, label: '1st' },
      { value: 2, label: '2nd' },
      { value: 3, label: '3rd' },
      { value: 4, label: '4th' },
    ],
  };
}

// Calculate trade value and verdict
export function calculateTradeValue(
  side1: TradeSide,
  side2: TradeSide,
  labels: [string, string] = ['Team A', 'Team B']
): TradeCalculation {
  const total1 = side1.totalValue;
  const total2 = side2.totalValue;
  const maxValue = Math.max(total1, total2);
  const valueDiff = Math.abs(total1 - total2);
  const percentDiff = maxValue > 0 ? (valueDiff / maxValue) * 100 : 0;

  let verdict: 'fair' | 'side1_wins' | 'side2_wins';
  let verdictText: string;

  if (isFairTrade(total1, total2)) {
    verdict = 'fair';
    verdictText = 'Fair Trade';
  } else if (total1 > total2) {
    verdict = 'side1_wins';
    verdictText = `${labels[0]} wins by ~${Math.round(percentDiff)}%`;
  } else {
    verdict = 'side2_wins';
    verdictText = `${labels[1]} wins by ~${Math.round(percentDiff)}%`;
  }

  return {
    side1,
    side2,
    percentDiff,
    verdict,
    verdictText,
    valueDiff,
  };
}

// Fetch DynastyProcess values (aggregated from multiple sources)
// numQbs 2 reads the superflex column (value_2qb) instead of value_1qb
export async function fetchDynastyProcessValues(numQbs: 1 | 2 = 1): Promise<Map<string, number>> {
  try {
    const response = await fetch(
      'https://raw.githubusercontent.com/dynastyprocess/data/master/files/values.csv',
      {
        next: { revalidate: 3600 }, // Cache for 1 hour
      }
    );

    if (!response.ok) {
      throw new Error('Failed to fetch DynastyProcess values');
    }

    const csvText = await response.text();
    const lines = csvText.split('\n');

    // Parse CSV - format: "player","pos","team","age","draft_year","ecr_1qb","ecr_2qb","ecr_pos","value_1qb","value_2qb","scrape_date","fp_id"
    const valueMap = new Map<string, number>();

    for (let i = 1; i < lines.length; i++) {
      const line = lines[i];
      if (!line.trim()) continue;

      // Parse CSV with quoted fields
      const fields = parseCSVLine(line);
      if (fields.length >= 10) {
        const playerName = fields[0];
        const value = parseInt(fields[numQbs === 2 ? 9 : 8]) || 0; // value_2qb / value_1qb

        if (playerName && value > 0) {
          // Store by normalized player name for matching
          valueMap.set(normalizePlayerName(playerName), value);
        }
      }
    }

    return valueMap;
  } catch (error) {
    console.error('Error fetching DynastyProcess values:', error);
    return new Map();
  }
}

// Calculate team power rankings
export function calculatePowerRankings(
  rosters: { roster_id: number; owner_id: string; players: string[] | null }[],
  users: { user_id: string; display_name: string; username: string; metadata?: { team_name?: string } }[],
  playerValues: Map<string, number> | null | undefined,
  playerNames: Map<string, string>,
  matchByName: boolean = false,
  // Value added on top of the roster, e.g. owned future picks
  extraValueByRoster?: Map<number, number>,
  // Scales each player's value, e.g. for the league's scoring
  multiplierFor?: (playerId: string) => number
): TeamPowerRanking[] {
  const rankings: TeamPowerRanking[] = [];
  const safePlayerValues = playerValues || new Map<string, number>();

  for (const roster of rosters) {
    const user = users.find(u => u.user_id === roster.owner_id);
    const teamName = getTeamName(user as Parameters<typeof getTeamName>[0], roster.roster_id);

    let totalValue = extraValueByRoster?.get(roster.roster_id) ?? 0;
    const playerValueList: { id: string; name: string; value: number }[] = [];

    for (const playerId of roster.players || []) {
      const fullName = playerNames.get(playerId) || '';

      let value = 0;
      if (matchByName && fullName) {
        // Match by normalized player name
        value = safePlayerValues.get(normalizePlayerName(fullName)) || 0;
      } else {
        // Match by Sleeper ID
        value = safePlayerValues.get(playerId) || 0;
      }
      if (multiplierFor && value > 0) value = Math.round(value * multiplierFor(playerId));

      totalValue += value;
      if (value > 0) {
        playerValueList.push({
          id: playerId,
          name: fullName || playerId,
          value,
        });
      }
    }

    // Sort by value and get top 3
    playerValueList.sort((a, b) => b.value - a.value);
    const topPlayers = playerValueList.slice(0, 3).map(p => ({
      name: p.name,
      value: p.value,
    }));

    rankings.push({
      rank: 0,
      rosterId: roster.roster_id,
      teamName,
      totalValue,
      topPlayers,
    });
  }

  // Sort by total value and assign rankings
  rankings.sort((a, b) => b.totalValue - a.totalValue);
  rankings.forEach((r, idx) => {
    r.rank = idx + 1;
  });

  return rankings;
}

// Value of the future picks each team holds: its own picks plus traded
// ones, each priced as a generic pick of its round
export function ownedPickValueByRoster(
  rosterIds: number[],
  tradedPicks: TradedPickRecord[],
  pickValues: Record<string, number>,
  rounds: number
): Map<number, number> {
  const seasons = getDraftPickOptions(pickValues).seasons;
  const totals = new Map<number, number>(rosterIds.map(id => [id, 0]));
  for (const pick of buildOwnedPicks(rosterIds, tradedPicks, seasons, rounds)) {
    const value = pickValues[getPickKey({ season: pick.season, round: pick.round, key: '' })] || 0;
    totals.set(pick.ownerRosterId, (totals.get(pick.ownerRosterId) ?? 0) + value);
  }
  return totals;
}
