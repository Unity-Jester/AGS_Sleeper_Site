import type { SettingChange } from '@/lib/chat/normalize';
import { formatSettingValue, settingLabel } from '@/lib/chat/leagueSettings';

// Settings changes, one line each: "Interception thrown  -2 → -1.5".
// Keys are area-prefixed ("scoring.pass_int", "settings.waiver_day_of_week").
export default function SettingChangeList({ changes, labelPrefix = true }: { changes: SettingChange[]; labelPrefix?: boolean }) {
  if (changes.length === 0) return null;
  return (
    <ul className="w-fit max-w-full rounded-lg border border-white/[0.08] bg-white/[0.02] px-3 py-2 text-sm space-y-1">
      {changes.map(c => {
        const label = settingLabel(c.key);
        return (
          <li key={c.key} className="flex flex-wrap gap-x-2">
            <span className="text-gray-400">{labelPrefix ? label : label.replace(/^Scoring: /, '')}</span>
            <span className="text-gray-200 tabular-nums">
              {formatSettingValue(c.key, c.from)} <span className="text-gray-500">→</span>{' '}
              <span className="text-gold-300">{formatSettingValue(c.key, c.to)}</span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}
