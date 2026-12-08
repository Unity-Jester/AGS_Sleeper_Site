import { ChatRow, compareIds, maxId, minId, toChatRow } from './normalize';
import type { FetchMessagesPage } from './sleeperChat';

// Copies a league's chat from Sleeper into our database, a page (50
// messages) at a time, in two directions:
//
// - Catch up: from the newest message back until we reach one we already
//   have. Runs on page views (throttled) and on the cron.
// - Backfill: from the oldest message we have back to the start of the
//   chat. A season's chat is tens of thousands of messages, so this runs in
//   time-boxed slices that resume where the last one stopped.
//
// Each season of a dynasty league is its own Sleeper league with its own
// chat, so every season is synced separately.

export interface SyncState {
  leagueId: string;
  season: string | null;
  newestId: string | null;
  oldestId: string | null;
  backfillDone: boolean;
  lastSyncedAt: Date | null;
}

export interface ChatStore {
  // Take a league for syncing, so overlapping requests don't sync it
  // twice. Returns its state, or null when another sync holds it or it was
  // synced within `minIntervalMs` (and has no backfill left, if
  // `wantBackfill`).
  claim(
    leagueId: string,
    season: string | null,
    opts: { minIntervalMs: number; leaseMs: number; wantBackfill: boolean }
  ): Promise<SyncState | null>;
  saveMessages(rows: ChatRow[]): Promise<void>;
  updateState(leagueId: string, patch: Partial<Omit<SyncState, 'leagueId' | 'season'>>): Promise<void>;
  release(leagueId: string): Promise<void>;
}

export interface SyncLeagueResult {
  leagueId: string;
  season: string | null;
  // held: synced recently, or another sync has it; out-of-time: the
  // budget ran out before its turn
  skipped?: 'held' | 'out-of-time';
  pages: number;
  saved: number;
  caughtUp: boolean;
  backfillDone: boolean;
  error?: string;
}

interface SyncOptions {
  fetchPage: FetchMessagesPage;
  store: ChatStore;
  deadline: number; // epoch ms: start no new request after this
  backfill: boolean;
  delayMs?: number; // pause between requests, to go easy on Sleeper
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

export async function syncLeague(state: SyncState, opts: SyncOptions): Promise<SyncLeagueResult> {
  const { fetchPage, store, deadline, delayMs = 0 } = opts;
  const { leagueId } = state;
  const result: SyncLeagueResult = {
    leagueId,
    season: state.season,
    pages: 0,
    saved: 0,
    caughtUp: false,
    backfillDone: state.backfillDone,
  };
  let first = true;
  const fetchNext = async (before?: string) => {
    if (!first && delayMs) await sleep(delayMs);
    first = false;
    result.pages++;
    return fetchPage(leagueId, before);
  };
  const save = async (rows: ChatRow[]) => {
    await store.saveMessages(rows);
    result.saved += rows.length;
  };

  let { newestId, oldestId, backfillDone } = state;

  // Catch up
  if (!newestId) {
    // Never synced: the first page starts both cursors
    const page = await fetchNext();
    if (page.length === 0) {
      backfillDone = true;
      await store.updateState(leagueId, { backfillDone, lastSyncedAt: new Date() });
      return { ...result, caughtUp: true, backfillDone };
    }
    await save(page.map(m => toChatRow(m, leagueId)));
    const ids = page.map(m => m.message_id);
    newestId = maxId(ids);
    oldestId = minId(ids);
    await store.updateState(leagueId, { newestId, oldestId, lastSyncedAt: new Date() });
    result.caughtUp = true;
  } else {
    // Walk back from the newest message until a page reaches one we had.
    // Only then does newest_id move: if time runs out first, the next run
    // starts over from the top rather than leaving a gap.
    let before: string | undefined;
    let seenNewest: string | null = null;
    while (Date.now() < deadline) {
      const page = await fetchNext(before);
      const ids = page.map(m => m.message_id);
      if (ids.length > 0) {
        await save(page.map(m => toChatRow(m, leagueId)));
        const pageMax = maxId(ids);
        if (!seenNewest || compareIds(pageMax, seenNewest) > 0) seenNewest = pageMax;
      }
      const pageMin = ids.length > 0 ? minId(ids) : null;
      const reachedKnown = pageMin !== null && compareIds(pageMin, newestId) <= 0;
      // An empty page, or one that didn't move the cursor, is the start of the chat
      const reachedStart = pageMin === null || pageMin === before;
      if (reachedKnown || reachedStart) {
        if (seenNewest && compareIds(seenNewest, newestId) > 0) newestId = seenNewest;
        await store.updateState(leagueId, { newestId, lastSyncedAt: new Date() });
        result.caughtUp = true;
        break;
      }
      before = pageMin;
    }
  }

  // Backfill
  if (opts.backfill && !backfillDone && oldestId) {
    while (Date.now() < deadline) {
      const page = await fetchNext(oldestId);
      // The cursor is inclusive: drop the message we already have
      const cursor: string = oldestId;
      const older = page.filter(m => compareIds(m.message_id, cursor) < 0);
      if (older.length === 0) {
        backfillDone = true;
        await store.updateState(leagueId, { backfillDone });
        break;
      }
      await save(older.map(m => toChatRow(m, leagueId)));
      oldestId = minId(older.map(m => m.message_id));
      await store.updateState(leagueId, { oldestId });
    }
  }

  return { ...result, backfillDone };
}

export interface SeasonRef {
  leagueId: string;
  season: string | null;
}

export interface SyncChatOptions {
  fetchPage: FetchMessagesPage;
  store: ChatStore;
  budgetMs: number;
  backfill: boolean;
  minIntervalMs: number;
  concurrency?: number;
  delayMs?: number;
}

// Sync several seasons within one time budget, a few at a time.
export async function syncSeasons(seasons: SeasonRef[], opts: SyncChatOptions): Promise<SyncLeagueResult[]> {
  const deadline = Date.now() + opts.budgetMs;
  // A request started just before the deadline can still take its full
  // timeout; the lease covers that so no second sync starts meanwhile.
  const leaseMs = opts.budgetMs + 30_000;
  const queue = [...seasons];
  const results: SyncLeagueResult[] = [];

  const worker = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const { leagueId, season } = next;
      if (Date.now() >= deadline) {
        results.push({ leagueId, season, skipped: 'out-of-time', pages: 0, saved: 0, caughtUp: false, backfillDone: false });
        continue;
      }
      const state = await opts.store.claim(leagueId, season, {
        minIntervalMs: opts.minIntervalMs,
        leaseMs,
        wantBackfill: opts.backfill,
      });
      if (!state) {
        results.push({ leagueId, season, skipped: 'held', pages: 0, saved: 0, caughtUp: false, backfillDone: false });
        continue;
      }
      try {
        results.push(
          await syncLeague(state, {
            fetchPage: opts.fetchPage,
            store: opts.store,
            deadline,
            backfill: opts.backfill,
            delayMs: opts.delayMs,
          })
        );
      } catch (error) {
        results.push({
          leagueId,
          season,
          pages: 0,
          saved: 0,
          caughtUp: false,
          backfillDone: state.backfillDone,
          error: error instanceof Error ? error.message : String(error),
        });
      } finally {
        await opts.store.release(leagueId).catch(() => {});
      }
    }
  };

  await Promise.all(Array.from({ length: Math.max(1, opts.concurrency ?? 2) }, worker));
  // Report in the order asked
  return seasons.map(s => results.find(r => r.leagueId === s.leagueId)!);
}
