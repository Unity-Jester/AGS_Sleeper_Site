// Pure helpers that turn Sleeper chat messages (as the GraphQL API returns
// them) into the rows we store and search. No I/O here, so it's all
// unit-testable.

// A message as Sleeper's `messages` GraphQL query returns it (the fields we ask for)
export interface SleeperChatMessage {
  message_id: string;
  author_id: string | null;
  author_display_name: string | null;
  author_avatar: string | null;
  author_is_bot: boolean | null;
  text: string | null;
  created: number; // epoch ms
  edited: number | null; // epoch ms
  attachment: { type?: string; data?: unknown } | null;
  reactions: Record<string, number> | null;
}

// What we keep for an attachment: only what the page shows. Sleeper's own
// attachments are bulky (a transaction carries full player records), and
// most of the archive's size would be data nobody reads.
export type ChatAttachment =
  | { type: 'photo' | 'gif'; url: string; width?: number; height?: number }
  | { type: 'giphy'; url: string; mp4?: string; width?: number; height?: number }
  | { type: 'video'; url: string }
  | { type: 'reply'; messageId: string; displayName: string; text: string }
  | { type: 'poll'; prompt: string; choices: string[] }
  // A settings change (scoring_settings_change and the like): each setting
  // that actually changed, with its old and new value
  | { type: string; changes: SettingChange[] }
  | { type: string };

export type SettingValue = string | number | boolean | null;

export interface SettingChange {
  key: string;
  from: SettingValue;
  to: SettingValue;
}

export interface ChatRow {
  messageId: string;
  leagueId: string;
  authorId: string | null;
  authorDisplayName: string | null;
  authorAvatar: string | null;
  authorIsBot: boolean;
  text: string | null;
  createdAt: Date;
  editedAt: Date | null;
  attachment: ChatAttachment | null;
  reactions: Record<string, number> | null;
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

// Sleeper stores chat text HTML-escaped ("didn&#39;t", "Ace &amp; Gary").
// Decode it once on the way in so search and display see the real text.
export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, body: string) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return match;
      try {
        return String.fromCodePoint(code);
      } catch {
        return match;
      }
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? match;
  });
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

function num(value: unknown): number | undefined {
  const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

// Only https URLs on hosts Sleeper actually uses for media make it into the
// page; anything else is dropped rather than rendered.
const MEDIA_HOSTS = /^https:\/\/([a-z0-9-]+\.)*(sleepercdn\.com|giphy\.com)\//i;

function mediaUrl(value: unknown): string | undefined {
  const url = str(value);
  return url && MEDIA_HOSTS.test(url) ? url : undefined;
}

export function settingValue(value: unknown): SettingValue {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return text.length > 80 ? `${text.slice(0, 79)}…` : text;
}

// An unset setting reads as off: null, 0, false and empty are the same
function isUnset(value: SettingValue): boolean {
  return value === null || value === 0 || value === false || value === '' || value === '[]' || value === '{}';
}

// Sleeper stores some settings as 32-bit floats, so 0.04 can come back as
// 0.03999999910593033: numbers that close are the same setting
export function sameSetting(a: SettingValue, b: SettingValue): boolean {
  if (a === b || (isUnset(a) && isUnset(b))) return true;
  return typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) < 1e-6;
}

// Sleeper sends a settings change as { setting: [old, new] }, and lists
// settings that went from unset to 0 alongside the real changes; keep only
// the real ones
export function settingChanges(data: unknown): SettingChange[] {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return [];
  const changes: SettingChange[] = [];
  for (const [key, pair] of Object.entries(data as Record<string, unknown>)) {
    if (!Array.isArray(pair) || pair.length !== 2) continue;
    const from = settingValue(pair[0]);
    const to = settingValue(pair[1]);
    if (sameSetting(from, to)) continue;
    changes.push({ key, from, to });
  }
  return changes.slice(0, 100);
}

export function slimAttachment(attachment: SleeperChatMessage['attachment']): ChatAttachment | null {
  if (!attachment || typeof attachment !== 'object' || !attachment.type) return null;
  const type = attachment.type;
  const data = (attachment.data && typeof attachment.data === 'object' ? attachment.data : {}) as Record<string, unknown>;

  switch (type) {
    case 'photo':
    case 'gif': {
      const url = mediaUrl(data.url);
      return url ? { type, url, width: num(data.width), height: num(data.height) } : { type };
    }
    case 'giphy': {
      const url = mediaUrl(data.fixed_height_url) ?? mediaUrl(data.fixed_height_small_url) ?? mediaUrl(data.url);
      if (!url) return { type };
      return {
        type,
        url,
        mp4: mediaUrl(data.fixed_height_mp4),
        width: num(data.fixed_height_width),
        height: num(data.fixed_height_height),
      };
    }
    case 'video': {
      const url = mediaUrl(data.url);
      return url ? { type, url } : { type };
    }
    case 'reply': {
      const messageId = str(data.messageId);
      if (!messageId) return { type };
      return {
        type,
        messageId,
        displayName: str(data.displayName) ?? 'someone',
        text: decodeEntities(str(data.text) ?? ''),
      };
    }
    case 'poll': {
      const choices = (data.choices && typeof data.choices === 'object' ? data.choices : {}) as Record<string, unknown>;
      const order = Array.isArray(data.choices_order) ? (data.choices_order as unknown[]) : Object.keys(choices);
      return {
        type,
        prompt: decodeEntities(str(data.prompt) ?? ''),
        choices: order.map(key => str(choices[String(key)])).filter((c): c is string => !!c),
      };
    }
    default:
      if (type.includes('setting')) return { type, changes: settingChanges(attachment.data) };
      return { type };
  }
}

export function toChatRow(message: SleeperChatMessage, leagueId: string): ChatRow {
  const text = message.text ? decodeEntities(message.text) : null;
  const reactions =
    message.reactions && typeof message.reactions === 'object' && Object.keys(message.reactions).length > 0
      ? message.reactions
      : null;
  return {
    messageId: message.message_id,
    leagueId,
    authorId: message.author_id ?? null,
    authorDisplayName: message.author_display_name ?? null,
    authorAvatar: message.author_avatar ?? null,
    authorIsBot: message.author_is_bot === true,
    text: text && text.trim() !== '' ? text : null,
    createdAt: new Date(message.created),
    editedAt: message.edited ? new Date(message.edited) : null,
    attachment: slimAttachment(message.attachment),
    reactions,
  };
}

// Sleeper IDs are snowflakes: 64-bit, time-ordered, sent as strings.
// Compare them as BigInts (they don't fit a JS number exactly).
export function compareIds(a: string, b: string): number {
  const x = BigInt(a);
  const y = BigInt(b);
  return x < y ? -1 : x > y ? 1 : 0;
}

export function minId(ids: string[]): string {
  return ids.reduce((min, id) => (compareIds(id, min) < 0 ? id : min));
}

export function maxId(ids: string[]): string {
  return ids.reduce((max, id) => (compareIds(id, max) > 0 ? id : max));
}
