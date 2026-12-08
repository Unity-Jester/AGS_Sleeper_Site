import type { SleeperLeague } from '@/lib/types';
import { scoringLabel, scoringValue } from '@/lib/scoringLabels';
import { sameSetting, settingValue, type SettingChange, type SettingValue } from './normalize';

// League settings as a flat map we can snapshot and compare, plus readable
// labels for them. Keys are prefixed by area: "settings.waiver_day_of_week",
// "scoring.pass_int", "roster.FLEX" (how many slots), and "name".

// Fields in league.settings that change on their own as the season runs,
// not because anyone edited them
// Counters and flags Sleeper moves on by itself, not settings anyone chose
const VOLATILE_SETTINGS = new Set(['leg', 'last_scored_leg', 'last_report', 'daily_waivers_last_ran', 'was_auto_archived']);

export type FlatSettings = Record<string, SettingValue>;

export function flattenLeagueSettings(league: Pick<SleeperLeague, 'name' | 'settings' | 'scoring_settings' | 'roster_positions'>): FlatSettings {
  const flat: FlatSettings = { name: league.name ?? null };
  for (const [key, value] of Object.entries((league.settings ?? {}) as unknown as Record<string, unknown>)) {
    if (!VOLATILE_SETTINGS.has(key)) flat[`settings.${key}`] = settingValue(value);
  }
  for (const [key, value] of Object.entries(league.scoring_settings ?? {})) {
    flat[`scoring.${key}`] = settingValue(value);
  }
  for (const position of league.roster_positions ?? []) {
    const key = `roster.${position}`;
    flat[key] = ((flat[key] as number | undefined) ?? 0) + 1;
  }
  return flat;
}

// Settings that differ between two snapshots, ignoring unset-vs-zero and
// float noise (see sameSetting)
export function diffSettings(before: FlatSettings, after: FlatSettings): SettingChange[] {
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();
  return keys
    .map(key => ({ key, from: before[key] ?? null, to: after[key] ?? null }))
    .filter(c => !sameSetting(c.from, c.to));
}

// Sleeper IDs are snowflakes: the top bits are milliseconds since this
// epoch (checked against ~95,000 messages' timestamps, to within seconds).
// For a league, that's when it was created, i.e. when the season renewed.
const SNOWFLAKE_EPOCH_MS = 1454362509300;

export function snowflakeTime(id: string): Date {
  return new Date(Number(BigInt(id) >> BigInt(22)) + SNOWFLAKE_EPOCH_MS);
}

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const SETTING_LABELS: Record<string, string> = {
  waiver_day_of_week: 'Waiver day (claims run)',
  waiver_clear_days: 'Days on waivers after a drop',
  waiver_type: 'Waiver type',
  waiver_budget: 'FAAB budget',
  waiver_bid_min: 'Minimum FAAB bid',
  daily_waivers: 'Daily waivers',
  trade_deadline: 'Trade deadline',
  trade_review_days: 'Trade review days',
  playoff_week_start: 'Playoffs start',
  playoff_teams: 'Playoff teams',
  num_teams: 'Teams',
  reserve_slots: 'IR slots',
  taxi_slots: 'Taxi slots',
  taxi_years: 'Taxi eligibility (years)',
  max_keepers: 'Keepers',
  draft_rounds: 'Draft rounds',
  pick_trading: 'Draft pick trading',
  disable_trades: 'Trades disabled',
  disable_adds: 'Adds disabled',
  offseason_adds: 'Offseason adds',
  veto_votes_needed: 'Veto votes needed',
  best_ball: 'Best ball',
};

const humanize = (key: string) => key.replace(/_/g, ' ').replace(/^\w/, c => c.toUpperCase());

export function settingLabel(key: string): string {
  if (key === 'name') return 'League name';
  const [area, ...rest] = key.split('.');
  const name = rest.join('.');
  if (area === 'scoring') return `Scoring: ${scoringLabel(name)}`;
  if (area === 'roster') return `Roster slots: ${name === 'BN' ? 'bench' : name.replace(/_/g, ' ')}`;
  return SETTING_LABELS[name] ?? humanize(name);
}

export function formatSettingValue(key: string, value: SettingValue): string {
  // A roster position missing from the list has no slots
  if (value === null) return key.startsWith('roster.') ? '0' : 'unset';
  if (typeof value === 'boolean') return value ? 'on' : 'off';
  if (typeof value !== 'number') return value;
  const [area, name] = [key.split('.')[0], key.split('.').slice(1).join('.')];
  if (area === 'scoring') return scoringValue(name, value);
  if (area === 'settings') {
    // Sleeper's day is the day waivers lock; claims run early the next
    // morning (value 2 ran Wednesdays at ~3 AM ET, value 1 Tuesdays)
    if (name === 'waiver_day_of_week') return DAYS[(value + 1) % 7] ?? String(value);
    if (name === 'waiver_type') return ['Rolling', 'Reverse standings', 'FAAB'][value] ?? String(value);
    if (name === 'trade_deadline') return value > 18 ? 'none' : `week ${value}`;
    if (name === 'playoff_week_start') return `week ${value}`;
    if (['daily_waivers', 'pick_trading', 'disable_trades', 'disable_adds', 'offseason_adds', 'best_ball'].includes(name)) {
      return value ? 'on' : 'off';
    }
  }
  return String(Math.round(value * 100) / 100);
}
