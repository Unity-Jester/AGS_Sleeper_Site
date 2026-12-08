import { fetchMessagesPage } from './sleeperChat';
import { pgChatStore } from './store';
import { syncSeasons, type SeasonRef, type SyncLeagueResult } from './sync';

// The two ways the site runs a sync, with the real Sleeper client and
// database plugged in.

// On a page view: just the newest season's latest messages, at most every
// two minutes, and only briefly, since the visitor is waiting
export function catchUpLatest(seasons: SeasonRef[]): Promise<SyncLeagueResult[]> {
  return syncSeasons(seasons.slice(0, 1), {
    fetchPage: fetchMessagesPage,
    store: pgChatStore,
    budgetMs: 4_000,
    backfill: false,
    minIntervalMs: 2 * 60_000,
  });
}

// From the sync endpoint (the daily cron, or a page importing the
// archive): every season, catching up and then backfilling for as long as
// the budget allows
export function syncAll(seasons: SeasonRef[], budgetMs: number): Promise<SyncLeagueResult[]> {
  return syncSeasons(seasons, {
    fetchPage: fetchMessagesPage,
    store: pgChatStore,
    budgetMs,
    backfill: true,
    minIntervalMs: 5 * 60_000,
    concurrency: 2,
    delayMs: 100,
  });
}
