import { getLeagueUsers } from '@/lib/sleeper';
import { ensureSchema, getSql } from './db';
import { getChatAuthors, type ChatAuthor } from './search';
import type { SeasonRef } from './sync';

// Messages per member per season. Members came and went, so each season
// tells apart "not in the league" from "in the league and quiet", and the
// per-season average only counts the seasons someone was there for.

export interface MemberSeason {
  messages: number;
  // In the league at the end of the season (or now, for the current one)
  member: boolean;
}

export interface MemberStats {
  authorId: string;
  name: string;
  avatar: string | null;
  total: number;
  seasonsIn: number; // seasons they were a member or posted
  perSeason: number; // total / seasonsIn
  seasons: Record<string, MemberSeason | null>; // by leagueId; null: not there
}

export interface ChatSeasonTotal extends SeasonRef {
  messages: number; // from members, not sys
  members: number;
}

export interface MessageCount {
  authorId: string;
  leagueId: string;
  messages: number;
}

export interface SeasonMember {
  userId: string;
  name: string;
  avatar: string | null;
}

export function buildMemberStats(
  seasons: SeasonRef[],
  membersBySeason: Record<string, SeasonMember[]>,
  counts: MessageCount[],
  authors: Pick<ChatAuthor, 'authorId' | 'name' | 'avatar' | 'isBot'>[]
): { seasons: ChatSeasonTotal[]; people: MemberStats[] } {
  const bots = new Set(authors.filter(a => a.isBot).map(a => a.authorId));
  const people = new Map<string, MemberStats>();
  const person = (authorId: string) => {
    let p = people.get(authorId);
    if (!p) {
      p = { authorId, name: 'Unknown', avatar: null, total: 0, seasonsIn: 0, perSeason: 0, seasons: {} };
      for (const s of seasons) p.seasons[s.leagueId] = null;
      people.set(authorId, p);
    }
    return p;
  };

  // Name and avatar: the newest season's membership first (Sleeper's
  // current name), then the newest chat message
  for (const s of [...seasons].reverse()) {
    for (const m of membersBySeason[s.leagueId] ?? []) {
      const p = person(m.userId);
      p.name = m.name;
      p.avatar = m.avatar;
      p.seasons[s.leagueId] = { messages: 0, member: true };
    }
  }
  for (const a of authors) {
    if (a.isBot) continue;
    const p = people.get(a.authorId);
    if (p && p.name !== 'Unknown') continue;
    const q = person(a.authorId);
    q.name = a.name;
    q.avatar = a.avatar;
  }

  const seasonTotals = new Map(seasons.map(s => [s.leagueId, 0]));
  for (const c of counts) {
    if (bots.has(c.authorId) || !seasonTotals.has(c.leagueId)) continue;
    const p = person(c.authorId);
    // Posting without being a member at the end: they left during the season
    p.seasons[c.leagueId] = { messages: c.messages, member: p.seasons[c.leagueId]?.member ?? false };
    p.total += c.messages;
    seasonTotals.set(c.leagueId, seasonTotals.get(c.leagueId)! + c.messages);
  }

  for (const p of people.values()) {
    p.seasonsIn = Object.values(p.seasons).filter(Boolean).length;
    p.perSeason = p.seasonsIn > 0 ? p.total / p.seasonsIn : 0;
  }

  return {
    seasons: seasons.map(s => ({
      ...s,
      messages: seasonTotals.get(s.leagueId)!,
      members: (membersBySeason[s.leagueId] ?? []).length,
    })),
    people: [...people.values()].filter(p => p.seasonsIn > 0).sort((a, b) => b.total - a.total || a.name.localeCompare(b.name)),
  };
}

export async function getMessageCounts(leagueIds: string[]): Promise<MessageCount[]> {
  await ensureSchema();
  const sql = getSql();
  const rows = await sql<{ author_id: string; league_id: string; n: string }[]>`
    select author_id, league_id, count(*) as n
    from chat_messages
    where league_id = any(${leagueIds}::bigint[]) and author_id is not null and not author_is_bot
    group by 1, 2`;
  return rows.map(r => ({ authorId: String(r.author_id), leagueId: String(r.league_id), messages: Number(r.n) }));
}

export async function getMemberStats(seasons: SeasonRef[]) {
  const leagueIds = seasons.map(s => s.leagueId);
  const [members, counts, authors] = await Promise.all([
    Promise.all(seasons.map(s => getLeagueUsers(s.leagueId))),
    getMessageCounts(leagueIds),
    getChatAuthors(leagueIds),
  ]);
  const membersBySeason = Object.fromEntries(
    seasons.map((s, i) => [
      s.leagueId,
      members[i].map(u => ({ userId: u.user_id, name: u.display_name, avatar: u.avatar ?? null })),
    ])
  );
  return buildMemberStats(seasons, membersBySeason, counts, authors);
}
