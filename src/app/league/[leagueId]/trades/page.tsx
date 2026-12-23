import {
  getLeague,
  getLeagueUsers,
  getLeagueRosters,
  getAllHistoricalTrades,
  getAllHistoricalDrafts,
  getLeagueHistory,
  getTradedPicks,
  getUpcomingDraftOrder,
  buildClientPlayersMap,
} from '@/lib/sleeper';
import { getAllPlayers } from '@/lib/players';
import { getLeagueScoringMultipliers, getTradeScoring } from '@/lib/playerStats';
import { DYNASTY_STRENGTH, scoringDifferences, scoringMultiplier, standardScoring } from '@/lib/leagueScoring';
import { fetchFantasyCalcValues, getDraftPickOptions } from '@/lib/rankings';
import { buildOwnedPicks, deriveTierRatios } from '@/lib/tradeCalculator';
import { pickInRound, rookieClassValues } from '@/lib/pickSlots';
import { generateAllReportCards } from '@/lib/tradeAnalysis';
import { fetchHistoricalValues, buildPlayerNameMapping } from '@/lib/historicalValues';
import { estimateScaleFactor } from '@/lib/vault';
import { FantasyCalcSettings, SleeperTransaction } from '@/lib/types';
import { buildTradeValueMap } from '@/lib/transactionValues';
import TradeAnalyzer from '@/components/TradeAnalyzer';
import ErrorState from '@/components/ErrorState';
import TradeHistory from '@/components/TradeHistory';
import TradeReportCards from '@/components/TradeReportCard';

// Rendered on demand: build-time prerendering of this page broke Vercel
// deploys. Underlying Sleeper/FantasyCalc fetches are cached via
// next.revalidate, so per-request cost is recomputation, not network.
export const dynamic = 'force-dynamic';

// Derive fantasy calc settings from Sleeper league data
function deriveLeagueSettings(
  rosterPositions: string[],
  scoringSettings: Record<string, number>,
  totalRosters: number
): FantasyCalcSettings {
  // Count QB positions (QB + SUPER_FLEX)
  const qbCount = rosterPositions.filter(
    pos => pos === 'QB' || pos === 'SUPER_FLEX'
  ).length;
  const numQbs: 1 | 2 = qbCount >= 2 ? 2 : 1;

  // Get PPR setting (0, 0.5, or 1)
  const recValue = scoringSettings?.rec ?? 1;
  const ppr: 0 | 0.5 | 1 = recValue === 0 ? 0 : recValue === 0.5 ? 0.5 : 1;

  return {
    numQbs,
    ppr,
    numTeams: totalRosters || 12,
  };
}

interface LeaguePageProps {
  params: { leagueId: string };
}

