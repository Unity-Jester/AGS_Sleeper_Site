import { describe, it, expect } from 'vitest';
import type { SleeperChatMessage, ChatRow } from '../chat/normalize';
import { syncLeague, syncSeasons, type ChatStore, type SyncState } from '../chat/sync';

// A fake Sleeper chat: messages 1..n (id = time order), served newest
// first, 50 to a page, with Sleeper's inclusive `before` cursor
function fakeChat(n: number, pageSize = 50) {
  let messages: SleeperChatMessage[] = [];
  const add = (count: number) => {
    const start = messages.length + 1;
    for (let i = start; i < start + count; i++) {
      messages.push({
        message_id: String(BigInt('1000000000000000000') + BigInt(i)),
        author_id: '1',
        author_display_name: 'a',
        author_avatar: null,
        author_is_bot: false,
        text: `message ${i}`,
        created: 1_700_000_000_000 + i * 1000,
        edited: null,
        attachment: null,
        reactions: null,
      });
    }
  };
  add(n);
  let requests = 0;
  const fetchPage = async (_leagueId: string, before?: string) => {
    requests++;
    const newestFirst = [...messages].reverse();
    const from = before ? newestFirst.filter(m => BigInt(m.message_id) <= BigInt(before)) : newestFirst;
    return from.slice(0, pageSize);
  };
  return {
    fetchPage,
    add,
    get requests() {
      return requests;
    },
    get ids() {
      return messages.map(m => m.message_id);
    },
    reset() {
      messages = [];
    },
  };
}

function memoryStore(): ChatStore & { rows: Map<string, ChatRow>; states: Map<string, SyncState>; leased: Set<string> } {
  const rows = new Map<string, ChatRow>();
  const states = new Map<string, SyncState>();
  const leased = new Set<string>();
  return {
    rows,
    states,
    leased,
    async claim(leagueId, season, { minIntervalMs, wantBackfill }) {
      if (!states.has(leagueId)) {
        states.set(leagueId, { leagueId, season, newestId: null, oldestId: null, backfillDone: false, lastSyncedAt: null });
      }
      const s = states.get(leagueId)!;
      if (leased.has(leagueId)) return null;
      const stale = !s.lastSyncedAt || Date.now() - s.lastSyncedAt.getTime() >= minIntervalMs;
      if (!stale && !(wantBackfill && !s.backfillDone)) return null;
      leased.add(leagueId);
      return { ...s };
    },
    async saveMessages(newRows) {
      for (const r of newRows) rows.set(r.messageId, r);
    },
    async updateState(leagueId, patch) {
      Object.assign(states.get(leagueId)!, patch);
    },
    async release(leagueId) {
      leased.delete(leagueId);
    },
  };
}

const FAR = Date.now() + 60_000;

async function claimAndSync(store: ReturnType<typeof memoryStore>, chat: ReturnType<typeof fakeChat>, opts: { backfill: boolean; deadline?: number }) {
  const state = await store.claim('L', '2026', { minIntervalMs: 0, leaseMs: 1000, wantBackfill: opts.backfill });
  const result = await syncLeague(state!, { fetchPage: chat.fetchPage, store, deadline: opts.deadline ?? FAR, backfill: opts.backfill });
  await store.release('L');
  return result;
}

