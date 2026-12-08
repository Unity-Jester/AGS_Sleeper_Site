// Import a league's whole chat archive in one go, instead of waiting for
// the site to import it in slices. Needs SLEEPER_TOKEN, DATABASE_URL and
// CHAT_LEAGUE_ID (or NEXT_PUBLIC_LEAGUE_ID) in the environment:
//
//   npm run chat:sync
//
// Safe to stop and re-run: it resumes where it left off.
import { closeSql } from '../src/lib/chat/db';
import { chatSetupMissing, getHomeChatSeasons } from '../src/lib/chat/leagues';
import { fetchMessagesPage } from '../src/lib/chat/sleeperChat';
import { pgChatStore } from '../src/lib/chat/store';
import { syncSeasons } from '../src/lib/chat/sync';

async function main() {
  const missing = chatSetupMissing();
  if (missing.length > 0) throw new Error(`Missing environment variables: ${missing.join(', ')}`);
  const seasons = await getHomeChatSeasons();
  if (!seasons) throw new Error('No chat league configured');
  console.log(`Seasons: ${seasons.map(s => `${s.season} (${s.leagueId})`).join(', ')}`);

  let remaining = seasons;
  for (let round = 1; remaining.length > 0; round++) {
    const results = await syncSeasons(remaining, {
      fetchPage: fetchMessagesPage,
      store: pgChatStore,
      budgetMs: 60_000,
      backfill: true,
      minIntervalMs: 0,
      concurrency: 2,
      delayMs: 100,
    });
    for (const r of results) {
      const status = r.error ? `error: ${r.error}` : r.skipped === 'held' ? 'busy (another sync has it)' : r.skipped ? 'waiting for its turn' : r.backfillDone ? 'complete' : 'importing';
      console.log(`round ${round}: ${r.season} saved ${r.saved} messages, ${status}`);
    }
    const failed = results.filter(r => r.error);
    if (failed.length === results.length) throw new Error('Every season failed; stopping');
    remaining = remaining.filter((_, i) => !results[i].backfillDone);
    // Seasons another sync holds free up when it finishes; don't spin meanwhile
    if (results.every(r => r.skipped === 'held' || r.error)) await new Promise(resolve => setTimeout(resolve, 10_000));
  }
  console.log('Archive complete.');
}

main()
  .catch(error => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => closeSql());
