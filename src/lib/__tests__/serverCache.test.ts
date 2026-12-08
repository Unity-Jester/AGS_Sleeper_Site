import { describe, it, expect } from 'vitest';
import { cachedText } from '../serverCache';
import { slimPlayers } from '../players';

describe('cachedText', () => {
  it('falls back to the loader outside a Next server', async () => {
    let calls = 0;
    const load = cachedText('test-key', 60, async () => {
      calls++;
      return 'hello';
    });
    expect(await load()).toBe('hello');
    expect(calls).toBe(1);
  });
});

describe('slimPlayers', () => {
  it('keeps only the fields the site reads', () => {
    const slim = slimPlayers({
      '4984': {
        full_name: 'Josh Allen',
        position: 'QB',
        team: 'BUF',
        age: 30,
        fantasy_positions: ['QB'],
        search_rank: 1,
        college: 'Wyoming',
        injury_status: null,
      },
      BUF: { position: 'DEF', team: 'BUF', fantasy_positions: ['DEF'] },
    });
    expect(slim['4984']).toEqual({
      player_id: '4984',
      full_name: 'Josh Allen',
      position: 'QB',
      team: 'BUF',
      age: 30,
      fantasy_positions: ['QB'],
      search_rank: 1,
    });
    expect(slim.BUF).toEqual({ player_id: 'BUF', position: 'DEF', team: 'BUF', fantasy_positions: ['DEF'] });
  });
});
