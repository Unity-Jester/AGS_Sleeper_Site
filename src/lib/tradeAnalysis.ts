import {
  SleeperTransaction,
  SleeperRoster,
  SleeperUser,
  SleeperPlayersMap,
  TradeAnalysis,
  TradeGrade,
  TeamReportCard,
  PositionBreakdown,
  TradePartner,
  TradeAssetValue,
  TradePlayer,
  AnalyzedPick,
} from './types';
import { DraftedPlayer } from './sleeper';
import { getTeamName, pickRoundLabel } from './utils';
import {
  HistoricalValueData,
  getHistoricalPlayerValue,
  getCurrentPlayerValue,
  getCurrentPickValue,
  getNearestHistoricalPlayerValue,
} from './historicalValues';
import { historicalPickPrice } from './historicalPickSlots';
import { DYNASTY_STRENGTH, TradeScoring, scoringMultiplier } from './leagueScoring';

// What the league's scoring does to a player's dynasty value: at the time
// of the trade and today. 1 without scoring data.
function scoringFactors(
  scoring: TradeScoring | null,
  playerId: string,
  position: string | null | undefined
): { atTrade: number; current: number } {
  if (!scoring) return { atTrade: 1, current: 1 };
  return {
    atTrade: scoringMultiplier(scoring.atTrade, playerId, position, DYNASTY_STRENGTH),
    current: scoringMultiplier(scoring.current, playerId, position, DYNASTY_STRENGTH),
  };
}

// Age depreciation factors by position (fallback estimation)
const AGE_FACTORS: Record<string, { peakAge: number; decayRate: number }> = {
  QB: { peakAge: 28, decayRate: 0.05 },
  RB: { peakAge: 25, decayRate: 0.15 },
  WR: { peakAge: 27, decayRate: 0.08 },
  TE: { peakAge: 28, decayRate: 0.07 },
  K: { peakAge: 30, decayRate: 0.03 },
  DEF: { peakAge: 30, decayRate: 0.03 },
  Unknown: { peakAge: 27, decayRate: 0.10 },
};

// Calculate raw score based on average trade performance (grade assigned later via curve)
export function calculateRawScore(avgNetValue: number, totalTrades: number): number {
  if (totalTrades === 0) {
    return 50; // Neutral score for no trades
  }

  // Score based on average net value per trade
  // Each 100 value difference moves the score by ~3 points
  let score = 50 + avgNetValue / 33;
  return Math.max(0, Math.min(100, score));
}

// Assign grade based on percentile rank (curve grading)
function getGradeFromPercentile(percentile: number): TradeGrade {
  // Percentile is 0-100, where 100 = best trader
  if (percentile >= 95) return 'A+';
  if (percentile >= 85) return 'A';
  if (percentile >= 75) return 'A-';
  if (percentile >= 65) return 'B+';
  if (percentile >= 55) return 'B';
  if (percentile >= 45) return 'B-';
  if (percentile >= 35) return 'C+';
  if (percentile >= 25) return 'C';
  if (percentile >= 15) return 'C-';
  if (percentile >= 5) return 'D';
  return 'F';
}

// Apply curve grading to all report cards
function applyGradeCurve(reportCards: TeamReportCard[]): void {
  // Only curve teams that have made trades
  const tradingTeams = reportCards.filter(rc => rc.totalTrades > 0);
  const nonTradingTeams = reportCards.filter(rc => rc.totalTrades === 0);

  if (tradingTeams.length === 0) {
    // No trades, everyone gets C
    for (const rc of reportCards) {
      rc.grade = 'C';
      rc.gradeScore = 50;
    }
    return;
  }

  // Rank by total net value gained - the number the cards display.
  // (gradeScore clamps average net value into 0-100, which pins heavy
  // winners/losers to the ends and makes their relative order arbitrary.)
  tradingTeams.sort((a, b) => b.totalValueGained - a.totalValueGained);

  // Assign grades based on percentile rank
  for (let i = 0; i < tradingTeams.length; i++) {
    const rc = tradingTeams[i];
    // Percentile: 100 = best, 0 = worst
    // For rank i out of n, percentile = ((n - 1 - i) / (n - 1)) * 100
    // This gives the top team 100%, bottom team 0%
    const percentile = tradingTeams.length > 1
      ? ((tradingTeams.length - 1 - i) / (tradingTeams.length - 1)) * 100
      : 50; // Only one trading team gets middle grade

    rc.grade = getGradeFromPercentile(percentile);
  }

  // Non-trading teams get C (neutral)
  for (const rc of nonTradingTeams) {
    rc.grade = 'C';
    rc.gradeScore = 50;
  }
}

