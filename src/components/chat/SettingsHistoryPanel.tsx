import type { SeasonDiff, SettingsHistory } from '@/lib/chat/settingsHistory';
import LocalTime from './LocalTime';
import SettingChangeList from './SettingChangeList';

const day = (date: Date) => date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

// Settings changes Sleeper doesn't announce in the chat, from two sources:
// what this site's own snapshots caught (with when), and how each season's
// final settings differ from the season before.
export default function SettingsHistoryPanel({ history, seasonDiffs }: { history: SettingsHistory; seasonDiffs: SeasonDiff[] }) {
  // Group detected changes by the check that found them
  const groups = new Map<string, typeof history.changes>();
  for (const change of history.changes) {
    const key = `${change.changedAfter.toISOString()}|${change.detectedAt.toISOString()}`;
    groups.set(key, [...(groups.get(key) ?? []), change]);
  }

  return (
    <section className="panel p-4 space-y-5">
      <div>
        <h2 className="text-lg font-semibold text-white">Settings history</h2>
        <p className="text-sm text-gray-400 mt-1">
          Sleeper only posts some settings changes in the chat (scoring does, waivers don&apos;t). This site also checks
          the league&apos;s settings itself and records anything that changed.
        </p>
      </div>

      <div className="space-y-3">
        <h3 className="text-sm font-semibold text-gray-200">Caught by this site</h3>
        {groups.size === 0 ? (
          <p className="text-sm text-gray-500">
            {history.watchingSince ? (
              <>
                No changes since checks began <LocalTime date={history.watchingSince.toISOString()} />.
              </>
            ) : (
              'Checks start with the next visit to this page.'
            )}
          </p>
        ) : (
          [...groups.values()].map(changes => (
            <div key={changes[0].detectedAt.toISOString()} className="space-y-1.5">
              <p className="text-xs text-gray-500">
                Changed between <LocalTime date={changes[0].changedAfter.toISOString()} /> and{' '}
                <LocalTime date={changes[0].detectedAt.toISOString()} />
              </p>
              <SettingChangeList changes={changes} />
            </div>
          ))
        )}
        {history.lastCheckedAt && groups.size > 0 && (
          <p className="text-xs text-gray-600">
            Watching since <LocalTime date={history.watchingSince!.toISOString()} />; last checked{' '}
            <LocalTime date={history.lastCheckedAt.toISOString()} />.
          </p>
        )}
      </div>

      {seasonDiffs.length > 0 && (
        <div className="space-y-3">
          <h3 className="text-sm font-semibold text-gray-200">Season to season</h3>
          <p className="text-xs text-gray-500">
            Each season starts with a copy of the last one&apos;s settings, so a difference was made sometime during that
            season (for the current one, up to now).
          </p>
          {seasonDiffs.map(d => (
            <div key={d.season} className="space-y-1.5">
              <p className="text-xs text-gray-400">
                <span className="text-gray-200 font-medium">{d.season} season</span> vs {d.previousSeason}: changed between{' '}
                {day(d.from)} and {d.to ? day(d.to) : 'now'}
              </p>
              {d.changes.length > 0 ? (
                <SettingChangeList changes={d.changes} />
              ) : (
                <p className="text-xs text-gray-600">No differences.</p>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