export default async function TradesPage({ params }: LeaguePageProps) {
  const { leagueId } = params;

  try {
    // Fetch all data in parallel
    const [league, users, rosters, players, allSeasonTrades, draftMap, historicalData, tradedPicks, leagueChain] = await Promise.all([
      getLeague(leagueId),
      getLeagueUsers(leagueId),
      getLeagueRosters(leagueId),
      getAllPlayers(),
      getAllHistoricalTrades(leagueId),
      getAllHistoricalDrafts(leagueId),
      fetchHistoricalValues(),
      getTradedPicks(leagueId).catch(() => []),
      getLeagueHistory(leagueId).catch(() => []),
    ]);

    // Derive league settings for FantasyCalc API
    const settings = deriveLeagueSettings(
      league.roster_positions || [],
      league.scoring_settings || {},
      league.total_rosters
    );

    // Fetch player and pick values (for fallback), and how this league's
    // scoring shifts them
    const [{ playerValues, pickValues, redraftValues }, scoringMultipliers] = await Promise.all([
      fetchFantasyCalcValues(settings),
      getLeagueScoringMultipliers(league, players, settings.ppr),
    ]);

    // Convert Maps to serializable objects for client component
    const playerValuesObj = Object.fromEntries(playerValues);
    const pickValuesObj = Object.fromEntries(pickValues);

    // Build player name mapping (Sleeper ID -> historical column name)
    const playerMapping = buildPlayerNameMapping(players, historicalData.playerColumns);

    // Collect all trades across all seasons for report cards
    const allTrades: SleeperTransaction[] = allSeasonTrades.flatMap(s => s.trades);

    // Generate report cards for all teams (with historical data for accurate values)
    // Calibrate FantasyCalc fallbacks onto the sheet's value scale so
    // untracked players don't undervalue their side of a trade
    const fcScale = estimateScaleFactor(
      historicalData.values.get(historicalData.dates[0]),
      playerValues,
      playerMapping
    );

    // Each trade's managers, from that season's rosters: report cards only
    // grade trades the current manager made
    const ownerAtTrade = new Map<string, Map<number, string>>();
    for (const season of allSeasonTrades) {
      const owners = new Map(season.rosters.map(r => [r.roster_id, r.owner_id]));
      for (const trade of season.trades) ownerAtTrade.set(trade.transaction_id, owners);
    }

    // Grade trades in this league's scoring: each trade's value at the
    // time by that season's rules and the stats known then, its value
    // today by the current ones
    const leagueById = new Map(leagueChain.map(l => [l.league_id, l]));
    const scoringFor = await getTradeScoring(
      allSeasonTrades.map(s => ({ league: leagueById.get(s.leagueId) ?? league, trades: s.trades })),
      players,
      scoringMultipliers
    );

    const reportCards = generateAllReportCards(
      allTrades,
      rosters,
      users,
      players,
      playerValuesObj,
      pickValuesObj,
      draftMap,
      historicalData,
      playerMapping,
      fcScale,
      ownerAtTrade,
      scoringFor
    );

    // Reuse the per-trade analyses already computed for the report cards
    // to annotate the trade history - no extra fetching or analysis.
    const tradeValues = buildTradeValueMap(reportCards);

    // Multi-team trades appear on several cards, so count unique ids; the
    // per-trade analyses stay on the server
    const totalTrades = new Set(reportCards.flatMap(c => c.trades.map(t => t.tradeId))).size;
    const clientReportCards = reportCards.map(({ trades: _trades, ...card }) => card);

    // Client components below receive a slimmed players map: full player
    // data is ~5MB and would be serialized into the page payload.
    const tradedPlayerIds = allTrades.flatMap(t => [
      ...Object.keys(t.adds || {}),
      ...Object.keys(t.drops || {}),
    ]);
    const rosteredPlayerIds = rosters.flatMap(r => r.players || []);
    // Who each traded pick became, only for picks that appear in trades
    const draftedPicks: Record<string, string> = {};
    for (const trade of allTrades) {
      for (const pick of trade.draft_picks || []) {
        const key = `${pick.season}_${pick.round}_${pick.roster_id}`;
        const drafted = draftMap.get(key);
        if (drafted) draftedPicks[key] = drafted.playerName;
      }
    }

    const clientPlayers = buildClientPlayersMap(players, [
      ...tradedPlayerIds,
      ...rosteredPlayerIds,
    ]);

    // Trade calculator inputs: who owns which future picks, how much an
    // early or late slot is worth relative to a mid one, and this-season
    // values for the players the calculator can show
    const pickSeasons = getDraftPickOptions(pickValuesObj).seasons;
    const nextOrder = await getUpcomingDraftOrder(leagueId, pickSeasons[0]).catch(() => null);
    const ownedPicks = buildOwnedPicks(
      rosters.map(r => r.roster_id),
      tradedPicks,
      pickSeasons,
      league.settings?.draft_rounds || 4
    ).map(pick => {
      const draftSlot = pick.season === pickSeasons[0] ? nextOrder?.slotByOwner[pick.originalRosterId] : undefined;
      return nextOrder && draftSlot
        ? { ...pick, slot: pickInRound(draftSlot, pick.round, nextOrder.draft, rosters.length) }
        : pick;
    });
    const rookieValues = { [pickSeasons[0]]: rookieClassValues(pickSeasons[0], players, playerValues) };
    const tierRatios = deriveTierRatios(historicalData.dates, historicalData.values);

    // The calculator prices players for this league's scoring: market
    // values scaled by each player's scoring multiplier. This-season
    // values take it in full, dynasty values in part.
    const calculatorValues: Record<string, number> = {};
    const clientRedraftValues: Record<string, number> = {};
    const valueMultipliers: Record<string, number> = {};
    for (const id of Object.keys(clientPlayers)) {
      const position = clientPlayers[id].position;
      const market = playerValues.get(id);
      if (market) {
        const multiplier = scoringMultiplier(scoringMultipliers, id, position, DYNASTY_STRENGTH);
        calculatorValues[id] = Math.round(market * multiplier);
        if (multiplier !== 1) valueMultipliers[id] = multiplier;
      }
      const redraft = redraftValues.get(id);
      if (redraft) {
        clientRedraftValues[id] = Math.round(redraft * scoringMultiplier(scoringMultipliers, id, position));
      }
    }
    const scoringChanges = scoringDifferences(league.scoring_settings || {}, standardScoring(settings.ppr));

    return (
      <div className="space-y-8">
        <div>
          <h1 className="text-3xl text-white">Trade Center</h1>
          <p className="text-gray-400 mt-1">{league.name} &middot; {league.season} Season</p>
          {historicalData.dates.length > 0 ? (
            <p className="text-xs text-gray-500 mt-1">
              Historical values updated {historicalData.dates[0]}
            </p>
          ) : (
            <p className="text-xs text-yellow-500/80 mt-1">
              Historical value data unavailable &mdash; grades fall back to estimates
            </p>
          )}
        </div>

        {/* Trade Analyzer */}
        <TradeAnalyzer
          players={clientPlayers}
          rosters={rosters}
          users={users}
          playerValues={calculatorValues}
          pickValues={pickValuesObj}
          redraftValues={clientRedraftValues}
          valueMultipliers={valueMultipliers}
          scoringChanges={scoringChanges}
          ownedPicks={ownedPicks}
          tierRatios={tierRatios}
          rookieValues={rookieValues}
        />

        {/* Trade Report Cards */}
        <TradeReportCards
          reportCards={clientReportCards}
          totalTrades={totalTrades}
          scoringAdjusted={scoringChanges.length > 0 && Object.keys(scoringMultipliers.players).length > 0}
        />

        {/* Trade History - All Seasons */}
        <TradeHistory
          seasonTrades={allSeasonTrades}
          players={clientPlayers}
          currentSeason={league.season}
          tradeValues={tradeValues}
          draftedPicks={draftedPicks}
        />
      </div>
    );
  } catch (error) {
    console.error('Error loading trades:', error);
    return <ErrorState title="Error Loading Trades" />;
  }
}
