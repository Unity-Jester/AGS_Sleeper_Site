// Sleeper's full players list, cached. Server-only: lib/sleeper is also
// bundled into client components, and this pulls in Node's zlib.

import { SleeperPlayer, SleeperPlayersMap } from './types';
import { cachedText } from './serverCache';

const PLAYERS_URL = 'https://api.sleeper.app/v1/players/nfl';

// The fields the site reads. Sleeper's 15MB payload trims to ~1.4MB
// (~280KB compressed), small enough for Next's data cache.
const KEPT_FIELDS = ['full_name', 'position', 'team', 'age', 'fantasy_positions', 'search_rank'] as const;

export function slimPlayers(players: Record<string, Partial<SleeperPlayer>>): SleeperPlayersMap {
  const slim: SleeperPlayersMap = {};
  for (const [id, player] of Object.entries(players)) {
    const kept: Partial<SleeperPlayer> = { player_id: id };
    for (const field of KEPT_FIELDS) {
      const value = player[field];
      if (value !== undefined && value !== null) (kept as Record<string, unknown>)[field] = value;
    }
    const rookieYear = player.metadata?.rookie_year;
    if (rookieYear && /^[1-9]\d{3}$/.test(rookieYear)) kept.rookie_year = rookieYear;
    slim[id] = kept as SleeperPlayer;
  }
  return slim;
}

const loadSlimPlayers = cachedText('sleeper-players-slim-v2', 24 * 60 * 60, async () => {
  const response = await fetch(PLAYERS_URL, { cache: 'no-store' });
  if (!response.ok) {
    throw new Error(`Sleeper API error: ${response.status} ${response.statusText}`);
  }
  return JSON.stringify(slimPlayers(await response.json()));
});

// Per-instance copy on top of the shared data cache
let playersCache: SleeperPlayersMap | null = null;
let playersCacheTime = 0;
const PLAYERS_CACHE_DURATION = 24 * 60 * 60 * 1000;

export async function getAllPlayers(): Promise<SleeperPlayersMap> {
  const now = Date.now();
  if (playersCache && now - playersCacheTime < PLAYERS_CACHE_DURATION) {
    return playersCache;
  }
  playersCache = JSON.parse(await loadSlimPlayers()) as SleeperPlayersMap;
  playersCacheTime = now;
  return playersCache;
}