// Fallback: Estimate historical value when no data available
function estimateHistoricalValue(
  currentValue: number,
  position: string,
  ageAtTrade: number | null,
  tradeDate: number
): number {
  const now = Date.now();
  const yearsSinceTrade = (now - tradeDate) / (365.25 * 24 * 60 * 60 * 1000);

  const posFactors = AGE_FACTORS[position] || AGE_FACTORS.Unknown;

  // Players the sheet never tracked and the market barely values today
  // (backups, practice-squad QBs) were worth about that then too. A fixed
  // positional baseline here once valued Tanner McKee like Jaylen Waddle.
  // Retired stars don't land here: the sheet tracked them while they played.
  if (currentValue < 100) {
    return Math.round(currentValue);
  }

  if (ageAtTrade === null) {
    return Math.round(currentValue * (1 + yearsSinceTrade * 0.03));
  }

  const currentAge = ageAtTrade + yearsSinceTrade;
  const ageAtTradeFromPeak = ageAtTrade - posFactors.peakAge;
  const currentAgeFromPeak = currentAge - posFactors.peakAge;

  let ageAdjustment = 1;
  if (currentAgeFromPeak > ageAtTradeFromPeak) {
    const agingLoss = (currentAgeFromPeak - Math.max(0, ageAtTradeFromPeak)) * posFactors.decayRate;
    ageAdjustment = 1 + agingLoss;
  } else if (ageAtTradeFromPeak < 0 && currentAgeFromPeak >= 0) {
    ageAdjustment = 0.8;
  }

  const marketAdjustment = 1 + (yearsSinceTrade * 0.02);
  return Math.round(currentValue * ageAdjustment / marketAdjustment);
}

function createAssetValue(historical: number, current: number): TradeAssetValue {
  return {
    historical: Math.round(historical),
    current: Math.round(current),
    average: Math.round((historical + current) / 2),
  };
}

// Build pick ownership chain to track what happened to picks after trades
export interface PickOwnershipInfo {
  finalOwnerId: number;
  wasUsedInDraft: boolean;
  draftedPlayer: DraftedPlayer | null;
  tradedAgainBeforeDraft: boolean;
}

function buildPickOwnershipMap(
  allTrades: SleeperTransaction[],
  draftMap: Map<string, DraftedPlayer> | null
): Map<string, PickOwnershipInfo> {
  const pickOwnership = new Map<string, PickOwnershipInfo>();
  const sortedTrades = [...allTrades].sort((a, b) => a.created - b.created);
  const currentPickOwners = new Map<string, number>();

  for (const trade of sortedTrades) {
    for (const pick of trade.draft_picks || []) {
      const pickKey = `${pick.season}_${pick.round}_${pick.roster_id}`;
      const tradeKey = `${pickKey}_${trade.transaction_id}`;

      currentPickOwners.set(pickKey, pick.owner_id);

      const draftKey = `${pick.season}_${pick.round}_${pick.roster_id}`;
      const draftedPlayer = draftMap?.get(draftKey) || null;

      pickOwnership.set(tradeKey, {
        finalOwnerId: pick.owner_id,
        wasUsedInDraft: draftedPlayer !== null,
        draftedPlayer,
        tradedAgainBeforeDraft: false,
      });
    }
  }

  for (const trade of sortedTrades) {
    for (const pick of trade.draft_picks || []) {
      const pickKey = `${pick.season}_${pick.round}_${pick.roster_id}`;
      const tradeKey = `${pickKey}_${trade.transaction_id}`;
      const info = pickOwnership.get(tradeKey);

      if (info) {
        const finalOwner = currentPickOwners.get(pickKey);
        if (finalOwner !== undefined && finalOwner !== pick.owner_id) {
          info.tradedAgainBeforeDraft = true;
        }
      }
    }
  }

  return pickOwnership;
}

