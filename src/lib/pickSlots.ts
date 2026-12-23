// What a specific draft slot (the 1.01, the 2.07) is worth.
//
// The market prices early, mid and late picks as groups; a slot's price
// splits its group's price up without changing the group's average, so the
// 1.01's premium comes out of the 1.03 and 1.04. Once the market prices the
// slots or the incoming rookies themselves, those prices are used instead.
//
// Bundled into the trade calculator, so nothing server-only here.

import { SleeperPlayersMap } from './types';
import { PickTier, TierRatios, projectPickTier, tieredPickValue } from './tradeCalculator';
import { pickRoundLabel } from './utils';

// Where a pick lands: an exact slot in its round (1 = first pick), a third
// of the round, or unknown
export type PickPlace = number | PickTier | null;

export interface PickMarket {
  pickValues: Record<string, number>;
  tierRatios: TierRatios;
  numTeams: number;
  // Values of each incoming class's rookies, best first
  rookieValues?: Record<string, number[]>;
  // Price the 1.01 for a rare top prospect
  headliner?: boolean;
}

// How the value was reached: 'market' is a published price (for the slot,
// tier or round), 'rookies' the rookie due at that slot, 'shape' a tier
// price split by slot
export interface PickPrice {
  value: number;
  basis: 'market' | 'rookies' | 'shape';
}

// Each slot against its tier's average, from what the 2021-2024 rookie
// classes were worth in early May of their draft year (best to worst, four
// slots per tier in a 12-team league)
const FIRST_ROUND_SHAPE: Record<PickTier, number[]> = {
  Early: [1.134, 1.009, 0.938, 0.918],
  Mid: [1.076, 1.049, 0.953, 0.923],
  Late: [1.058, 1.038, 0.976, 0.928],
};
const LATER_ROUND_SHAPE = [1.05, 1.02, 0.98, 0.95];
// 2023, the year of Bijan Robinson: the most top-heavy class on record
const HEADLINER_SHAPE = [1.197, 0.968, 0.946, 0.889];

// Which third of the round a slot falls in, matching how projected
// finishes are split
export function slotTier(slot: number, numTeams: number): PickTier {
  return projectPickTier('', '', numTeams + 1 - slot, numTeams);
}

// A slot's value as a multiple of its tier's average. Tiers that aren't
// four slots wide read the same curve at their own spacing.
export function slotShape(round: number, slot: number, numTeams: number, headliner = false): number {
  const tier = slotTier(slot, numTeams);
  const slots = Array.from({ length: numTeams }, (_, i) => i + 1).filter(s => slotTier(s, numTeams) === tier);
  const curve = round !== 1
    ? LATER_ROUND_SHAPE
    : headliner && tier === 'Early' ? HEADLINER_SHAPE : FIRST_ROUND_SHAPE[tier];

  const heights = slots.map((_, i) => {
    const x = Math.max(0, Math.min(curve.length - 1, ((i + 0.5) / slots.length) * curve.length - 0.5));
    const lo = Math.floor(x);
    const hi = Math.min(lo + 1, curve.length - 1);
    return curve[lo] + (curve[hi] - curve[lo]) * (x - lo);
  });
  const mean = heights.reduce((s, h) => s + h, 0) / heights.length;
  const height = heights[slots.indexOf(slot)];
  return height === undefined ? 1 : height / mean;
}

export function slotLabel(round: number, slot: number): string {
  return `${round}.${String(slot).padStart(2, '0')}`;
}

export function pickPrice(season: string, round: number, place: PickPlace, market: PickMarket): PickPrice {
  const { pickValues, tierRatios, numTeams } = market;

  if (place === null) {
    return { value: pickValues[`${season} ${pickRoundLabel(round)}`] || 0, basis: 'market' };
  }
  if (typeof place === 'string') {
    return { value: tieredPickValue(season, round, place, pickValues, tierRatios), basis: 'market' };
  }

  const listed = pickValues[`${season} Pick ${slotLabel(round, place)}`];
  if (listed) return { value: listed, basis: 'market' };

  const rookie = rookieAtSlot(market.rookieValues?.[season], round, place, numTeams);
  if (rookie !== null) return { value: rookie, basis: 'rookies' };

  const tierValue = tieredPickValue(season, round, slotTier(place, numTeams), pickValues, tierRatios);
  return {
    value: Math.round(tierValue * slotShape(round, place, numTeams, market.headliner)),
    basis: 'shape',
  };
}

// The rookie due at a slot if the class went in order of value. Needs a
// full round of priced rookies: a couple of early listings aren't a class.
export function rookieAtSlot(
  values: number[] | undefined,
  round: number,
  slot: number,
  numTeams: number
): number | null {
  if (!values || values.length < numTeams) return null;
  return values[(round - 1) * numTeams + slot - 1] ?? null;
}

// Current values of a class's rookies, best first
export function rookieClassValues(
  season: string,
  players: SleeperPlayersMap,
  playerValues: Map<string, number>
): number[] {
  const values: number[] = [];
  playerValues.forEach((value, id) => {
    if (value > 0 && players[id]?.rookie_year === season) values.push(value);
  });
  return values.sort((a, b) => b - a);
}

// A slot's place in its round's picking order: snake drafts turn around
// every round, and again at the reversal round if there is one
export function pickInRound(
  draftSlot: number,
  round: number,
  draft: { type: string; settings?: { teams?: number; reversal_round?: number } | null },
  numTeams: number
): number {
  if (draft.type !== 'snake') return draftSlot;
  const reversal = draft.settings?.reversal_round || 0;
  const turns = round - 1 + (reversal > 0 && round >= reversal ? 1 : 0);
  return turns % 2 === 1 ? numTeams + 1 - draftSlot : draftSlot;
}
