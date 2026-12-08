// Sleeper's "sys" user posts league events into the chat: transactions,
// trade-block listings, settings changes, commissioner actions and so on.
// Each carries an attachment type, which sorts them into the groups the
// Chat page filters by. Settings changes come as "<area>_settings_change"
// (e.g. scoring_settings_change, with each setting's old and new value);
// any other type with "setting" in it, or an unknown post that talks about
// settings, joins that group too.

export type ChatShow =
  | 'members' // people only (default)
  | 'all' // people and system posts
  | 'system' // every system post
  | 'settings'
  | 'commissioner'
  | 'transactions'
  | 'trade-block'
  | 'names'
  | 'other-system';

export type SystemCategory = 'settings' | 'commissioner' | 'transactions' | 'trade-block' | 'names' | 'other-system';

// Groups by exact attachment type. Settings changes are matched by name
// instead (see isSettingsType), since Sleeper has one type per settings area.
export const SYSTEM_CATEGORY_TYPES: Record<Exclude<SystemCategory, 'other-system' | 'settings'>, string[]> = {
  commissioner: [
    'schedule',
    'draft_order',
    'draft_time',
    'matchup_leg_fixed',
    'roster_change_owner',
    'remove_from_league',
    'join_league',
    'player_note_added',
    'league_dues_commissioner_update',
    'league_dues_weekly_reminder',
  ],
  transactions: ['transactions'],
  'trade-block': ['trade_block_player', 'trade_block_pick'],
  names: ['team_name_update', 'player_nickname_update'],
};

export function isSettingsType(attachmentType: string | null): boolean {
  return !!attachmentType && attachmentType.includes('setting');
}

// For posts of unknown types: what their text mentions (Postgres regexes,
// matched case-insensitively)
export const SETTINGS_TEXT_PATTERN = '\\msettings?\\M';
export const COMMISSIONER_TEXT_PATTERN = '\\m(commish|commissioner)\\M';

export const SHOW_OPTIONS: { value: ChatShow; label: string }[] = [
  { value: 'members', label: "Members' messages" },
  { value: 'all', label: 'Everything, including system posts' },
  { value: 'system', label: 'System posts: all' },
  { value: 'settings', label: 'System: settings changes' },
  { value: 'commissioner', label: 'System: commissioner & league changes' },
  { value: 'transactions', label: 'System: transactions' },
  { value: 'trade-block', label: 'System: trade block' },
  { value: 'names', label: 'System: team & player names' },
  { value: 'other-system', label: 'System: other (reports, trophies, contests)' },
];

export function parseShow(value: string, legacyBots: boolean): ChatShow {
  if (SHOW_OPTIONS.some(o => o.value === value)) return value as ChatShow;
  return legacyBots ? 'all' : 'members';
}

const KNOWN_TYPES = new Map<string, SystemCategory>(
  Object.entries(SYSTEM_CATEGORY_TYPES).flatMap(([category, types]) =>
    types.map(type => [type, category as SystemCategory] as const)
  )
);

// Which group a system post belongs to, from its attachment type and
// what its text mentions
export function systemCategory(
  attachmentType: string | null,
  mentions: { settings: boolean; commissioner: boolean }
): SystemCategory {
  const known = attachmentType ? KNOWN_TYPES.get(attachmentType) : undefined;
  if (known) return known;
  if (isSettingsType(attachmentType) || mentions.settings) return 'settings';
  return mentions.commissioner ? 'commissioner' : 'other-system';
}

export function knownSystemTypes(): string[] {
  return [...KNOWN_TYPES.keys()];
}
