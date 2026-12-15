import { describe, it, expect } from 'vitest';
import { buildMemberStats } from '../chat/memberStats';

const seasons = [
  { leagueId: 'L2024', season: '2024' },
  { leagueId: 'L2023', season: '2023' },
  { leagueId: 'L2022', season: '2022' },
]; // newest first, as getChatSeasons returns them

const member = (userId: string, name: string) => ({ userId, name, avatar: null });

describe('buildMemberStats', () => {
  const stats = buildMemberStats(
    seasons,
    {
      L2022: [member('a', 'Alpha'), member('b', 'Bravo'), member('c', 'Charlie')],
      L2023: [member('a', 'Alpha'), member('d', 'Delta')],
      L2024: [member('a', 'Alpha2'), member('d', 'Delta')],
    },
    [
      { authorId: 'a', leagueId: 'L2022', messages: 10 },
      { authorId: 'a', leagueId: 'L2023', messages: 20 },
      { authorId: 'a', leagueId: 'L2024', messages: 30 },
      // Bravo left during 2023: posted, but not a member at the end
      { authorId: 'b', leagueId: 'L2022', messages: 5 },
      { authorId: 'b', leagueId: 'L2023', messages: 7 },
      { authorId: 'd', leagueId: 'L2023', messages: 40 },
      // Someone no season lists, known only from the chat
      { authorId: 'x', leagueId: 'L2023', messages: 1 },
      { authorId: 'sys', leagueId: 'L2023', messages: 500 },
    ],
    [
      { authorId: 'x', name: 'Xray', avatar: null, isBot: false },
      { authorId: 'a', name: 'Old Alpha name', avatar: null, isBot: false },
      { authorId: 'sys', name: 'sys', avatar: null, isBot: true },
    ]
  );
  const byId = Object.fromEntries(stats.people.map(p => [p.authorId, p]));

  it('tells "not in the league" apart from "in the league and quiet"', () => {
    // Charlie was a member in 2022 and never posted; gone after
    expect(byId.c.seasons).toEqual({ L2022: { messages: 0, member: true }, L2023: null, L2024: null });
    // Delta joined in 2023 and was quiet in 2024
    expect(byId.d.seasons).toEqual({ L2022: null, L2023: { messages: 40, member: true }, L2024: { messages: 0, member: true } });
  });

  it('marks posts from someone who left during the season', () => {
    expect(byId.b.seasons.L2023).toEqual({ messages: 7, member: false });
    expect(byId.b.seasonsIn).toBe(2);
  });

  it('averages over the seasons each member was there for', () => {
    expect(byId.d).toMatchObject({ total: 40, seasonsIn: 2, perSeason: 20 });
    expect(byId.a).toMatchObject({ total: 60, seasonsIn: 3, perSeason: 20 });
  });

  it("uses Sleeper's current name, then the chat's, and leaves out sys", () => {
    expect(byId.a.name).toBe('Alpha2');
    expect(byId.x.name).toBe('Xray');
    expect(byId.sys).toBeUndefined();
    expect(stats.people.map(p => p.authorId)).toEqual(['a', 'd', 'b', 'x', 'c']);
  });

  it('totals each season from members only', () => {
    expect(stats.seasons).toEqual([
      { leagueId: 'L2024', season: '2024', messages: 30, members: 2 },
      { leagueId: 'L2023', season: '2023', messages: 68, members: 2 },
      { leagueId: 'L2022', season: '2022', messages: 15, members: 3 },
    ]);
  });
});
