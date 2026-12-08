import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Runs against a real Postgres when TEST_DATABASE_URL is set (it creates
// and empties its own tables there); skipped otherwise.
const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('checkLeagueSettings (Postgres)', () => {
  let mod: typeof import('../chat/settingsHistory');
  let db: typeof import('../chat/db');
  const LEAGUE = '1312490854476165120';
  let current: Record<string, unknown>;
  const fetchLeague = async () =>
    ({
      name: 'AGS',
      settings: { waiver_day_of_week: current.waiver_day, leg: current.leg },
      scoring_settings: { pass_int: -2 },
      roster_positions: ['QB', 'BN'],
    }) as never;

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    db = await import('../chat/db');
    mod = await import('../chat/settingsHistory');
    await db.ensureSchema();
    const sql = db.getSql();
    await sql`delete from league_settings_changes where league_id = ${LEAGUE}`;
    await sql`delete from league_settings_snapshots where league_id = ${LEAGUE}`;
  });

  afterAll(async () => {
    await db?.closeSql();
  });

  it('takes a baseline, then records only real changes, with their window', async () => {
    current = { waiver_day: 2, leg: 1 };
    expect(await mod.checkLeagueSettings(LEAGUE, { minIntervalMs: 0, fetchLeague })).toMatchObject({ checked: true, baseline: true });

    // The week moving on is not a change
    current = { waiver_day: 2, leg: 2 };
    expect((await mod.checkLeagueSettings(LEAGUE, { minIntervalMs: 0, fetchLeague })).changes).toEqual([]);

    const before = await mod.getSettingsHistory([LEAGUE]);
    current = { waiver_day: 1, leg: 2 };
    const found = await mod.checkLeagueSettings(LEAGUE, { minIntervalMs: 0, fetchLeague });
    expect(found.changes).toEqual([{ key: 'settings.waiver_day_of_week', from: 2, to: 1 }]);

    const history = await mod.getSettingsHistory([LEAGUE]);
    expect(history.changes).toHaveLength(1);
    // The window starts at the previous check
    expect(history.changes[0].changedAfter.getTime()).toBe(before.lastCheckedAt!.getTime());
    expect(history.changes[0].detectedAt.getTime()).toBeGreaterThanOrEqual(history.changes[0].changedAfter.getTime());
  });

  it('skips a check made within the interval', async () => {
    expect(await mod.checkLeagueSettings(LEAGUE, { minIntervalMs: 60_000, fetchLeague })).toEqual({ checked: false, changes: [] });
  });

  it('records a change once when two checks overlap', async () => {
    current = { waiver_day: 3, leg: 2 };
    const results = await Promise.all([
      mod.checkLeagueSettings(LEAGUE, { minIntervalMs: 0, fetchLeague }),
      mod.checkLeagueSettings(LEAGUE, { minIntervalMs: 0, fetchLeague }),
    ]);
    expect(results.filter(r => r.changes.length > 0)).toHaveLength(1);
    const history = await mod.getSettingsHistory([LEAGUE]);
    expect(history.changes.filter(c => c.to === 3)).toHaveLength(1);
  });
});