// Get player's age at time of trade
function getAgeAtTrade(player: { age: number | null } | undefined, tradeDate: number): number | null {
  if (!player?.age) return null;
  const now = Date.now();
  const yearsSinceTrade = (now - tradeDate) / (365.25 * 24 * 60 * 60 * 1000);
  return player.age - yearsSinceTrade;
}

// Get pick value with historical data support.
//
// At trade time a pick is worth its market price then. Today, once its
// draft has happened, it's worth whoever it became - no matter which team
// made the selection. (Picks flipped before the draft used to be valued at
// 0 today, since no market prices an already-drafted class.)
function getPickValue(
  pick: { season: string; round: number; roster_id: number },
  rosterId: number,
  tradeDate: number,
  pickValues: Record<string, number>,
  playerValues: Record<string, number>,
  draftMap: Map<string, DraftedPlayer> | null,
  historicalData: HistoricalValueData | null,
  playerMapping: Map<string, string> | null,
  fcScale: number = 1,
  // League scoring multiplier for the player a pick became; the pick
  // itself, before its draft, stays at market value
  currentScoring: (playerId: string) => number = () => 1,
  players: SleeperPlayersMap = {}
): { value: TradeAssetValue; becamePlayer: DraftedPlayer | null; wasUsedByTeam: boolean } {
  // FantasyCalc fallbacks are rescaled onto the sheet's value scale
  // whenever sheet data is in play, or mixed-source sums skew the trade
  const scale = historicalData ? fcScale : 1;

  // Generic FantasyCalc pick value (future classes only)
  const genericPickKey = `${pick.season} ${pickRoundLabel(pick.round)}`;
  const fallbackPickValue = (pickValues[genericPickKey] || 0) * scale;

  const draftedPlayer = draftMap?.get(`${pick.season}_${pick.round}_${pick.roster_id}`) ?? null;

  const historicalPickValue = historicalData
    ? historicalPickPrice(pick, draftedPlayer, tradeDate, historicalData, players, playerMapping)
    : null;
  const finalHistorical = historicalPickValue ?? fallbackPickValue;

  if (draftedPlayer) {
    const sheetCurrent = historicalData && playerMapping
      ? getCurrentPlayerValue(draftedPlayer.playerId, historicalData, playerMapping)
      : null;
    const finalCurrent =
      (sheetCurrent ?? (playerValues[draftedPlayer.playerId] ?? 0) * scale) *
      currentScoring(draftedPlayer.playerId);
    return {
      value: createAssetValue(finalHistorical, finalCurrent),
      becamePlayer: draftedPlayer,
      wasUsedByTeam: draftedPlayer.rosterId === rosterId,
    };
  }

  // Not drafted yet: today's pick price
  const currentPickValue = historicalData
    ? getCurrentPickValue(pick.season, pick.round, historicalData)
    : null;
  return {
    value: createAssetValue(finalHistorical, currentPickValue ?? fallbackPickValue),
    becamePlayer: null,
    wasUsedByTeam: false,
  };
}

