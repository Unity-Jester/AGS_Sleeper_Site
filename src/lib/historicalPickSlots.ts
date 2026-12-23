// What a pick was worth when it was traded, at the slot it was known to hold.
// Server-only: the historical sheet's loader pulls in Node's zlib.

import { HistoricalValueData, findClosestDate, getNearestHistoricalPickValue } from './historicalValues';
import { rookieAtSlot, slotShape, slotTier } from './pickSlots';
import { SleeperPlayersMap } from './types';

const classColumnsCache = new WeakMap<HistoricalValueData, Map<string, string[]>>();

// Sheet columns of a rookie class. The sheet matches players by name only,
// so a column already priced before the class entered the league belongs to
// an older player with the same name.
function classColumns(
  season: string,
  data: HistoricalValueData,
  players: SleeperPlayersMap,
  mapping: Map<string, string>
): string[] {
  let bySeason = classColumnsCache.get(data);
  if (!bySeason) classColumnsCache.set(data, (bySeason = new Map()));
  const cached = bySeason.get(season);
  if (cached) return cached;

  const columns = new Set<string>();
  mapping.forEach((column, id) => {
    if (players[id]?.rookie_year === season) columns.add(column);
  });
  for (const date of data.dates) {
    if (date >= `${season}-03-01`) continue;
    const row = data.values.get(date);
    columns.forEach(column => {
      if (row?.has(column)) columns.delete(column);
    });
  }
  const result = Array.from(columns);
  bySeason.set(season, result);
  return result;
}

// A drafted pick's sheet value when it was traded. Its slot counts only if
// the trade came in the draft's calendar year, once the order was set;
// before that nobody knew where it would land, so it's a mid pick.
export function historicalPickPrice(
  pick: { season: string; round: number },
  drafted: { slot?: number; teams?: number } | null,
  tradeDate: number,
  data: HistoricalValueData,
  players: SleeperPlayersMap,
  mapping: Map<string, string> | null
): number | null {
  const { season, round } = pick;
  const slot = drafted?.slot;
  const teams = drafted?.teams;
  if (!slot || !teams || slot > teams || new Date(tradeDate).getUTCFullYear() !== Number(season)) {
    return getNearestHistoricalPickValue(season, round, tradeDate, data);
  }

  const date = findClosestDate(tradeDate, data.dates);
  const row = date ? data.values.get(date) : undefined;
  if (row && mapping) {
    const values = classColumns(season, data, players, mapping)
      .map(column => row.get(column) ?? 0)
      .filter(value => value > 0)
      .sort((a, b) => b - a);
    const rookie = rookieAtSlot(values, round, slot, teams);
    if (rookie !== null) return rookie;
  }

  const tierValue = getNearestHistoricalPickValue(season, round, tradeDate, data, slotTier(slot, teams));
  return tierValue === null ? null : Math.round(tierValue * slotShape(round, slot, teams));
}
