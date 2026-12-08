import { ensureSchema, getSql } from './db';
import type { ChatAttachment } from './normalize';
import {
  COMMISSIONER_TEXT_PATTERN,
  SETTINGS_TEXT_PATTERN,
  SYSTEM_CATEGORY_TYPES,
  knownSystemTypes,
  systemCategory,
  type ChatShow,
  type SystemCategory,
} from './systemPosts';

// Read side of the chat archive: search, browse, and a message's
// surrounding conversation. Every query is limited to one league's
// seasons (`leagueIds`), never the whole table.

// Search highlights come back wrapped in these (characters that can't occur
// in chat text), and the page turns them into <mark>s
export const HIGHLIGHT_START = '\u0001';
export const HIGHLIGHT_END = '\u0002';

export interface ChatMessageView {
  messageId: string;
  leagueId: string;
  authorId: string | null;
  authorName: string;
  authorAvatar: string | null;
  isBot: boolean;
  text: string | null;
  highlighted: string | null; // text with highlight markers, when searching
  createdAt: Date;
  editedAt: Date | null;
  attachment: ChatAttachment | null;
  reactions: Record<string, number> | null;
}

interface MessageRow {
  message_id: string;
  league_id: string;
  author_id: string | null;
  author_display_name: string | null;
  author_avatar: string | null;
  author_is_bot: boolean;
  text: string | null;
  headline?: string | null;
  created_at: Date;
  edited_at: Date | null;
  attachment: ChatAttachment | null;
  reactions: Record<string, number> | null;
  total?: string | number;
}

function toView(row: MessageRow): ChatMessageView {
  return {
    messageId: String(row.message_id),
    leagueId: String(row.league_id),
    authorId: row.author_id === null ? null : String(row.author_id),
    authorName: row.author_display_name || (row.author_is_bot ? 'Sleeper' : 'Unknown'),
    authorAvatar: row.author_avatar,
    isBot: row.author_is_bot,
    text: row.text,
    highlighted: row.headline ?? null,
    createdAt: new Date(row.created_at),
    editedAt: row.edited_at ? new Date(row.edited_at) : null,
    attachment: row.attachment,
    reactions: row.reactions,
  };
}

// Wrap each case-insensitive occurrence of `needle` in highlight markers
export function highlightSubstring(text: string, needle: string): string {
  if (!needle) return text;
  const lower = text.toLowerCase();
  const target = needle.toLowerCase();
  let out = '';
  let from = 0;
  for (let at = lower.indexOf(target); at !== -1; at = lower.indexOf(target, from)) {
    out += text.slice(from, at) + HIGHLIGHT_START + text.slice(at, at + needle.length) + HIGHLIGHT_END;
    from = at + needle.length;
  }
  return out + text.slice(from);
}

// Escape LIKE wildcards so a search for "50%" means the literal text
export function likePattern(term: string): string {
  return `%${term.replace(/[\\%_]/g, c => `\\${c}`)}%`;
}

export type ChatSort = 'newest' | 'oldest' | 'relevance';

export interface ChatSearchParams {
  leagueIds: string[];
  query?: string;
  authorId?: string;
  seasonLeagueId?: string;
  sort?: ChatSort;
  // Members' messages (default), everything, or a group of Sleeper's
  // system posts (see systemPosts.ts)
  show?: ChatShow;
  page?: number;
  pageSize?: number;
  // Skip straight to substring matching. When page 1 fell back to it, the
  // page asks for the same on later pages.
  partial?: boolean;
}

export interface ChatSearchResult {
  messages: ChatMessageView[];
  total: number;
  // words: full-text match (stemmed: "trades" finds "trade", "traded");
  // partial: no word matched, so substring matches instead;
  // browse: no search text, just filters
  mode: 'words' | 'partial' | 'browse';
}

type Sql = ReturnType<typeof getSql>;