// Analyze a single trade for a specific roster
export function analyzeTrade(
  trade: SleeperTransaction,
  rosterId: number,
  players: SleeperPlayersMap,
  playerValues: Record<string, number>,
  pickValues: Record<string, number>,
  pickOwnershipMap: Map<string, PickOwnershipInfo>,
  draftMap: Map<string, DraftedPlayer> | null = null,
  historicalData: HistoricalValueData | null = null,
  playerMapping: Map<string, string> | null = null,
  fcScale: number = 1,
  // Adjusts player values for the league's scoring; null leaves them at market
  scoring: TradeScoring | null = null
): TradeAnalysis | null {
  const fallbackScale = historicalData ? fcScale : 1;
  const currentScoring = (playerId: string) =>
    scoringFactors(scoring, playerId, players[playerId]?.position).current;
  if (!trade.roster_ids.includes(rosterId)) {
    return null;
  }

  const partnerIds = trade.roster_ids.filter(id => id !== rosterId);
  const partnerId = partnerIds[0];
  if (partnerId === undefined) {
    return null;
  }

  const receivedPlayers: TradePlayer[] = [];
  const receivedPicks: AnalyzedPick[] = [];
  let receivedHistorical = 0;
  let receivedCurrent = 0;

  // Players received
  if (trade.adds) {
    for (const [playerId, addRosterId] of Object.entries(trade.adds)) {
      if (addRosterId === rosterId) {
        const player = players[playerId];
        const position = player?.position || 'Unknown';
        const ageAtTrade = getAgeAtTrade(player, trade.created);

        // Try to get historical value from data source
        let historicalValue: number | null = null;
        let currentValue: number | null = null;

        if (historicalData && playerMapping) {
          historicalValue = getHistoricalPlayerValue(playerId, trade.created, historicalData, playerMapping)
            ?? getNearestHistoricalPlayerValue(playerId, trade.created, historicalData, playerMapping);
          currentValue = getCurrentPlayerValue(playerId, historicalData, playerMapping);
        }

        // Fall back to estimation/current values if no historical data
        const fallbackCurrent = (playerValues[playerId] || 0) * fallbackScale;
        const marketCurrent = currentValue ?? fallbackCurrent;
        const marketHistorical = historicalValue ?? estimateHistoricalValue(
          marketCurrent,
          position,
          ageAtTrade,
          trade.created
        );
        const factors = scoringFactors(scoring, playerId, player?.position);
        const finalCurrent = marketCurrent * factors.current;
        const finalHistorical = marketHistorical * factors.atTrade;

        const value = createAssetValue(finalHistorical, finalCurrent);

        receivedPlayers.push({
          id: playerId,
          name: player?.full_name || playerId,
          position,
          value,
          ageAtTrade: ageAtTrade !== null ? Math.round(ageAtTrade * 10) / 10 : undefined,
        });

        receivedHistorical += finalHistorical;
        receivedCurrent += finalCurrent;
      }
    }
  }

  // Picks received
  for (const pick of trade.draft_picks || []) {
    if (pick.owner_id === rosterId && pick.previous_owner_id !== rosterId) {
      const { value, becamePlayer, wasUsedByTeam } = getPickValue(
        pick,
        rosterId,
        trade.created,
        pickValues,
        playerValues,
        draftMap,
        historicalData,
        playerMapping,
        fcScale,
        currentScoring,
        players
      );

      receivedPicks.push({
        season: pick.season,
        round: pick.round,
        value,
        becamePlayer: becamePlayer?.playerName,
        becamePlayerId: becamePlayer?.playerId,
        wasUsedByTeam,
      });

      receivedHistorical += value.historical;
      receivedCurrent += value.current;
    }
  }

  const givenPlayers: TradePlayer[] = [];
  const givenPicks: AnalyzedPick[] = [];
  let givenHistorical = 0;
  let givenCurrent = 0;

  // Players given: drops records which roster a player left. Fall back to
  // "destination is a partner" when drops is missing (only valid 2-team).
  const wasGivenByRoster = (playerId: string, addRosterId: number): boolean => {
    if (trade.drops) {
      return trade.drops[playerId] === rosterId && addRosterId !== rosterId;
    }
    return addRosterId === partnerId;
  };

  if (trade.adds) {
    for (const [playerId, addRosterId] of Object.entries(trade.adds)) {
      if (wasGivenByRoster(playerId, addRosterId)) {
        const player = players[playerId];
        const position = player?.position || 'Unknown';
        const ageAtTrade = getAgeAtTrade(player, trade.created);

        let historicalValue: number | null = null;
        let currentValue: number | null = null;

        if (historicalData && playerMapping) {
          historicalValue = getHistoricalPlayerValue(playerId, trade.created, historicalData, playerMapping)
            ?? getNearestHistoricalPlayerValue(playerId, trade.created, historicalData, playerMapping);
          currentValue = getCurrentPlayerValue(playerId, historicalData, playerMapping);
        }

        const fallbackCurrent = (playerValues[playerId] || 0) * fallbackScale;
        const marketCurrent = currentValue ?? fallbackCurrent;
        const marketHistorical = historicalValue ?? estimateHistoricalValue(
          marketCurrent,
          position,
          ageAtTrade,
          trade.created
        );
        const factors = scoringFactors(scoring, playerId, player?.position);
        const finalCurrent = marketCurrent * factors.current;
        const finalHistorical = marketHistorical * factors.atTrade;

        const value = createAssetValue(finalHistorical, finalCurrent);

        givenPlayers.push({
          id: playerId,
          name: player?.full_name || playerId,
          position,
          value,
          ageAtTrade: ageAtTrade !== null ? Math.round(ageAtTrade * 10) / 10 : undefined,
        });

        givenHistorical += finalHistorical;
        givenCurrent += finalCurrent;
      }
    }
  }

  // Picks given
  for (const pick of trade.draft_picks || []) {
    if (pick.previous_owner_id === rosterId && pick.owner_id !== rosterId) {
      const { value, becamePlayer, wasUsedByTeam } = getPickValue(
        pick,
        pick.owner_id,
        trade.created,
        pickValues,
        playerValues,
        draftMap,
        historicalData,
        playerMapping,
        fcScale,
        currentScoring,
        players
      );

      givenPicks.push({
        season: pick.season,
        round: pick.round,
        value,
        becamePlayer: becamePlayer?.playerName,
        becamePlayerId: becamePlayer?.playerId,
        wasUsedByTeam,
      });

      givenHistorical += value.historical;
      givenCurrent += value.current;
    }
  }

  const receivedTotal = createAssetValue(receivedHistorical, receivedCurrent);
  const givenTotal = createAssetValue(givenHistorical, givenCurrent);
  const netValue = createAssetValue(
    receivedHistorical - givenHistorical,
    receivedCurrent - givenCurrent
  );

  const maxValue = Math.max(receivedTotal.average, givenTotal.average);
  const percentDiff = maxValue > 0 ? Math.abs(netValue.average) / maxValue * 100 : 0;

  let result: 'win' | 'loss' | 'push';
  if (percentDiff <= 5) {
    result = 'push';
  } else if (netValue.average > 0) {
    result = 'win';
  } else {
    result = 'loss';
  }

  return {
    tradeId: trade.transaction_id,
    date: trade.created,
    partnerId,
    partnerIds,
    received: {
      players: receivedPlayers,
      picks: receivedPicks,
      totalValue: receivedTotal,
    },
    given: {
      players: givenPlayers,
      picks: givenPicks,
      totalValue: givenTotal,
    },
    netValue,
    result,
  };
}

