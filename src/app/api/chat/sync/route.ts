import { NextResponse } from 'next/server';
import { chatSetupMissing, getHomeChatSeasons } from '@/lib/chat/leagues';
import { syncAll } from '@/lib/chat/service';
import { checkLeagueSettings } from '@/lib/chat/settingsHistory';

// Copies new league chat into the database and continues importing older
// seasons. Called by the daily Vercel cron (vercel.json) and by the Chat
// page while its archive is still importing. Safe to call any time: each
// season syncs at most every few minutes, and never twice at once, so
// extra calls just return early.
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const BUDGET_MS = 40_000;

async function handle() {
  const missing = chatSetupMissing();
  if (missing.length > 0) {
    return NextResponse.json({ error: `Chat sync is not set up: missing ${missing.join(', ')}` }, { status: 503 });
  }
  try {
    const seasons = await getHomeChatSeasons();
    if (!seasons) return NextResponse.json({ error: 'No chat league configured' }, { status: 503 });
    // Check the current season's settings for changes Sleeper doesn't
    // announce, alongside the chat sync
    const [results, settings] = await Promise.all([
      syncAll(seasons, BUDGET_MS),
      checkLeagueSettings(seasons[0].leagueId, { minIntervalMs: 10 * 60_000 }).catch(error => {
        console.error('Settings check failed:', error);
        return null;
      }),
    ]);
    const errors = results.filter(r => r.error);
    return NextResponse.json(
      {
        saved: results.reduce((n, r) => n + r.saved, 0),
        settingsChanged: settings?.changes.length ?? null,
        seasons: results.map(r => ({
          season: r.season,
          leagueId: r.leagueId,
          skipped: r.skipped ?? null,
          saved: r.saved,
          // A skipped season wasn't looked at, so its state isn't known here
          backfillDone: r.skipped ? undefined : r.backfillDone,
          error: r.error,
        })),
      },
      { status: errors.length > 0 && errors.length === results.length ? 502 : 200 }
    );
  } catch (error) {
    console.error('Chat sync failed:', error);
    return NextResponse.json({ error: 'Chat sync failed' }, { status: 500 });
  }
}

export const GET = handle;
export const POST = handle;
