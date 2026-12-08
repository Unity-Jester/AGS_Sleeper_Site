import { getLeague, getLeagueHistory, getLeagueUsers, getNFLState, getUserLeagues } from '@/lib/sleeper';
import type { SleeperLeague } from '@/lib/types';
import { databaseConfigured } from './db';
import { getSleeperToken } from './sleeperChat';
import type { SeasonRef } from './sync';

// Chat search runs on one Sleeper account's token, which can read every
// league that account is in. The site only serves chat for one league
// (all its seasons), so visitors can't use the token to read the owner's
// other leagues.
export function chatHomeLeagueId(): string | null {
  return process.env.CHAT_LEAGUE_ID?.trim() || process.env.NEXT_PUBLIC_LEAGUE_ID?.trim() || null;
}

// Settings chat search still needs, by environment variable name
export function chatSetupMissing(): string[] {
  const missing: string[] = [];
  if (!getSleeperToken()) missing.push('SLEEPER_TOKEN');
  if (!databaseConfigured()) missing.push('DATABASE_URL');
  if (!chatHomeLeagueId()) missing.push('CHAT_LEAGUE_ID');
  return missing;
}

function toSeasons(history: SleeperLeague[]): SeasonRef[] {
  return history.map(l => ({ leagueId: l.league_id, season: l.season }));
}

// The seasons whose chat this league's page may show, newest first, or
// null when chat search isn't enabled for it. Any season of the home
// league works: an older one, or a newer one after the league renews.
export async function getChatSeasons(leagueId: string): Promise<SeasonRef[] | null> {
  const home = chatHomeLeagueId();
  if (!home) return null;
  const history = await getLeagueHistory(leagueId);
  if (history.some(l => l.league_id === home)) return toSeasons(history);
  const homeHistory = await getLeagueHistory(home);
  if (homeHistory.some(l => l.league_id === leagueId)) return toSeasons(homeHistory);
  return null;
}

// When a league renews for a new season, Sleeper gives it a new ID that
// points back to the old one, but nothing points forward. Find it through
// a member's leagues for the next season.
async function findNextSeason(league: SleeperLeague): Promise<SleeperLeague | null> {
  const nextSeason = String(Number(league.season) + 1);
  const users = await getLeagueUsers(league.league_id);
  for (const user of users.slice(0, 3)) {
    const leagues = await getUserLeagues(user.user_id, nextSeason).catch(() => [] as SleeperLeague[]);
    const next = leagues.find(l => l.previous_league_id === league.league_id);
    if (next) return next;
  }
  return null;
}

// The home league's seasons for the scheduled sync, including any season
// that started after CHAT_LEAGUE_ID was set
export async function getHomeChatSeasons(): Promise<SeasonRef[] | null> {
  const home = chatHomeLeagueId();
  if (!home) return null;
  let newest = await getLeague(home);
  const state = await getNFLState().catch(() => null);
  const currentSeason = Number(state?.league_season ?? state?.season ?? newest.season);
  while (Number(newest.season) < currentSeason) {
    const next = await findNextSeason(newest).catch(() => null);
    if (!next) break;
    newest = next;
  }
  return toSeasons(await getLeagueHistory(newest.league_id));
}
