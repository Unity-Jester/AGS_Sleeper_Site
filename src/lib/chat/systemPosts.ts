// Sleeper's "sys" user posts league events into the chat: transactions,
// trade-block listings, commissioner actions and so on. Each carries an
// attachment type, which sorts them into the groups the Chat page filters
// by. Sleeper doesn't post league *settings* changes (waivers, scoring) to
// the chat, so those can't appear here; anything a future post says about
// the commissioner or settings lands in the commissioner group.

export type ChatShow =
  | 'members' // people only (default)
  | 'all' // people and system posts
  | 'system' // every system post
  | 'commissioner'
  | 'transactions'
  | 'trade-block'
  | 'names'
  | 'other-system';

export type SystemCategory = 'commissioner' | 'transactions' | 'trade-block' | 'names' | 'other-system';

export const SYSTEM_CATEGORY_TYPES: Record<Exclude<SystemCategory, 'other-system'>, string[]> = {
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

// System posts of any other type that mention the commissioner or
// settings count as commissioner changes too (Postgres regex, case-insensitive)
export const COMMISSIONER_TEXT_PATTERN = '\\m(commish|commissioner|settings?)\\M';

export const SHOW_OPTIONS: { value: ChatShow; label: string }[] = [
  { value: 'members', label: "Members' messages" },
  { value: 'all', label: 'Everything, including system posts' },
  { value: 'system', label: 'System posts: all' },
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
// whether its text mentions the commissioner or settings
export function systemCategory(attachmentType: string | null, mentionsCommissioner: boolean): SystemCategory {
  const known = attachmentType ? KNOWN_TYPES.get(attachmentType) : undefined;
  if (known) return known;
  return mentionsCommissioner ? 'commissioner' : 'other-system';
}

export function knownSystemTypes(): string[] {
  return [...KNOWN_TYPES.keys()];
}
