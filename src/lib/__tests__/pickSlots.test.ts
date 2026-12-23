import { describe, it, expect } from 'vitest';
import {
  PickMarket,
  pickInRound,
  pickPrice,
  rookieClassValues,
  slotShape,
  slotTier,
} from '../pickSlots';
import { historicalPickPrice } from '../historicalPickSlots';
import { DEFAULT_TIER_RATIOS } from '../tradeCalculator';
import { HistoricalValueData } from '../historicalValues';
import { SleeperPlayersMap } from '../types';

const market = (over: Partial<PickMarket> = {}): PickMarket => ({
  pickValues: {
    '2027 1st': 2900,
    '2027 1st (Early)': 5200,
    '2027 1st (Mid)': 3400,
    '2027 1st (Late)': 2700,
    '2028 1st': 2400,
  },
  tierRatios: DEFAULT_TIER_RATIOS,
  numTeams: 12,
  ...over,
});
const values = (m: PickMarket, slots: number[]) => slots.map(s => pickPrice('2027', 1, s, m).value);
const oneToTwelve = Array.from({ length: 12 }, (_, i) => i + 1);

describe('slot shape', () => {
  it('splits the round into thirds', () => {
    expect(oneToTwelve.map(s => slotTier(s, 12)[0]).join('')).toBe('EEEEMMMMLLLL');
  });

  it('averages 1 within every tier, at any league size', () => {
    for (const teams of [8, 10, 12, 14, 16]) {
      for (const round of [1, 2]) {
        for (const headliner of [false, true]) {
          const byTier: Record<string, number[]> = {};
          for (let s = 1; s <= teams; s++) {
            (byTier[slotTier(s, teams)] ??= []).push(slotShape(round, s, teams, headliner));
          }
          for (const shapes of Object.values(byTier)) {
            expect(shapes.reduce((a, b) => a + b, 0) / shapes.length).toBeCloseTo(1);
          }
        }
      }
    }
  });
});

describe('pickPrice', () => {
  it('uses published tier prices, and the round price when the slot is unknown', () => {
    expect(pickPrice('2027', 1, 'Early', market()).value).toBe(5200);
    expect(pickPrice('2027', 1, null, market()).value).toBe(2900);
    // No published tiers: the round's price scaled by the learned ratio
    expect(pickPrice('2028', 1, 'Early', market()).value).toBe(3000);
  });

  it('prices the 1.01 above an early 1st, falling slot by slot, without inflating the tier', () => {
    const prices = values(market(), oneToTwelve);
    expect(prices[0] / 5200).toBeCloseTo(1.134, 2);
    expect(prices).toEqual([...prices].sort((a, b) => b - a));
    expect(prices.slice(0, 4).reduce((s, v) => s + v, 0) / 4).toBeCloseTo(5200, -1);
  });

  it('moves more of the tier into the 1.01 for a headliner', () => {
    const [first, second] = values(market({ headliner: true }), [1, 2]);
    const [usualFirst, usualSecond] = values(market(), [1, 2]);
    expect(first).toBeGreaterThan(usualFirst);
    expect(second).toBeLessThan(usualSecond);
    expect(values(market({ headliner: true }), [5])).toEqual(values(market(), [5]));
  });

  it('prefers published slot prices, then a full class of priced rookies', () => {
    const rookies = Array.from({ length: 14 }, (_, i) => 8000 - i * 300);
    const withRookies = market({ rookieValues: { '2027': rookies }, headliner: true });
    expect(pickPrice('2027', 1, 1, withRookies)).toEqual({ value: 8000, basis: 'rookies' });
    expect(pickPrice('2027', 2, 1, withRookies).value).toBe(4400);

    const listed = { ...withRookies, pickValues: { ...withRookies.pickValues, '2027 Pick 1.01': 7000 } };
    expect(pickPrice('2027', 1, 1, listed)).toEqual({ value: 7000, basis: 'market' });

    // A few early listings aren't a class yet
    expect(pickPrice('2027', 1, 1, market({ rookieValues: { '2027': [9000, 8000] } })).basis).toBe('shape');
  });
});

describe('rookieClassValues', () => {
  it('keeps the class, best first', () => {
    const players = {
      a: { rookie_year: '2027' }, b: { rookie_year: '2026' }, c: { rookie_year: '2027' },
    } as unknown as SleeperPlayersMap;
    expect(rookieClassValues('2027', players, new Map([['a', 10], ['b', 99], ['c', 50]]))).toEqual([50, 10]);
  });
});

describe('pickInRound', () => {
  it('follows linear, snake and third-round-reversal orders', () => {
    const at = (draft: Parameters<typeof pickInRound>[2]) => [1, 2, 3, 4].map(r => pickInRound(1, r, draft, 12));
    expect(at({ type: 'linear' })).toEqual([1, 1, 1, 1]);
    expect(at({ type: 'snake' })).toEqual([1, 12, 1, 12]);
    expect(at({ type: 'snake', settings: { reversal_round: 3 } })).toEqual([1, 12, 12, 1]);
  });
});

describe('historicalPickPrice', () => {
  const tiers = (early: number, mid: number, late: number): Array<[string, number]> => [
    ['2024 Early 1st', early], ['2024 Mid 1st', mid], ['2024 Late 1st', late],
  ];
  const data: HistoricalValueData = {
    dates: ['2024-05-05', '2024-02-01', '2023-10-01'],
    pickColumns: [],
    playerColumns: ['Rookie 1', 'Rookie 2', 'Old Namesake'],
    values: new Map([
      ['2024-05-05', new Map([...tiers(7000, 5500, 4800), ['Rookie 1', 8000], ['Rookie 2', 6000], ['Old Namesake', 9000]])],
      ['2024-02-01', new Map([...tiers(7000, 5500, 4500), ['Old Namesake', 9000]])],
      ['2023-10-01', new Map([...tiers(6600, 5100, 4600), ['Old Namesake', 9000]])],
    ]),
  };
  const players = {
    r1: { rookie_year: '2024' }, r2: { rookie_year: '2024' }, dup: { rookie_year: '2024' },
  } as unknown as SleeperPlayersMap;
  const mapping = new Map([['r1', 'Rookie 1'], ['r2', 'Rookie 2'], ['dup', 'Old Namesake']]);
  const price = (date: string, drafted: { slot?: number; teams?: number } | null) =>
    historicalPickPrice({ season: '2024', round: 1 }, drafted, Date.parse(date), data, players, mapping);

  it('ignores the slot before the draft year, when nobody knew it', () => {
    expect(price('2023-10-01', { slot: 1, teams: 12 })).toBe(5100);
  });

  it('shapes the tier price once the order is set', () => {
    expect(price('2024-02-01', { slot: 1, teams: 12 })).toBe(Math.round(7000 * slotShape(1, 1, 12)));
    expect(price('2024-02-01', { slot: 12, teams: 12 })).toBeLessThan(4500);
  });

  it('uses the class once a full round of rookies is priced, minus older namesakes', () => {
    expect(price('2024-05-05', { slot: 1, teams: 2 })).toBe(8000);
    expect(price('2024-05-05', { slot: 2, teams: 2 })).toBe(6000);
  });

  it('stays a mid pick without slot data', () => {
    expect(price('2024-02-01', null)).toBe(5500);
  });
});