// Calculate position breakdown from trades
function calculatePositionBreakdown(trades: TradeAnalysis[]): PositionBreakdown[] {
  const positionMap = new Map<string, { received: number; given: number }>();

  for (const trade of trades) {
    for (const player of trade.received.players) {
      const pos = player.position || 'Unknown';
      const current = positionMap.get(pos) || { received: 0, given: 0 };
      current.received += player.value.average;
      positionMap.set(pos, current);
    }

    for (const player of trade.given.players) {
      const pos = player.position || 'Unknown';
      const current = positionMap.get(pos) || { received: 0, given: 0 };
      current.given += player.value.average;
      positionMap.set(pos, current);
    }

    if (trade.received.picks.length > 0 || trade.given.picks.length > 0) {
      const current = positionMap.get('PICK') || { received: 0, given: 0 };
      for (const pick of trade.received.picks) {
        current.received += pick.value.average;
      }
      for (const pick of trade.given.picks) {
        current.given += pick.value.average;
      }
      positionMap.set('PICK', current);
    }
  }

  const breakdown: PositionBreakdown[] = [];
  positionMap.forEach((value, position) => {
    breakdown.push({
      position,
      received: Math.round(value.received),
      given: Math.round(value.given),
      net: Math.round(value.received - value.given),
    });
  });

  breakdown.sort((a, b) => (b.received + b.given) - (a.received + a.given));
  return breakdown;
}