// The SQL condition for a "Show" choice. Mirrors systemCategory(): a
// known attachment type picks the group; otherwise a settings type or text
// about settings means settings, then text about the commissioner means
// commissioner, and anything else is other.
function showFilter(sql: Sql, show: ChatShow) {
  const type = sql`coalesce(m.attachment->>'type', '')`;
  const unknownType = sql`${type} <> all(${knownSystemTypes()}::text[])`;
  const settings = sql`(${type} like '%setting%' or coalesce(m.text ~* ${SETTINGS_TEXT_PATTERN}, false))`;
  const mentionsCommissioner = sql`coalesce(m.text ~* ${COMMISSIONER_TEXT_PATTERN}, false)`;
  switch (show) {
    case 'all':
      return sql``;
    case 'members':
      return sql`and not m.author_is_bot`;
    case 'system':
      return sql`and m.author_is_bot`;
    case 'settings':
      return sql`and m.author_is_bot and ${unknownType} and ${settings}`;
    case 'commissioner':
      return sql`and m.author_is_bot and (${type} = any(${SYSTEM_CATEGORY_TYPES.commissioner}::text[]) or (${unknownType} and not ${settings} and ${mentionsCommissioner}))`;
    case 'other-system':
      return sql`and m.author_is_bot and ${unknownType} and not ${settings} and not ${mentionsCommissioner}`;
    default:
      return sql`and m.author_is_bot and ${type} = any(${SYSTEM_CATEGORY_TYPES[show]}::text[])`;
  }
}

const COLUMNS = 'm.message_id, m.league_id, m.author_id, m.author_display_name, m.author_avatar, m.author_is_bot, m.text, m.created_at, m.edited_at, m.attachment, m.reactions';

export async function searchChat(params: ChatSearchParams): Promise<ChatSearchResult> {
  await ensureSchema();
  const sql = getSql();
  const pageSize = params.pageSize ?? 50;
  const offset = Math.max(0, (params.page ?? 1) - 1) * pageSize;
  const query = params.query?.trim() ?? '';
  const ids = params.seasonLeagueId ? [params.seasonLeagueId] : params.leagueIds;
  const leagueFilter = sql`m.league_id = any(${ids}::bigint[])`;
  const extraFilters = sql`${params.authorId ? sql`and m.author_id = ${params.authorId}` : sql``} ${showFilter(
    sql,
    params.show ?? 'members'
  )}`;
  const direction = params.sort === 'oldest' ? sql`asc` : sql`desc`;
  const timeOrder = sql`m.created_at ${direction}, m.message_id ${direction}`;

  if (!query) {
    const rows = await sql<MessageRow[]>`
      select ${sql.unsafe(COLUMNS)}, count(*) over () as total
      from chat_messages m
      where ${leagueFilter} ${extraFilters}
      order by ${timeOrder}
      limit ${pageSize} offset ${offset}`;
    return { messages: rows.map(toView), total: Number(rows[0]?.total ?? 0), mode: 'browse' };
  }

  if (!params.partial) {
    // Full-text first: whole words, stemmed, with web-search syntax
    // ("exact phrase", -exclude, or)
    const order = params.sort === 'relevance' ? sql`ts_rank(m.search, q.query) desc, m.created_at desc` : timeOrder;
    const headlineOptions = `StartSel=${HIGHLIGHT_START}, StopSel=${HIGHLIGHT_END}, HighlightAll=true`;
    const rows = await sql<MessageRow[]>`
      with q as (select websearch_to_tsquery('english', ${query}) as query)
      select ${sql.unsafe(COLUMNS)},
        ts_headline('english', m.text, q.query, ${headlineOptions}) as headline,
        count(*) over () as total
      from chat_messages m, q
      where numnode(q.query) > 0 and m.search @@ q.query and ${leagueFilter} ${extraFilters}
      order by ${order}
      limit ${pageSize} offset ${offset}`;
    if (rows.length > 0 || offset > 0) {
      return { messages: rows.map(toView), total: Number(rows[0]?.total ?? 0), mode: 'words' };
    }
  }

  // Nothing matched as words (part of a name, a stop word, an emoji):
  // fall back to plain substring matching
  const partial = await sql<MessageRow[]>`
    select ${sql.unsafe(COLUMNS)}, count(*) over () as total
    from chat_messages m
    where m.text ilike ${likePattern(query)} and ${leagueFilter} ${extraFilters}
    order by ${timeOrder}
    limit ${pageSize} offset ${offset}`;
  return {
    messages: partial.map(row => ({ ...toView(row), highlighted: row.text ? highlightSubstring(row.text, query) : null })),
    total: Number(partial[0]?.total ?? 0),
    mode: 'partial',
  };
}

