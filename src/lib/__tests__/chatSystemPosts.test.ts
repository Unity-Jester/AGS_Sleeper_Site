import { describe, it, expect } from 'vitest';
import { SHOW_OPTIONS, SYSTEM_CATEGORY_TYPES, knownSystemTypes, parseShow, systemCategory } from '../chat/systemPosts';

describe('systemCategory', () => {
  it('groups system posts by attachment type', () => {
    expect(systemCategory('transactions', false)).toBe('transactions');
    expect(systemCategory('trade_block_pick', false)).toBe('trade-block');
    expect(systemCategory('team_name_update', false)).toBe('names');
    expect(systemCategory('schedule', false)).toBe('commissioner');
    expect(systemCategory('roster_change_owner', true)).toBe('commissioner');
  });

  it('puts unknown types that mention the commissioner or settings with commissioner changes', () => {
    expect(systemCategory('league_settings_update', true)).toBe('commissioner');
    expect(systemCategory(null, true)).toBe('commissioner');
  });

  it('puts other unknown types in other', () => {
    expect(systemCategory('trophy', false)).toBe('other-system');
    expect(systemCategory(null, false)).toBe('other-system');
  });

  it('keeps the known type for a post that also mentions the commissioner', () => {
    // "TyrJu1 used commissioner powers..." is a known type; a transaction
    // mentioning the commish is still a transaction
    expect(systemCategory('transactions', true)).toBe('transactions');
  });

  it('assigns each known type to one group', () => {
    const all = Object.values(SYSTEM_CATEGORY_TYPES).flat();
    expect(new Set(all).size).toBe(all.length);
    expect(knownSystemTypes().sort()).toEqual([...all].sort());
  });
});

describe('parseShow', () => {
  it('accepts every menu option', () => {
    for (const o of SHOW_OPTIONS) expect(parseShow(o.value, false)).toBe(o.value);
  });

  it('defaults to members, and maps the old bots=1 links to everything', () => {
    expect(parseShow('', false)).toBe('members');
    expect(parseShow('nonsense', false)).toBe('members');
    expect(parseShow('', true)).toBe('all');
  });
});