// Calculate trade partners
function calculateTradePartners(
  trades: TradeAnalysis[],
  rosters: SleeperRoster[],
  users: SleeperUser[]
): TradePartner[] {
  const partnerMap = new Map<number, { count: number; netValue: number }>();

  for (const trade of trades) {
    // Split net value evenly across partners so multi-team trades don't
    // attribute the full swing to a single partner.
    const partners = trade.partnerIds.length > 0 ? trade.partnerIds : [trade.partnerId];
    for (const pid of partners) {
      const current = partnerMap.get(pid) || { count: 0, netValue: 0 };
      current.count++;
      current.netValue += trade.netValue.average / partners.length;
      partnerMap.set(pid, current);
    }
  }

  const partners: TradePartner[] = [];
  partnerMap.forEach((value, partnerId) => {
    const roster = rosters.find(r => r.roster_id === partnerId);
    const user = roster ? users.find(u => u.user_id === roster.owner_id) : null;
    const teamName = getTeamName(user, partnerId);

    partners.push({
      rosterId: partnerId,
      teamName,
      tradeCount: value.count,
      netValue: Math.round(value.netValue),
    });
  });

  partners.sort((a, b) => b.netValue - a.netValue);
  return partners;
}

// Generate report card for a single team
export function generateTeamReportCard(
  rosterId: number,
  allTrades: SleeperTransaction[],
  rosters: SleeperRoster[],
  users: SleeperUser[],
  players: SleeperPlayersMap,
  playerValues: Record<string, number>,
  pickValues: Record<string, number>,
  draftMap: Map<string, DraftedPlayer> | null = null,
  historicalData: HistoricalValueData | null = null,
  playerMapping: Map<string, string> | null = null,
  prebuiltPickOwnershipMap: Map<string, PickOwnershipInfo> | null = null,
  fcScale: number = 1,
  scoringFor: ((trade: SleeperTransaction) => TradeScoring | null) | null = null
): TeamReportCard {
  const roster = rosters.find(r => r.roster_id === rosterId);
  const user = roster ? users.find(u => u.user_id === roster.owner_id) : null;
  const teamName = getTeamName(user, rosterId);

  const pickOwnershipMap = prebuiltPickOwnershipMap ?? buildPickOwnershipMap(allTrades, draftMap);

  const trades: TradeAnalysis[] = [];
  for (const trade of allTrades) {
    const analysis = analyzeTrade(
      trade,
      rosterId,
      players,
      playerValues,
      pickValues,
      pickOwnershipMap,
      draftMap,
      historicalData,
      playerMapping,
      fcScale,
      scoringFor?.(trade) ?? null
    );
    if (analysis) {
      trades.push(analysis);
    }
  }

  trades.sort((a, b) => b.date - a.date);

  const wins = trades.filter(t => t.result === 'win').length;
  const losses = trades.filter(t => t.result === 'loss').length;
  const pushes = trades.filter(t => t.result === 'push').length;
  const totalValueGained = trades.reduce((sum, t) => sum + t.netValue.average, 0);

  const sortedByValue = [...trades].sort((a, b) => b.netValue.average - a.netValue.average);
  const bestTrade = sortedByValue.length > 0 ? sortedByValue[0] : null;
  const worstTrade = sortedByValue.length > 0 ? sortedByValue[sortedByValue.length - 1] : null;

  const avgNetValue = trades.length > 0 ? totalValueGained / trades.length : 0;
  const rawScore = calculateRawScore(avgNetValue, trades.length);

  const positionBreakdown = calculatePositionBreakdown(trades);
  const tradePartners = calculateTradePartners(trades, rosters, users);

  return {
    rosterId,
    ownerId: roster?.owner_id || '',
    teamName,
    avatar: user?.avatar || null,
    grade: 'C' as TradeGrade, // Placeholder, will be set by curve
    gradeScore: Math.round(rawScore),
    totalTrades: trades.length,
    wins,
    losses,
    pushes,
    totalValueGained: Math.round(totalValueGained),
    bestTrade,
    worstTrade,
    tradePartners,
    positionBreakdown,
    trades,
  };
}