describe('syncLeague', () => {
  it('imports a whole chat with no duplicates or gaps', async () => {
    const chat = fakeChat(237);
    const store = memoryStore();
    const result = await claimAndSync(store, chat, { backfill: true });
    expect(result.backfillDone).toBe(true);
    expect([...store.rows.keys()].sort()).toEqual([...chat.ids].sort());
    expect(store.states.get('L')).toMatchObject({ newestId: chat.ids[236], oldestId: chat.ids[0] });
  });

  it('catches up on new messages without refetching the archive', async () => {
    const chat = fakeChat(237);
    const store = memoryStore();
    await claimAndSync(store, chat, { backfill: true });
    chat.add(3);
    const before = chat.requests;
    const result = await claimAndSync(store, chat, { backfill: false });
    expect(result.caughtUp).toBe(true);
    expect(chat.requests - before).toBe(1);
    expect(store.rows.size).toBe(240);
    expect(store.states.get('L')!.newestId).toBe(chat.ids[239]);
  });

  it('pages back through a burst of new messages longer than one page', async () => {
    const chat = fakeChat(60);
    const store = memoryStore();
    await claimAndSync(store, chat, { backfill: true });
    chat.add(130);
    await claimAndSync(store, chat, { backfill: false });
    expect(store.rows.size).toBe(190);
    expect(store.states.get('L')!.newestId).toBe(chat.ids[189]);
  });

  it('does not move the newest cursor when time runs out before catching up', async () => {
    const chat = fakeChat(60);
    const store = memoryStore();
    await claimAndSync(store, chat, { backfill: true });
    const newestBefore = store.states.get('L')!.newestId;
    chat.add(500);
    // Deadline already passed: no requests at all
    await claimAndSync(store, chat, { backfill: false, deadline: Date.now() - 1 });
    expect(store.states.get('L')!.newestId).toBe(newestBefore);
    // A later run with time fills the whole gap
    await claimAndSync(store, chat, { backfill: false });
    expect(store.rows.size).toBe(560);
  });

  it('resumes a backfill across time-boxed runs', async () => {
    const chat = fakeChat(500);
    const store = memoryStore();
    // First run only gets the first page
    const first = await claimAndSync(store, chat, { backfill: false });
    expect(first.backfillDone).toBe(false);
    expect(store.rows.size).toBe(50);
    const second = await claimAndSync(store, chat, { backfill: true });
    expect(second.backfillDone).toBe(true);
    expect(store.rows.size).toBe(500);
  });

  it('marks an empty chat as complete', async () => {
    const chat = fakeChat(0);
    const store = memoryStore();
    const result = await claimAndSync(store, chat, { backfill: true });
    expect(result.backfillDone).toBe(true);
    expect(store.rows.size).toBe(0);
  });
});

describe('syncSeasons', () => {
  it('skips a season another sync is holding', async () => {
    const chat = fakeChat(10);
    const store = memoryStore();
    store.leased.add('A');
    const results = await syncSeasons(
      [
        { leagueId: 'A', season: '2026' },
        { leagueId: 'B', season: '2025' },
      ],
      { fetchPage: chat.fetchPage, store, budgetMs: 10_000, backfill: true, minIntervalMs: 0 }
    );
    expect(results.map(r => [r.leagueId, r.skipped ?? null])).toEqual([
      ['A', 'held'],
      ['B', null],
    ]);
  });

  it('skips a season synced recently, unless it still has a backfill to do', async () => {
    const chat = fakeChat(10);
    const store = memoryStore();
    const opts = { fetchPage: chat.fetchPage, store, budgetMs: 10_000, minIntervalMs: 60_000 };
    await syncSeasons([{ leagueId: 'A', season: '2026' }], { ...opts, backfill: true });
    const again = await syncSeasons([{ leagueId: 'A', season: '2026' }], { ...opts, backfill: false });
    expect(again[0].skipped).toBe('held');
  });

  it('reports a failing season without stopping the others', async () => {
    const chat = fakeChat(10);
    const store = memoryStore();
    const fetchPage = async (leagueId: string, before?: string) => {
      if (leagueId === 'A') throw new Error('boom');
      return chat.fetchPage(leagueId, before);
    };
    const results = await syncSeasons(
      [
        { leagueId: 'A', season: '2026' },
        { leagueId: 'B', season: '2025' },
      ],
      { fetchPage, store, budgetMs: 10_000, backfill: true, minIntervalMs: 0 }
    );
    expect(results[0].error).toBe('boom');
    expect(results[1].backfillDone).toBe(true);
    expect(store.leased.size).toBe(0);
  });
});
