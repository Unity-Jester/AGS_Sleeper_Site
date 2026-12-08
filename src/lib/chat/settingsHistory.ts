import type { SleeperLeague } from '@/lib/types';
import { getLeagueHistory } from '@/lib/sleeper';
import { ensureSchema, getSql } from './db';
import { diffSettings, flattenLeagueSettings, snowflakeTime, type FlatSettings } from './leagueSettings';
import type { SettingChange } from './normalize';

// Sleeper keeps no history of league settings, and only announces some
// changes in the chat (scoring does; waivers don't). So we keep our own:
// a snapshot of the current season's settings, re-read on Chat page views
// and the daily sync, and every difference recorded with the window it
// happened in (between the previous check and the one that found it).

export type FetchLeague = (leagueId: string) => Promise<SleeperLeague>;

// Uncached: a check must see the settings as they are now
export const fetchLeagueFresh: FetchLeague = async leagueId => {
  const response = await fetch(`https://api.sleeper.app/v1/league/${leagueId}`, {
    cache: 'no-store',
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`Sleeper API error: ${response.status}`);
  return response.json();
};

export interface SettingsCheckResult {
  checked: boolean; // false when checked recently, or another check won
  baseline?: boolean; // first snapshot: nothing to compare against yet
  changes: SettingChange[];
}

export async function checkLeagueSettings(
  leagueId: string,
  opts: { minIntervalMs: number; fetchLeague?: FetchLeague }
): Promise<SettingsCheckResult> {
  await ensureSchema();
  const sql = getSql();
  const [previous] = await sql<{ settings: FlatSettings; checked_at: Date }[]>`
    select settings, checked_at from league_settings_snapshots where league_id = ${leagueId}`;
  if (previous && Date.now() - previous.checked_at.getTime() < opts.minIntervalMs) {
    return { checked: false, changes: [] };
  }

  const league = await (opts.fetchLeague ?? fetchLeagueFresh)(leagueId);
  const current = flattenLeagueSettings(league);

  if (!previous) {
    const inserted = await sql`
      insert into league_settings_snapshots (league_id, settings, first_checked_at, checked_at)
      values (${leagueId}, ${sql.json(current)}, date_trunc('milliseconds', now()), date_trunc('milliseconds', now()))
      on conflict (league_id) do nothing`;
    return { checked: inserted.count > 0, baseline: true, changes: [] };
  }

  const changes = diffSettings(previous.settings, current);
  // Only the check that moves the snapshot on records the changes, so two
  // overlapping checks can't record them twice. checked_at acts as the
  // version, and is kept to milliseconds so it survives the round trip
  // through a JS Date.
  return sql.begin(async tx => {
    const moved = await tx`
      update league_settings_snapshots
      set settings = ${tx.json(current)}, checked_at = date_trunc('milliseconds', now())
      where league_id = ${leagueId} and checked_at = ${previous.checked_at}`;
    if (moved.count === 0) return { checked: false, changes: [] };
    if (changes.length > 0) {
      await tx`
        insert into league_settings_changes ${tx(
          changes.map(c => ({
            league_id: leagueId,
            setting: c.key,
            old_value: tx.json(c.from),
            new_value: tx.json(c.to),
            changed_after: previous.checked_at,
            detected_at: new Date(),
          }))
        )}`;
    }
    return { checked: true, changes };
  });
}

export interface DetectedChange extends SettingChange {
  leagueId: string;
  changedAfter: Date;
  detectedAt: Date;
}

export interface SettingsHistory {
  watchingSince: Date | null;
  lastCheckedAt: Date | null;
  changes: DetectedChange[];
}

export async function getSettingsHistory(leagueIds: string[]): Promise<SettingsHistory> {
  await ensureSchema();
  const sql = getSql();
  const [watch] = await sql<{ since: Date | null; last: Date | null }[]>`
    select min(first_checked_at) as since, max(checked_at) as last
    from league_settings_snapshots where league_id = any(${leagueIds}::bigint[])`;
  const rows = await sql<
    { league_id: string; setting: string; old_value: SettingChange['from']; new_value: SettingChange['to']; changed_after: Date; detected_at: Date }[]
  >`
    select league_id, setting, old_value, new_value, changed_after, detected_at
    from league_settings_changes
    where league_id = any(${leagueIds}::bigint[])
    order by detected_at desc, setting`;
  return {
    watchingSince: watch?.since ?? null,
    lastCheckedAt: watch?.last ?? null,
    changes: rows.map(r => ({
      leagueId: String(r.league_id),
      key: r.setting,
      from: r.old_value,
      to: r.new_value,
      changedAfter: r.changed_after,
      detectedAt: r.detected_at,
    })),
  };
}

export interface SeasonDiff {
  season: string;
  previousSeason: string;
  from: Date; // this season's league was created (the league renewed)
  to: Date | null; // the next season began; null for the current season
  changes: SettingChange[];
}

// How each season's settings differ from the season before. A renewed
// league starts as a copy of the old one, so each difference was made
// during that season. Newest first.
export async function getSeasonDiffs(newestLeagueId: string): Promise<SeasonDiff[]> {
  const leagues = await getLeagueHistory(newestLeagueId); // newest first
  return leagues.slice(0, -1).map((league, i) => ({
    season: league.season,
    previousSeason: leagues[i + 1].season,
    from: snowflakeTime(league.league_id),
    to: i === 0 ? null : snowflakeTime(leagues[i - 1].league_id),
    changes: diffSettings(flattenLeagueSettings(leagues[i + 1]), flattenLeagueSettings(league)),
  }));
}
