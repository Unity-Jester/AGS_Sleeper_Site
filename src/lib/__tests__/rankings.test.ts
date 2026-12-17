import { describe, it, expect } from 'vitest';
import { calculatePowerRankings, getDraftPickOptions } from '../rankings';

describe('getDraftPickOptions', () => {
  it('offers every season the market prices, in order', () => {
    const { seasons } = getDraftPickOptions({
      '2029 1st': 4000,
      '2027 1st': 5000,
      '2028 2nd': 2000,
      '2027 Pick 1.01': 7000,
    });
    expect(seasons).toEqual(['2027', '2028', '2029']);
  });

  it('falls back to the next three classes once the rookie draft has passed', () => {
    expect(getDraftPickOptions({}, new Date('2026-10-10')).seasons).toEqual(['2027', '2028', '2029']);
    expect(getDraftPickOptions(undefined, new Date('2026-03-01')).seasons).toEqual(['2026', '2027', '2028']);
  });
});

describe('calculatePowerRankings with a value multiplier', () => {
  const rosters = [
    { roster_id: 1, owner_id: 'u1', players: ['qb', 'wr'] },
    { roster_id: 2, owner_id: 'u2', players: ['rb'] },
  ];
  const users = [
    { user_id: 'u1', display_name: 'One', username: 'one' },
    { user_id: 'u2', display_name: 'Two', username: 'two' },
  ];
  const values = new Map([['qb', 5000], ['wr', 4000], ['rb', 8000]]);
  const names = new Map([['qb', 'Q B'], ['wr', 'W R'], ['rb', 'R B']]);
  const multipliers: Record<string, number> = { qb: 1.2, wr: 0.75 };
  const multiplierFor = (id: string) => multipliers[id] ?? 1;

  it('scales each player before totalling, leaving picks alone', () => {
    const picks = new Map([[1, 1000], [2, 500]]);
    const ranked = calculatePowerRankings(rosters, users, values, names, false, picks, multiplierFor);
    const one = ranked.find(r => r.rosterId === 1)!;
    const two = ranked.find(r => r.rosterId === 2)!;
    // 6000 + 3000 + 1000 picks
    expect(one.totalValue).toBe(10000);
    expect(two.totalValue).toBe(8500);
    expect(one.rank).toBe(1);
    expect(one.topPlayers).toEqual([{ name: 'Q B', value: 6000 }, { name: 'W R', value: 3000 }]);
  });

  it('matches the unadjusted totals without one', () => {
    const ranked = calculatePowerRankings(rosters, users, values, names);
    expect(ranked.find(r => r.rosterId === 1)!.totalValue).toBe(9000);
  });
});