// A trade where some team received only FAAB. FAAB has no market value
// to set against players and picks, so these can't be graded fairly:
// selling a 2nd for $380 would read as giving the pick away.
export function isFaabOnlyTrade(trade: SleeperTransaction): boolean {
  return trade.roster_ids.some(rosterId => {
    const gotPlayers = Object.values(trade.adds || {}).some(r => r === rosterId);
    const gotPicks = (trade.draft_picks || []).some(
      p => p.owner_id === rosterId && p.previous_owner_id !== rosterId
    );
    const gotFaab = (trade.waiver_budget || []).some(b => b.receiver === rosterId && b.amount > 0);
    return gotFaab && !gotPlayers && !gotPicks;
  });
}

// Generate report cards for all teams
export function generateAllReportCards(
  allTrades: SleeperTransaction[],
  rosters: SleeperRoster[],
  users: SleeperUser[],
  players: SleeperPlayersMap,
  playerValues: Record<string, number>,
  pickValues: Record<string, number>,
  draftMap: Map<string, DraftedPlayer> | null = null,
  historicalData: HistoricalValueData | null = null,
  playerMapping: Map<string, string> | null = null,
  fcScale: number = 1,
  // Who managed each roster when each trade was made (tradeId -> rosterId
  // -> owner). A card only grades its current manager's trades.
  ownerAtTrade: Map<string, Map<number, string>> | null = null,
  // League scoring multipliers for each trade: as of the trade, and today.
  // Without it every value is the market's.
  scoringFor: ((trade: SleeperTransaction) => TradeScoring | null) | null = null
): TeamReportCard[] {
  const reportCards: TeamReportCard[] = [];
  const gradable = allTrades.filter(t => !isFaabOnlyTrade(t));

  // Built once here; rebuilding per roster is O(teams x trades) of wasted work
  const pickOwnershipMap = buildPickOwnershipMap(gradable, draftMap);

  for (const roster of rosters) {
    const rosterTrades = ownerAtTrade
      ? gradable.filter(t => {
          const owner = ownerAtTrade.get(t.transaction_id)?.get(roster.roster_id);
          return owner === undefined || owner === roster.owner_id;
        })
      : gradable;
    const reportCard = generateTeamReportCard(
      roster.roster_id,
      rosterTrades,
      rosters,
      users,
      players,
      playerValues,
      pickValues,
      draftMap,
      historicalData,
      playerMapping,
      pickOwnershipMap,
      fcScale,
      scoringFor
    );
    reportCards.push(reportCard);
  }

  // Apply curve grading based on relative performance
  applyGradeCurve(reportCards);

  // Sort by the displayed metric so rank order matches the numbers shown
  reportCards.sort((a, b) => b.totalValueGained - a.totalValueGained);
  return reportCards;
}
