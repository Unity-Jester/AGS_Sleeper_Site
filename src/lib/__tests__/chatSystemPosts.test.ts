import { describe, it, expect } from 'vitest';
import { SHOW_OPTIONS, SYSTEM_CATEGORY_TYPES, knownSystemTypes, parseShow, systemCategory } from '../chat/systemPosts';

const NONE = { settings: false, commissioner: false };
const COMMISH = { settings: false, commissioner: true };
const SETTINGS = { settings: true, commissioner: false };
const BOTH = { settings: true, commissioner: true };

describe('systemCategory', () => {
  it('groups system posts by attachment type', () => {
    expect(systemCategory('transactions', NONE)).toBe('transactions');
    expect(systemCategory('trade_block_pick', NONE)).toBe('trade-block');
    expect(systemCategory('team_name_update', NONE)).toBe('names');
    expect(systemCategory('schedule', NONE)).toBe('commissioner');
    expect(systemCategory('roster_change_owner', COMMISH)).toBe('commissioner');
  });

  it('puts every kind of settings change in settings', () => {
    // "The commissioner changed scoring settings": text mentions both
    expect(systemCategory('scoring_settings_change', BOTH)).toBe('settings');
    expect(systemCategory('roster_settings_change', NONE)).toBe('settings');
    expect(systemCategory('waiver_setting_update', NONE)).toBe('settings');
  });

  it('sorts unknown types by what their text mentions', () => {
    expect(systemCategory('something_new', SETTINGS)).toBe('settings');
    expect(systemCategory('something_new', BOTH)).toBe('settings');
    expect(systemCategory(null, COMMISH)).toBe('commissioner');
    expect(systemCategory('trophy', NONE)).toBe('other-system');
    expect(systemCategory(null, NONE)).toBe('other-system');
  });

  it('keeps the known type for a post that also mentions the commissioner', () => {
    expect(systemCategory('transactions', BOTH)).toBe('transactions');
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
