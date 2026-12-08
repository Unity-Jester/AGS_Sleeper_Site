import { describe, it, expect } from 'vitest';
import { diffSettings, flattenLeagueSettings, formatSettingValue, settingLabel, snowflakeTime } from '../chat/leagueSettings';

const league = (overrides: { settings?: Record<string, unknown>; scoring?: Record<string, number>; roster?: string[]; name?: string } = {}) =>
  ({
    name: overrides.name ?? 'AGS',
    settings: { waiver_day_of_week: 2, waiver_clear_days: 2, leg: 17, last_scored_leg: 17, daily_waivers_last_ran: 30, was_auto_archived: 1, ...overrides.settings },
    scoring_settings: { pass_int: -2, pass_yd: 0.03999999910593033, ...overrides.scoring },
    roster_positions: overrides.roster ?? ['QB', 'RB', 'RB', 'FLEX', 'BN', 'BN'],
  }) as never;

describe('flattenLeagueSettings', () => {
  it('flattens settings, scoring and roster slot counts', () => {
    expect(flattenLeagueSettings(league())).toEqual({
      name: 'AGS',
      'settings.waiver_day_of_week': 2,
      'settings.waiver_clear_days': 2,
      'scoring.pass_int': -2,
      'scoring.pass_yd': 0.03999999910593033,
      'roster.QB': 1,
      'roster.RB': 2,
      'roster.FLEX': 1,
      'roster.BN': 2,
    });
  });
});

describe('diffSettings', () => {
  it('finds a silent waiver day change and nothing else (the real 2025 -> 2026 case)', () => {
    const before = flattenLeagueSettings(league());
    // Season counters moved on, scoring gained unset->0 keys, a float was
    // re-saved: none of that is a change
    const after = flattenLeagueSettings(
      league({
        settings: { waiver_day_of_week: 1, leg: 14, last_scored_leg: 13, daily_waivers_last_ran: 3, faab_suggestions: 0 },
        scoring: { pass_yd: 0.04, qb_hit: 0 },
      })
    );
    expect(diffSettings(before, after)).toEqual([{ key: 'settings.waiver_day_of_week', from: 2, to: 1 }]);
  });

  it('reports roster slots added and removed', () => {
    const before = flattenLeagueSettings(league());
    const after = flattenLeagueSettings(league({ roster: ['QB', 'RB', 'RB', 'FLEX', 'SUPER_FLEX', 'BN'] }));
    expect(diffSettings(before, after)).toEqual([
      { key: 'roster.BN', from: 2, to: 1 },
      { key: 'roster.SUPER_FLEX', from: null, to: 1 },
    ]);
  });
});

describe('snowflakeTime', () => {
  it("reads a league's creation time from its ID", () => {
    // The 2026 league renewed on Jan 1 2026; its first chat message is 16:25 UTC
    expect(snowflakeTime('1312490854476165120').toISOString().slice(0, 16)).toBe('2026-01-01T16:25');
  });
});

describe('labels', () => {
  it('shows the waiver day as the day claims run', () => {
    // Value 2 ran Wednesdays and value 1 runs Tuesdays (checked against waiver timestamps)
    expect(settingLabel('settings.waiver_day_of_week')).toBe('Waiver day (claims run)');
    expect(formatSettingValue('settings.waiver_day_of_week', 2)).toBe('Wednesday');
    expect(formatSettingValue('settings.waiver_day_of_week', 1)).toBe('Tuesday');
  });

  it('labels scoring, roster and other settings', () => {
    expect(settingLabel('scoring.pass_int')).toBe('Scoring: Interception thrown');
    expect(formatSettingValue('scoring.pass_int', -1.5)).toBe('-1.5');
    expect(settingLabel('roster.BN')).toBe('Roster slots: bench');
    expect(settingLabel('roster.SUPER_FLEX')).toBe('Roster slots: SUPER FLEX');
    expect(formatSettingValue('roster.DEF', null)).toBe('0');
    expect(formatSettingValue('settings.trade_deadline', 99)).toBe('none');
    expect(formatSettingValue('settings.waiver_type', 2)).toBe('FAAB');
    expect(settingLabel('settings.some_new_flag')).toBe('Some new flag');
    expect(formatSettingValue('settings.some_new_flag', null)).toBe('unset');
  });
});