// A message with the conversation around it, in time order
export async function getMessageContext(
  leagueIds: string[],
  messageId: string,
  radius = 20
): Promise<{ target: ChatMessageView; messages: ChatMessageView[]; moreBefore: boolean; moreAfter: boolean } | null> {
  await ensureSchema();
  const sql = getSql();
  const [target] = await sql<MessageRow[]>`
    select ${sql.unsafe(COLUMNS)} from chat_messages m
    where m.message_id = ${messageId} and m.league_id = any(${leagueIds}::bigint[])`;
  if (!target) return null;
  // Snowflake IDs are time-ordered, so they order the conversation
  const before = await sql<MessageRow[]>`
    select ${sql.unsafe(COLUMNS)} from chat_messages m
    where m.league_id = ${target.league_id} and m.message_id < ${messageId}
    order by m.message_id desc limit ${radius + 1}`;
  const after = await sql<MessageRow[]>`
    select ${sql.unsafe(COLUMNS)} from chat_messages m
    where m.league_id = ${target.league_id} and m.message_id > ${messageId}
    order by m.message_id asc limit ${radius + 1}`;
  return {
    target: toView(target),
    messages: [...before.slice(0, radius).reverse(), target, ...after.slice(0, radius)].map(toView),
    moreBefore: before.length > radius,
    moreAfter: after.length > radius,
  };
}

export interface ChatAuthor {
  authorId: string;
  name: string;
  avatar: string | null;
  messages: number;
  isBot: boolean;
}

// Everyone who has posted, under their latest name: members by message
// count, then Sleeper's system account
export async function getChatAuthors(leagueIds: string[]): Promise<ChatAuthor[]> {
  await ensureSchema();
  const sql = getSql();
  const rows = await sql<
    { author_id: string; author_display_name: string | null; author_avatar: string | null; author_is_bot: boolean; n: string }[]
  >`
    select latest.author_id, latest.author_display_name, latest.author_avatar, latest.author_is_bot, counts.n
    from (
      select distinct on (author_id) author_id, author_display_name, author_avatar, author_is_bot
      from chat_messages
      where league_id = any(${leagueIds}::bigint[]) and author_id is not null
      order by author_id, created_at desc
    ) latest
    join (
      select author_id, count(*) as n from chat_messages
      where league_id = any(${leagueIds}::bigint[])
      group by author_id
    ) counts using (author_id)
    order by latest.author_is_bot, counts.n desc`;
  return rows.map(r => ({
    authorId: String(r.author_id),
    name: r.author_display_name || (r.author_is_bot ? 'sys' : 'Unknown'),
    avatar: r.author_avatar,
    messages: Number(r.n),
    isBot: r.author_is_bot,
  }));
}

// How many system posts each group holds, for the Show menu
export async function getSystemPostCounts(leagueIds: string[]): Promise<Record<SystemCategory, number>> {
  await ensureSchema();
  const sql = getSql();
  const rows = await sql<{ type: string | null; settings: boolean; commissioner: boolean; n: string }[]>`
    select attachment->>'type' as type,
      coalesce(text ~* ${SETTINGS_TEXT_PATTERN}, false) as settings,
      coalesce(text ~* ${COMMISSIONER_TEXT_PATTERN}, false) as commissioner,
      count(*) as n
    from chat_messages
    where league_id = any(${leagueIds}::bigint[]) and author_is_bot
    group by 1, 2, 3`;
  const counts: Record<SystemCategory, number> = {
    settings: 0,
    commissioner: 0,
    transactions: 0,
    'trade-block': 0,
    names: 0,
    'other-system': 0,
  };
  for (const r of rows) counts[systemCategory(r.type, r)] += Number(r.n);
  return counts;
}

export interface SeasonArchiveStatus {
  leagueId: string;
  season: string | null;
  messages: number;
  firstAt: Date | null;
  lastAt: Date | null;
  backfillDone: boolean;
  lastSyncedAt: Date | null;
}

export async function getArchiveStatus(leagueIds: string[]): Promise<SeasonArchiveStatus[]> {
  await ensureSchema();
  const sql = getSql();
  const rows = await sql<
    {
      league_id: string;
      season: string | null;
      backfill_done: boolean | null;
      last_synced_at: Date | null;
      n: string;
      first_at: Date | null;
      last_at: Date | null;
    }[]
  >`
    select ids.league_id, s.season, s.backfill_done, s.last_synced_at,
      (select count(*) from chat_messages m where m.league_id = ids.league_id) as n,
      (select min(created_at) from chat_messages m where m.league_id = ids.league_id) as first_at,
      (select max(created_at) from chat_messages m where m.league_id = ids.league_id) as last_at
    from unnest(${leagueIds}::bigint[]) as ids(league_id)
    left join chat_sync_state s on s.league_id = ids.league_id`;
  return rows.map(r => ({
    leagueId: String(r.league_id),
    season: r.season,
    messages: Number(r.n),
    firstAt: r.first_at,
    lastAt: r.last_at,
    backfillDone: !!r.backfill_done,
    lastSyncedAt: r.last_synced_at,
  }));
}
